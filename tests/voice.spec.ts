import { directory } from './directory'
import { expect, type Page, type WebSocketRoute } from '@playwright/test'
import { test, signaling, live } from './peers'

test.beforeEach(async ({ page }) => {
  await directory().watch(page)
})
const action = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true }).press('Enter')
async function seatAction(page: Page, name: 'Mute' | 'Unmute' | 'Leave seat') {
  await page.locator('.my-seat').click()
  await page.getByRole('dialog').getByRole('button', { name, exact: true }).click()
}
const seats = (page: Page) => page.locator('.voice-seat')
const mic = (page: Page) =>
  page.evaluate(() => window.testVoice.tracks.map((t) => [t.readyState, t.enabled]))
const sending = (page: Page) =>
  page.evaluate(() => {
    const { connections, tracks } = window.testVoice
    // A sender can retain a live mic reference after its connection closes.
    const active = [...connections]
      .filter((pc) => pc.connectionState === 'connected')
      .flatMap((pc) => pc.getSenders())
      .flatMap((s) => (s.track?.readyState === 'live' ? [s.track] : []))
    const microphones = active.filter((t) => tracks.includes(t)).length
    return { microphones, mixes: active.length - microphones }
  })
const volume = (page: Page) => page.evaluate(() => window.testVoice.level())
const sound = async (page: Page) =>
  expect.poll(() => volume(page), { timeout: 12000 }).toBeGreaterThan(0.06)
const quiet = async (page: Page) => expect.poll(() => volume(page), { timeout: 8000 }).toBeLessThan(0.01)

declare global {
  interface Window {
    testVoice: {
      tracks: MediaStreamTrack[]
      level: () => number
      attacks?: number
      deny: boolean
      gain?: GainNode
      connections: Set<RTCPeerConnection>
      capture?: MediaTrackConstraints
    }
  }
}

// Replace the entire device object before app startup. Instrument the final
// mix and silence the local output. No device or microphone permission needed.
function syntheticAudio(frequency: number) {
  const state: Window['testVoice'] = { tracks: [], level: () => -1, deny: false, connections: new Set() }
  window.testVoice = state
  const describe = RTCPeerConnection.prototype.setRemoteDescription as (
    this: RTCPeerConnection,
    description: RTCSessionDescriptionInit,
  ) => Promise<void>
  RTCPeerConnection.prototype.setRemoteDescription = function (desc) {
    if (desc.sdp?.includes('m=audio')) state.connections.add(this)
    return describe.call(this, desc)
  }
  const connect = AudioNode.prototype.connect as (this: AudioNode, ...params: unknown[]) => AudioNode
  AudioNode.prototype.connect = function (this: AudioNode, to: AudioNode, ...rest: unknown[]) {
    if (to !== this.context.destination) return connect.call(this, to, ...rest)
    const sink = this.context.createGain()
    sink.gain.value = 0
    const analyser = this.context.createAnalyser()
    analyser.fftSize = 1024
    connect.call(this, analyser)
    connect.call(analyser, sink)
    connect.call(sink, to)
    state.level = () => {
      const samples = new Float32Array(1024)
      analyser.getFloatTimeDomainData(samples)
      return Math.max(...samples)
    }
    return to
  } as AudioNode['connect']
  Object.defineProperty(navigator, 'mediaDevices', {
    value: {
      getSupportedConstraints: () => ({ autoGainControl: true }),
      getUserMedia: async (constraints: MediaStreamConstraints) => {
        if (state.deny || constraints.video || !constraints.audio)
          throw new DOMException('Blocked', 'NotAllowedError')
        if (typeof constraints.audio === 'object') state.capture = constraints.audio
        const context = new AudioContext()
        await context.resume()
        const output = context.createMediaStreamDestination()
        const source = context.createOscillator()
        source.frequency.value = frequency
        const gain = context.createGain()
        state.gain = gain
        gain.gain.value = 0.22
        source.connect(gain).connect(output)
        source.start()
        state.tracks.push(...output.stream.getTracks())
        return output.stream
      },
    },
  })
}

async function create(host: Page) {
  await host.goto('./#room')
  await host.getByRole('switch', { name: 'Private room' }).check()
  await action(host, 'Create room')
  await expect(seats(host)).toHaveCount(9)
  await action(host, 'Invite')
  const link = await host.getByLabel('Private room link').inputValue()
  expect(new URL(link).hash).toMatch(/^#room=[a-f0-9]{64}$/)
  await action(host, 'Close')
  return link
}
async function request(page: Page, link: string) {
  await page.goto(link)
  await action(page, 'Join room')
}

test('a host denied microphone access can retry without leaving the room', async ({ page }) => {
  await page.addInitScript(syntheticAudio, 400)
  await signaling()(page)
  await page.setViewportSize({ width: 320, height: 730 })
  await page.goto('./#room=invalid')
  await expect(page.getByRole('alert')).toHaveText(/incomplete/)
  await action(page, 'Create your own room')
  await page.evaluate(() => {
    window.testVoice.deny = true
  })
  await action(page, 'Create room')
  await expect(page.getByText(/Microphone access is blocked/)).toBeVisible()
  expect(await mic(page)).toEqual([])
  await expect(page.getByRole('button', { name: /Switch to seat [1-8]/ })).toHaveCount(8)
  await page.evaluate(() => {
    window.testVoice.deny = false
  })
  await seatAction(page, 'Unmute')
  await expect(page.locator('.my-seat')).toHaveAttribute('data-status', /Mic on|Speaking/)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  await expect(page.locator('header')).toBeHidden()
  await expect(page.locator('footer')).toBeHidden()
  await expect(page.locator('.sky')).toBeHidden()
  await expect(page.locator('.voice-foot')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'End room' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Exit' })).toBeInViewport()
  await exitRoom(page, 'Exit')
  await expect.poll(() => mic(page)).toEqual([['ended', true]])
})

test('voice reaches others, respects mute and stops when people stand or leave', async ({
  page: host,
  receiver: guest,
}) => {
  const route = signaling()
  const signals: string[] = []
  for (const p of [host, guest]) {
    if (!live) await route(p)
    p.on('websocket', (socket) => {
      signals.push(socket.url())
      socket.on('framesent', (event) => signals.push(event.payload.toString()))
    })
    await p.addInitScript(syntheticAudio, p === host ? 410 : 630)
  }
  const link = await create(host)
  await request(guest, link)
  await expect(seats(guest)).toHaveCount(9)
  expect(await mic(host)).toEqual([['live', true]])
  expect(await mic(guest)).toEqual([])
  await sound(guest)
  await seatAction(host, 'Mute')
  await quiet(guest)
  expect(guest.url()).not.toContain('#room=')
  await action(guest, 'Take seat 3')
  await expect(host.locator('[data-seat="3"]')).toHaveAttribute('data-status', 'Speaking')
  await sound(host)
  await quiet(guest)
  await seatAction(guest, 'Mute')
  await expect(host.locator('[data-seat="3"]')).toHaveAttribute('data-status', 'Muted')
  await quiet(host)
  await seatAction(host, 'Unmute')
  await sound(guest)
  await quiet(host)
  await seatAction(guest, 'Unmute')
  await sound(host)
  await seatAction(guest, 'Leave seat')
  await quiet(host)
  await expect.poll(() => mic(guest)).toEqual([['ended', true]])
  await expect(host.getByRole('button', { name: 'Switch to seat 3' })).toBeVisible()
  await exitRoom(host, 'End room')
  await expect(guest.getByRole('alert')).toHaveText(/ended|closed/)
  expect(await mic(host)).toEqual([['ended', true]])
  if (live)
    expect(
      signals.some((msg) => msg.includes('OFFER') || (msg.includes('EVENT') && msg.includes('26235'))),
    ).toBe(true)
  expect(signals.some((s) => s.includes(link.split('=')[1]) || s.includes('m=audio'))).toBe(false)
})

test('browser audio defaults survive silence and mute in both directions', async ({
  page: host,
  receiver: guest,
}) => {
  const route = signaling()
  for (const page of [host, guest]) {
    await route(page)
    await page.addInitScript(syntheticAudio, 440)
  }
  await request(guest, await create(host))
  await sound(guest)
  const localSeat = host.locator('.host-seat')
  await expect(localSeat).toHaveAttribute('data-status', 'Speaking')
  await quiet(host)
  await host.evaluate(() => {
    window.testVoice.gain!.gain.value = 0
  })
  await quiet(guest)
  await expect(localSeat).toHaveAttribute('data-status', 'Mic on')
  expect(await mic(host)).toEqual([['live', true]])
  await host.evaluate(() => {
    window.testVoice.gain!.gain.value = 0.22
  })
  await sound(guest)
  await seatAction(host, 'Mute')
  await quiet(guest)
  await seatAction(host, 'Unmute')
  await sound(guest)
  await action(guest, 'Take seat 2')
  await sound(host)
  const audio = (page: Page) =>
    page.evaluate(() => {
      const { capture, connections } = window.testVoice
      const [audioConnection] = connections
      const [sender] = audioConnection.getSenders()
      const formats = (desc: RTCSessionDescription | null) =>
        desc!.sdp
          .split(/\r?\n/)
          .filter((line) => line.startsWith('a=fmtp:'))
          .sort()
      return {
        channelCount: capture?.channelCount,
        bitrate: sender!.getParameters().encodings[0]?.maxBitrate,
        local: formats(audioConnection!.localDescription),
        remote: formats(audioConnection!.remoteDescription),
      }
    })
  const [first, second] = await Promise.all([audio(host), audio(guest)])
  for (const stream of [first, second]) {
    expect(stream.channelCount).toBeUndefined()
    expect(stream.bitrate).not.toBe(16000)
  }
  expect(first.local).toEqual(second.remote)
  expect(second.local).toEqual(first.remote)
})

test('the host can lock a room, reopen it, and disconnect a speaker', async ({
  page: host,
  receiver: guest,
}) => {
  const route = signaling()
  for (const p of [host, guest]) {
    await route(p)
    await p.addInitScript(syntheticAudio, 450)
  }
  const link = await create(host)
  await action(host, 'Lock room')
  await request(guest, link)
  await expect(guest.getByRole('alert')).toContainText('locked')
  await action(host, 'Unlock room')
  await action(guest, 'Join room')
  await action(guest, 'Take seat 5')
  await expect(host.locator('[data-seat="5"]')).toBeVisible()
  await action(host, 'People in room')
  await host.getByRole('button', { name: /^Remove / }).press('Enter')
  await expect(guest.getByRole('alert')).toContainText('removed')
  expect(await mic(guest)).toEqual([['ended', true]])
  await action(host, 'Close')
  await expect(host.getByRole('button', { name: 'Switch to seat 5' })).toBeVisible()
  await expect(host.getByRole('button', { name: 'Switch to seat 5' })).toBeEnabled()
})

async function exitRoom(page: Page, name: 'Exit' | 'End room') {
  if (name === 'End room') {
    await action(page, 'People in room')
    await action(page, name)
    await expect(page.getByRole('dialog', { name: 'End room?' })).toBeVisible()
    await page.getByRole('dialog').getByRole('button', { name, exact: true }).press('Enter')
  } else {
    await action(page, 'Exit')
  }
  await expect(page.getByRole('heading', { name: 'Public rooms' })).toBeVisible()
  await expect(page.getByRole('group', { name: 'Media tools' })).toBeVisible()
  await expect(page.locator('footer')).toBeVisible()
  expect(new URL(page.url()).hash).toBe('')
}
async function chat(page: Page, text: string) {
  if (!(await page.getByRole('log').isVisible())) await page.locator('.chat-toggle').press('Enter')
  const input = page.getByLabel('Chat message')
  await input.fill(text)
  await input.press('Enter')
}
async function connected(page: Page, count: number) {
  await expect(page.getByRole('button', { name: 'People in room' })).toHaveText(String(count))
  await expect(page.getByText(/Connecting to \d/)).toHaveCount(0)
}

test('losing the pairing service preserves existing voice, chat and host controls', async ({
  page: host,
  receiver: guest,
}) => {
  const sockets = new Map<Page, WebSocketRoute>()
  const signal = signaling((page, socket) => sockets.set(page, socket))
  for (const p of [host, guest]) {
    await signal(p)
    await p.addInitScript(syntheticAudio, 520)
  }
  await request(guest, await create(host))
  await connected(host, 2)
  await action(guest, 'Take seat 1')
  await sound(host)
  const initial = [...sockets.values()]
  expect(initial).toHaveLength(2)
  await Promise.all(
    initial.map((socket) => socket.close({ code: 1011, reason: 'Simulated interruption' })),
  )
  await action(host, 'Lock room')
  await expect(guest.getByText(/Room locked/)).toBeVisible()
  await action(host, 'Chat')
  await chat(guest, 'Can you still hear me?')
  await expect(host.getByRole('log')).toContainText('Can you still hear me?')
  await expect.poll(() => [...sockets.values()].every((socket) => !initial.includes(socket))).toBe(true)
  await action(host, 'Unlock room')
  await expect(host.getByRole('button', { name: 'Invite' })).toBeEnabled()
  await connected(guest, 2)
  await sound(host)
})

test('guest audio and chat survive a locked host departure, with the same private invite', async ({
  page: host,
  receiver: next,
  playwright,
}) => {
  const client = await playwright.chromium.launch()
  const other = await client.newPage()
  const signal = signaling()
  try {
    for (const [i, p] of [host, next, other].entries()) {
      if (!live) await signal(p)
      await p.addInitScript(syntheticAudio, 450 + i * 140)
      if (p !== host) await directory().watch(p)
    }
    const link = await create(host)
    await seatAction(host, 'Mute')
    await request(next, link)
    await connected(next, 2)
    await request(other, link)
    await connected(other, 3)
    await connected(next, 3)
    await action(next, 'Take seat 2')
    await sound(other)
    await sound(host)
    await quiet(next)
    await expect(other.locator('[data-seat="2"]')).toHaveAttribute('data-status', 'Speaking')
    // A guest sends just one microphone track to the host. The host sends
    // the mix only to the third person, so the speaker cannot hear themself.
    expect(await sending(next)).toEqual({ microphones: 1, mixes: 0 })
    expect(await sending(host)).toEqual({ microphones: 0, mixes: 1 })
    expect(await sending(other)).toEqual({ microphones: 0, mixes: 0 })
    await action(host, 'Silence room audio')
    await quiet(host)
    await sound(other)
    await action(other, 'Take seat 3')
    await sound(next)
    expect(await sending(host)).toEqual({ microphones: 0, mixes: 2 })
    expect(await sending(other)).toEqual({ microphones: 1, mixes: 0 })
    await action(host, 'Play room audio')
    await sound(host)
    await seatAction(other, 'Mute')
    await quiet(next)
    await action(host, 'Lock room')
    await expect(next.getByText(/Room locked/)).toBeVisible()
    await exitRoom(host, 'Exit')
    await expect(next.getByLabel('Unlock room')).toBeVisible()
    await connected(next, 2)
    await connected(other, 2)
    await sound(other)
    await quiet(next)
    await expect.poll(() => sending(next)).toEqual({ microphones: 0, mixes: 1 })
    expect(await mic(other)).toEqual([['live', false]])
    await seatAction(other, 'Unmute')
    await sound(next)
    await chat(other, 'Still connected')
    await next.locator('.chat-toggle').press('Enter')
    await expect(next.getByRole('log')).toContainText('Still connected')
    await chat(next, 'Same room')
    await expect(other.getByRole('log')).toContainText('Same room')
    await expect(next.getByRole('button', { name: 'Invite' })).toBeDisabled()
    await action(next, 'Unlock room')
    await expect(next.getByRole('button', { name: 'Invite' })).toBeEnabled()
    await action(next, 'Invite')
    await expect(next.getByLabel('Private room link')).toHaveValue(link)
    await action(next, 'Close')
    await request(host, link)
    await connected(host, 3)
    await sound(host)
    await exitRoom(next, 'End room')
    for (const p of [other, host]) await expect(p.getByRole('alert')).toContainText(/ended|closed/)
    expect(await mic(next)).toEqual([['ended', true]])
    expect(await mic(other)).toEqual([['ended', true]])
  } finally {
    await client.close()
  }
})

test('closing the creator tab transfers the public listing and permits new joins', async ({
  page: creator,
  receiver: successor,
  playwright,
}) => {
  const client = await playwright.chromium.launch()
  const visitor = await client.newPage()
  const signal = signaling()
  const lobby = directory()
  try {
    for (const page of [creator, successor, visitor]) {
      if (!live) await signal(page)
      await lobby.watch(page)
      await page.addInitScript(syntheticAudio, 480)
    }
    const title = 'Handoff ' + Math.random().toString(36).slice(2, 7)
    await creator.goto('./')
    await creator.getByLabel('Room name').fill(title)
    await action(creator, 'Create room')
    await action(creator, 'Invite')
    const link = await creator.getByLabel('Public room link').inputValue()
    await request(successor, link)
    await connected(successor, 2)
    await creator.close()
    await expect(successor.getByLabel('Lock room', { exact: true })).toBeVisible()
    await expect(successor.getByText(/Listed on homepage/)).toBeVisible()
    await connected(successor, 1)
    await action(successor, 'Invite')
    await expect(successor.getByLabel('Public room link')).toHaveValue(link)
    await action(successor, 'Close')
    await visitor.goto('./')
    const join = visitor.getByRole('button', { name: 'Join ' + title, exact: true })
    await expect(join).toHaveCount(1)
    await join.press('Enter')
    await connected(visitor, 2)
    await seatAction(successor, 'Unmute')
    await sound(visitor)
    await exitRoom(successor, 'Exit')
    await connected(visitor, 1)
    await expect(visitor.getByText(/Listed on homepage/)).toBeVisible()
    await exitRoom(visitor, 'Exit')
    await expect(visitor.getByRole('heading', { name: 'Public rooms' })).toBeVisible()
    await expect(join).toHaveCount(0)
  } finally {
    await client.close()
  }
})

test('a saved profile follows a speaker into chat and returns after host handoff', async ({
  page: host,
  receiver: guest,
}) => {
  const lobby = directory()
  const signal = signaling()
  for (const p of [host, guest]) {
    await p.addInitScript(syntheticAudio, 450)
    if (!live) await signal(p)
    await lobby.watch(p)
  }
  await host.goto('./')
  await action(host, 'Edit profile')
  await host.getByLabel('Display name').fill('River Finch')
  await host.getByLabel('Profile photo').setInputFiles('tests/fixtures/from-heic.heic')
  await host.getByLabel('Photo zoom').press('ArrowRight')
  await action(host, 'Save profile')
  await expect(host.locator('.join-profile img')).toHaveCount(1)
  const link = await create(host)
  await expect(host.locator('.room-self')).toContainText('River Finch')
  await expect(host.locator('.voice-title')).not.toContainText('River Finch')
  await guest.goto(link)
  await action(guest, 'Edit profile')
  await guest.getByLabel('Display name').fill('Amber Moon')
  await action(guest, 'Save profile')
  await action(guest, 'Join room')
  await connected(guest, 2)
  await expect(host.locator('.listener-strip')).toContainText('Amber Moon')
  await expect(guest.locator('.host-seat')).toContainText('River Finch')
  await expect(guest.locator('.host-seat img')).toHaveCount(1)
  await seatAction(host, 'Mute')
  await expect(guest.locator('.host-seat')).toContainText('River Finch')
  await expect(guest.locator('.host-seat img')).toHaveCount(1)
  await chat(host, 'Hello from my profile')
  await guest.locator('.chat-toggle').press('Enter')
  await expect(guest.getByRole('log')).toContainText('River Finch')
  await expect(guest.getByRole('log').locator('img')).toHaveCount(1)
  await action(guest, 'People in room')
  const row = guest.locator('.voice-people > div').filter({ hasText: 'River Finch' })
  await expect(row.locator('img')).toHaveCount(1)
  const number = (await row.innerText()).match(/#[A-F0-9]{4}/)?.[0]
  expect(number).toBeTruthy()
  await action(guest, 'Close')
  await action(host, 'Edit profile')
  await host.getByLabel('Display name').fill('River Song')
  await action(host, 'Save profile')
  await expect(guest.locator('.host-seat')).toContainText('River Song')
  await exitRoom(host, 'Exit')
  await expect(guest.getByRole('button', { name: 'Invite' })).toBeEnabled()
  await request(host, link)
  await connected(host, 2)
  await expect(host.locator('.room-self')).toContainText('Welcome back')
  await expect(host.locator('.room-self')).toContainText('River Song')
  await expect(guest.locator('.listener-strip img')).toHaveCount(1)
  await action(guest, 'People in room')
  const returned = guest.locator('.voice-people > div').filter({ hasText: 'River Song' })
  await expect(returned).toContainText('Listening · Returning')
  await expect(returned).toContainText(number!)
  await action(guest, 'Close')
  await action(host, 'Edit profile')
  await action(host, 'Remove photo')
  await action(host, 'Save profile')
  await expect(guest.locator('.listener-strip img')).toHaveCount(0)
  expect(lobby.frames.join('')).not.toMatch(/River Song|Amber Moon|River Finch|data:image/)
  await exitRoom(guest, 'End room')
})

test('profile photo and name survive reopening the browser page until reset', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 745 })
  await page.goto('./')
  await action(page, 'Edit profile')
  await page.getByLabel('Display name').fill('   ')
  await expect(page.getByRole('button', { name: 'Save profile' })).toBeDisabled()
  await page.getByLabel('Display name').fill('A long name for phone layout')
  await page.getByLabel('Profile photo').setInputFiles('tests/fixtures/from-jpg.jpg')
  await page.getByLabel('Photo zoom').press('ArrowRight')
  await expect(page.getByRole('dialog')).toBeVisible()
  expect(await page.getByRole('dialog').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await action(page, 'Save profile')
  await expect(page.locator('.join-profile img')).toHaveCount(1)
  await page.reload()
  await expect(page.locator('.join-profile')).toContainText('A long name for phone layout')
  await expect(page.locator('.join-profile img')).toHaveCount(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const device = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('retroutils.voice.profile.v1')!).id)
  const before = await device()
  await action(page, 'Edit profile')
  await action(page, 'Reset profile')
  await action(page, 'Reset profile')
  await page.reload()
  await expect(page.locator('.join-profile')).toBeVisible()
  await expect(page.locator('.join-profile')).not.toContainText('A long name for phone layout')
  await expect(page.locator('.join-profile img')).toHaveCount(0)
  expect(await device()).not.toBe(before)
})

test('blocked site storage still allows a temporary profile', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('Storage disabled', 'SecurityError')
      },
    })
  })
  await signaling()(page)
  await page.goto('./')
  await expect(page.getByText(/This profile is temporary/)).toBeVisible()
  await action(page, 'Edit profile')
  await page.getByLabel('Display name').fill('Just visiting')
  await action(page, 'Save profile')
  await page.getByRole('switch').check()
  await action(page, 'Create room')
  await expect(page.locator('.room-self')).toContainText('Just visiting')
  await exitRoom(page, 'Exit')
})

test('a duplicate profile cannot take over an active session', async ({
  page: host,
  receiver: guest,
}) => {
  const other = await host.context().newPage()
  try {
    const signal = signaling()
    for (const p of [host, guest, other]) {
      if (!live) await signal(p)
      if (p !== host) await directory().watch(p)
    }
    const link = await create(host)
    await request(guest, link)
    await connected(host, 2)
    await request(other, link)
    await expect(other.getByRole('alert')).toContainText('already has an active room')
    await connected(host, 2)
    await connected(guest, 2)
  } finally {
    await other.close()
  }
})

test('one active room per device across public, private and invitation tabs', async ({
  page: first,
  receiver: host,
}) => {
  const other = await first.context().newPage()
  const lobby = directory()
  const route = signaling()
  try {
    for (const p of [first, other, host]) {
      await route(p)
      await lobby.watch(p)
    }
    const link = await create(host)
    await request(first, link)
    await connected(first, 2)
    await other.goto('./')
    await other.getByLabel('Room name').fill('Second room')
    await action(other, 'Create room')
    await expect(other.getByRole('alert')).toContainText('already has an active room')
    await expect(other.getByRole('heading', { name: 'Second room' })).toHaveCount(0)
    expect(lobby.frames.join('')).not.toContain('Second room')
    await other.getByRole('switch').check()
    await action(other, 'Create room')
    await expect(other.getByRole('alert')).toContainText('already has an active room')
    await connected(first, 2)
    await exitRoom(first, 'Exit')
    await action(other, 'Create room')
    await connected(other, 1)
    await request(first, link)
    await expect(first.getByRole('alert')).toContainText('already has an active room')
    await connected(host, 1)
    await other.close()
    await action(first, 'Join room')
    await connected(first, 2)
    await exitRoom(host, 'End room')
  } finally {
    await other.close()
  }
})

for (const fallback of [false, true]) {
  test(
    'simultaneous room starts allow only one tab' + (fallback ? ' without Web Locks' : ''),
    async ({ page }) => {
      const other = await page.context().newPage()
      const route = signaling()
      try {
        for (const p of [page, other]) {
          if (fallback)
            await p.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: undefined }))
          await route(p)
          if (p !== page) await directory().watch(p)
          await p.goto('./')
          await p.getByRole('switch').check()
        }
        await Promise.all([page, other].map((p) => action(p, 'Create room')))
        const states = await Promise.all(
          [page, other].map(async (p) => {
            const result = p.locator('.voice-stage, .lobby-error')
            await expect(result).toBeVisible()
            return p.locator('.voice-stage').isVisible()
          }),
        )
        expect(states.filter(Boolean)).toHaveLength(1)
        const [winner, blocked] = states[0] ? [page, other] : [other, page]
        await expect(blocked.getByRole('alert')).toContainText('already has an active room')
        await exitRoom(winner, 'End room')
        await action(blocked, 'Open my room')
        await connected(blocked, 1)
      } finally {
        await other.close()
      }
    },
  )
}

test('a listener takes over forwarding without needing a microphone', async ({
  page: creator,
  receiver: next,
  playwright,
}) => {
  const client = await playwright.chromium.launch()
  const speaker = await client.newPage()
  const listener = await client.newPage()
  const route = signaling()
  const lobby = directory()
  try {
    for (const p of [creator, next, speaker, listener]) {
      if (!live) await route(p)
      if (p !== creator) await lobby.watch(p)
      await p.addInitScript(syntheticAudio, 520)
    }
    const link = await create(creator)
    await seatAction(creator, 'Mute')
    await request(next, link)
    await connected(next, 2)
    await request(speaker, link)
    await connected(speaker, 3)
    await request(listener, link)
    await connected(listener, 4)
    await connected(next, 4)
    await action(speaker, 'Take seat 4')
    await sound(listener)
    await sound(next)
    expect(await sending(speaker)).toEqual({ microphones: 1, mixes: 0 })
    expect(await sending(creator)).toEqual({ microphones: 0, mixes: 2 })
    await exitRoom(creator, 'Exit')
    await connected(next, 3)
    await connected(speaker, 3)
    await expect(next.getByRole('button', { name: 'Invite' })).toBeEnabled()
    await expect.poll(() => sending(next)).toEqual({ microphones: 0, mixes: 1 })
    await expect.poll(() => sending(speaker)).toEqual({ microphones: 1, mixes: 0 })
    await seatAction(speaker, 'Mute')
    await quiet(listener)
    await quiet(next)
    await seatAction(speaker, 'Unmute')
    await sound(listener)
    await sound(next)
    await quiet(speaker)
    expect(await mic(next)).toEqual([])
    expect(await mic(listener)).toEqual([])
    await exitRoom(next, 'End room')
    await expect.poll(() => mic(speaker)).toEqual([['ended', true]])
  } finally {
    await client.close()
  }
})

async function blockPrimary(page: Page) {
  await page.routeWebSocket('wss://0.peerjs.com/**', (socket) =>
    socket.close({ code: 1011, reason: 'Simulated service refusal' }),
  )
}

test('backup pairing keeps saved settings and allows retry if neither service accepts requests', async ({
  page,
}) => {
  test.skip(process.env.LIVE_DIRECTORY === '1', 'Uses isolated relays to simulate an outage.')
  await signaling()(page)
  await create(page)
  const name = await page.locator('.voice-title h1').innerText()
  await exitRoom(page, 'Exit')
  const profile = () => page.evaluate(() => localStorage.getItem('retroutils.voice.profile.v1'))
  const before = await profile()
  await blockPrimary(page)
  await page.routeWebSocket(/^wss:\/\/(nos\.lol|relay\.primal\.net)\//, (socket) => {
    if (socket.url().includes('nos.lol')) return socket.close({ code: 1011, reason: 'Offline' })
    socket.onMessage((data) => {
      const [op, item] = JSON.parse(data.toString())
      if (op === 'REQ') socket.send(JSON.stringify(['EOSE', item]))
      if (op === 'EVENT') socket.send(JSON.stringify(['OK', item.id, false, 'Read only']))
    })
  })
  await action(page, 'Open my room')
  await expect(page.getByRole('alert')).toContainText('temporarily unavailable')
  await expect(page.locator('.saved-room h3')).toHaveText(name)
  await expect(page.locator('.saved-room')).toContainText('Private')
  expect(await profile()).toEqual(before)
  await directory().watch(page)
  await action(page, 'Open my room')
  await connected(page, 1)
  await expect(page.locator('.voice-title h1')).toHaveText(name)
  await exitRoom(page, 'Exit')
})

test('backup pairing reopens a saved public room and supports guests with independent service access', async ({
  page: host,
  receiver: guest,
}) => {
  test.skip(process.env.LIVE_DIRECTORY === '1', 'Keep public test rooms on isolated relays.')
  const lobby = directory()
  await lobby.watch(host)
  await lobby.watch(guest)
  await blockPrimary(host)
  await signaling()(guest)
  await guest.goto('./')
  await host.goto('./')
  await host.getByLabel('Room name').fill('Willow Room')
  await action(host, 'Create room')
  await connected(host, 1)
  await exitRoom(host, 'Exit')
  await host.reload()
  await action(host, 'Open my room')
  await expect(host.locator('.voice-title h1')).toHaveText('Willow Room')
  await expect(host.getByText(/Listed on homepage/)).toBeVisible()
  await action(guest, 'Join Willow Room')
  await connected(host, 2)
  await connected(guest, 2)
  await exitRoom(host, 'End room')
  await expect(guest.getByRole('alert')).toContainText(/ended|closed/)
})

test('backup pairing accepts a blocked guest without changing a working host or bypassing locks', async ({
  page: host,
  receiver: guest,
}) => {
  const lobby = directory()
  await lobby.watch(host)
  await lobby.watch(guest)
  await signaling()(host)
  await blockPrimary(guest)
  const link = await create(host)
  await action(host, 'Lock room')
  await request(guest, link)
  await expect(guest.getByRole('alert')).toContainText('locked')
  await action(host, 'Unlock room')
  await action(guest, 'Join room')
  await connected(host, 2)
  await exitRoom(host, 'End room')
  await expect(guest.getByRole('alert')).toContainText(/ended|closed/)
})

test('encrypted backup pairing preserves private voice, chat and handoff with primary service down', async ({
  page: host,
  receiver: next,
  playwright,
}) => {
  const browser = await playwright.chromium.launch()
  const other = await browser.newPage()
  const { watch, frames } = directory()
  try {
    for (const page of [host, next, other]) {
      await watch(page)
      await blockPrimary(page)
      await page.addInitScript(syntheticAudio, 510)
    }
    const link = await create(host)
    await seatAction(host, 'Mute')
    const privateTitle = await host.locator('.voice-title h1').innerText()
    const profile = await host.evaluate(() =>
      JSON.parse(localStorage.getItem('retroutils.voice.profile.v1')!),
    )
    await request(next, link)
    await connected(next, 2)
    await request(other, link)
    await connected(other, 3)
    await connected(next, 3)
    await action(other, 'Take seat 1')
    await sound(host)
    await sound(next)
    await quiet(other)
    expect(await sending(other)).toEqual({ microphones: 1, mixes: 0 })
    await action(host, 'Chat')
    await chat(next, 'Backup conversation')
    await expect(host.getByRole('log')).toContainText('Backup conversation')
    await exitRoom(host, 'Exit')
    await expect(next.getByRole('button', { name: 'Invite' })).toBeEnabled()
    await connected(next, 2)
    await seatAction(other, 'Mute')
    await quiet(next)
    await seatAction(other, 'Unmute')
    await sound(next)
    await action(host, 'Rejoin room')
    await connected(host, 3)
    await sound(host)
    const sent = frames.join('')
    expect(sent).toContain('26235')
    for (const value of [
      link.split('=')[1],
      profile.id,
      profile.profile.name,
      privateTitle,
      'Backup conversation',
      'm=audio',
      'm=application',
      'a=candidate:',
    ])
      expect(sent).not.toContain(value)
    await exitRoom(next, 'End room')
    await expect.poll(() => mic(other)).toEqual([['ended', true]])
  } finally {
    await browser.close()
  }
})

const pianoKey = (p: Page, note: string) => p.locator('[data-note="' + note + '"]')
const mode = (p: Page) => p.getByRole('combobox', { name: 'Room mode' })
const noteSound = async (p: Page) =>
  expect.poll(() => volume(p), { timeout: 5000, intervals: [40, 75, 100] }).toBeGreaterThan(0.012)

// The third participant always runs in a touch-enabled Chromium context.
async function swipePiano(page: Page) {
  const bed = page.locator('.piano-window')
  await bed.scrollIntoViewIfNeeded()
  const rect = (await bed.boundingBox())!
  const turned = (await page.locator('.midi-turned').count()) > 0
  const points = (fraction: number) => [
    turned
      ? { x: rect.x + rect.width * 0.2, y: rect.y + rect.height * fraction }
      : { x: rect.x + rect.width * fraction, y: rect.y + rect.height * 0.8 },
  ]
  const device = await page.context().newCDPSession(page)
  try {
    await device.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(0.24) })
    for (const pos of [0.34, 0.54, 0.74])
      await device.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(pos) })
    await device.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  } finally {
    await device.detach()
  }
}

test('piano room and chill room center the host above two rows of four guests', async ({ page }) => {
  await page.addInitScript(syntheticAudio, 400)
  await signaling()(page)
  await create(page)
  await expect(mode(page)).toHaveValue('chill')
  for (const [width, height] of [
    [1100, 840],
    [1440, 900],
    [390, 844],
    [844, 390],
    [568, 320],
    [320, 568],
  ]) {
    await page.setViewportSize({ width, height })
    for (const selected of ['chill', 'piano']) {
      await mode(page).selectOption(selected)
      await expect(page.locator('.board-seat')).toHaveCount(selected === 'piano' ? 1 : 0)
      await expect(page.locator('.host-seat')).toContainText('Host')
      await expect(page.locator('.empty-seat')).toHaveCount(8)
      const phone = Math.min(width, height) < 600
      const compact = selected === 'piano' && phone
      await expect(page.locator('.midi-landscape')).toHaveCount(compact ? 1 : 0)
      await expect(page.locator('.midi-turned')).toHaveCount(compact && height > width ? 1 : 0)
      if (selected === 'piano') {
        const length = await page.locator('.piano-window').evaluate((el) => el.clientWidth)
        expect(length).toBeGreaterThan(Math.max(width, height) * 0.9)
        await expect(page.locator('.natural[tabindex="0"]')).toHaveCount(Math.floor(length / 46))
        if (phone) {
          await expect(page.locator('.exit-room')).toBeInViewport({ ratio: 0.99 })
          expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(height)
        }
      }
      // Measure the seat, since the circle inside lifts on hover.
      const points = await page.locator('.seat-grid .voice-seat').evaluateAll((elements) =>
        elements.map((el) => {
          const rect = el.getBoundingClientRect()
          const x = rect.left + rect.width / 2
          const y = rect.top + rect.height / 2
          return el.closest('.midi-turned') ? { x: y, y: -x } : { x, y }
        }),
      )
      expect(points).toHaveLength(9)
      expect(Math.abs(points[0].x - (points[1].x + points[4].x) / 2)).toBeLessThan(1)
      expect(points[0].y).toBeLessThan(points[1].y)
      expect(points[1].y).toBeLessThan(points[5].y)
      for (let i = 1; i <= 4; i++) {
        expect(points[i].x).toBe(points[i + 4].x)
        expect(points[i].y).toBe(points[1].y)
        expect(points[i + 4].y).toBe(points[5].y)
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    }
  }
  expect(await mic(page)).toEqual([['live', true]])
  await exitRoom(page, 'Exit')
})

test('piano room shares chords, protects OnBoard controls and clears notes on stand and mode change', async ({
  page: host,
  receiver: learner,
  playwright,
}) => {
  const client = await playwright.chromium.launch()
  const observer = await client.newPage({ viewport: { width: 320, height: 650 }, hasTouch: true })
  const lobby = directory()
  const route = signaling()
  const all = [host, learner, observer]
  try {
    for (const p of all) {
      await lobby.watch(p)
      await route(p)
      await p.addInitScript(syntheticAudio, 400)
    }
    const link = await create(host)
    await expect(mode(host)).toHaveValue('chill')
    await seatAction(host, 'Mute')
    await expect(host.locator('.piano-key')).toHaveCount(0)
    await request(learner, link)
    await connected(learner, 2)
    await mode(host).selectOption('piano')
    await expect(mode(learner)).toHaveCount(0)
    await expect(learner.locator('.piano-key')).toHaveCount(88)
    await expect(pianoKey(learner, 'C4')).toBeDisabled()
    await expect(host.getByRole('button', { name: 'Switch to OnBoard' })).toBeEnabled()
    await action(learner, 'Take OnBoard seat')
    await expect(pianoKey(learner, 'C4')).toBeEnabled()
    await expect(learner.locator('.board-seat.occupied')).toHaveAttribute('data-status', 'Muted')
    expect(await mic(learner)).toEqual([])
    const scroll = (p: Page) => p.getByRole('slider', { name: 'Scroll piano' })
    await scroll(host).press('Home')
    await expect(scroll(learner)).toHaveValue('0')
    await expect(pianoKey(learner, 'A0')).toBeInViewport()
    await action(learner, 'Higher octave')
    await expect(learner.locator('.piano-range')).toContainText('A1')
    await expect(scroll(host)).toHaveValue(await scroll(learner).inputValue())
    await host.locator('.piano-heading h2').click()
    await host.keyboard.down('z')
    await noteSound(learner)
    await host.keyboard.down('c')
    await expect(pianoKey(learner, 'E4')).toHaveAttribute('data-player', 'host')
    await action(learner, 'Lower octave')
    await expect(scroll(host)).toHaveValue(await scroll(learner).inputValue())
    await expect.poll(async () => Number(await scroll(host).inputValue())).toBeLessThan(2000)
    const shared = await scroll(host).inputValue()
    // A late joiner gets the shared position and currently held keys.
    await request(observer, link)
    await connected(observer, 3)
    await connected(learner, 3)
    await expect(scroll(observer)).toBeDisabled()
    await expect(scroll(observer)).toHaveValue(shared)
    await expect(pianoKey(observer, 'C4')).toHaveAttribute('data-player', 'host')
    await expect(pianoKey(observer, 'E4')).toHaveAttribute('aria-pressed', 'true')
    await expect(pianoKey(observer, 'C4')).toBeDisabled()
    await host.keyboard.up('z')
    await host.keyboard.up('c')
    await quiet(observer)
    await quiet(host)
    await action(observer, 'Take seat 3')
    await seatAction(observer, 'Mute')
    await scroll(learner).press('End')
    for (const p of all) await expect(scroll(p)).toHaveValue('4000')
    await expect(pianoKey(observer, 'C8')).toBeInViewport()
    await expect(observer.getByRole('button', { name: 'Lower octave' })).toBeDisabled()
    await observer.locator('.piano-window').dispatchEvent('wheel', { deltaX: -200 })
    await swipePiano(observer)
    await expect(scroll(observer)).toHaveValue('4000')
    await expect(scroll(host)).toHaveValue('4000')
    await action(host, 'Return to middle C')
    for (const p of all) await expect(scroll(p)).toHaveValue('2000')
    await expect(pianoKey(observer, 'C4')).toBeDisabled()
    await observer.keyboard.press('z')
    await expect(host.locator('.piano-key[data-player]')).toHaveCount(0)
    await quiet(host)
    await action(observer, 'Silence room audio')
    const key = pianoKey(learner, 'C♯4')
    await key.scrollIntoViewIfNeeded()
    const box = (await key.boundingBox())!
    await learner.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await learner.mouse.down()
    await noteSound(host)
    await expect(pianoKey(observer, 'C♯4')).toHaveAttribute('data-player', 'board')
    await quiet(observer)
    await learner.mouse.up()
    await action(observer, 'Play room audio')
    await learner.keyboard.down('z')
    await noteSound(observer)
    await host.keyboard.down('z')
    await expect(pianoKey(observer, 'C4')).toHaveAttribute('data-player', 'both')
    await host.keyboard.up('z')
    await expect(pianoKey(observer, 'C4')).toHaveAttribute('data-player', 'board')
    await seatAction(learner, 'Leave seat')
    await expect(scroll(learner)).toBeDisabled()
    await expect(pianoKey(learner, 'C4')).toBeDisabled()
    await expect(pianoKey(observer, 'C4')).toHaveAttribute('aria-pressed', 'false')
    await learner.keyboard.up('z')
    await quiet(observer)
    await seatAction(observer, 'Leave seat')
    // Wait for the host to release the guest's previous seat before moving.
    await observer.getByRole('button', { name: 'Take OnBoard seat' }).click()
    await expect(scroll(observer)).toBeEnabled()
    await swipePiano(observer)
    await expect.poll(async () => Number(await scroll(host).inputValue())).toBeLessThan(1800)
    await expect(scroll(learner)).toHaveValue(await scroll(observer).inputValue())
    await action(observer, 'Return to middle C')
    await expect(scroll(host)).toHaveValue('2000')
    const white = (await pianoKey(observer, 'C4').boundingBox())!
    await observer.touchscreen.tap(white.x + white.width * 0.2, white.y + white.height / 2)
    await noteSound(host)
    await seatAction(observer, 'Leave seat')
    await learner.getByRole('button', { name: 'Take OnBoard seat' }).click()
    await seatAction(learner, 'Unmute')
    await sound(host)
    await seatAction(learner, 'Mute')
    await quiet(host)
    await host.keyboard.down('q')
    await expect(pianoKey(observer, 'C5')).toHaveAttribute('data-player', 'host')
    await mode(host).selectOption('chill')
    await host.keyboard.up('q')
    for (const p of all) {
      await expect(p.locator('.piano-key')).toHaveCount(0)
      await quiet(p)
    }
    await expect(learner.locator('[data-seat="1"]')).toHaveAttribute('data-status', 'Muted')
    await exitRoom(host, 'End room')
  } finally {
    await client.close()
  }
})

test('piano room mode survives handoff, chat typing, and reopening the saved room', async ({
  page: host,
  receiver: guest,
}) => {
  const lobby = directory()
  for (const p of [host, guest]) {
    await lobby.watch(p)
    await blockPrimary(p)
    await p.addInitScript(syntheticAudio, 500)
  }
  await host.goto('./')
  await mode(host).selectOption('piano')
  await host.getByRole('switch', { name: 'Private room' }).check()
  await action(host, 'Create room')
  await action(host, 'Invite')
  const link = await host.getByLabel('Private room link').inputValue()
  await action(host, 'Close')
  await request(guest, link)
  await connected(guest, 2)
  await action(guest, 'Take OnBoard seat')
  await expect(pianoKey(guest, 'C4')).toBeEnabled()
  await action(guest, 'Chat')
  const message = guest.getByLabel('Chat message')
  await message.pressSequentially('zxc')
  await expect(message).toHaveValue('zxc')
  await expect(host.locator('.piano-key[data-player]')).toHaveCount(0)
  await guest.locator('.piano-heading h2').click()
  await guest.keyboard.down('x')
  await noteSound(host)
  await exitRoom(host, 'Exit')
  await connected(guest, 1)
  await expect(mode(guest)).toHaveValue('piano')
  await expect(guest.locator('.board-seat')).toHaveCount(1)
  await expect(guest.locator('.board-seat.empty-seat')).toHaveCount(1)
  await guest.keyboard.up('x')
  await quiet(guest)
  await action(host, 'Rejoin room')
  await connected(host, 2)
  await expect(pianoKey(host, 'C4')).toBeDisabled()
  await guest.keyboard.down('x')
  await noteSound(host)
  await guest.keyboard.up('x')
  await exitRoom(guest, 'End room')
  await expect(host.getByRole('button', { name: 'Open my room' })).toBeVisible()
  await host.reload()
  await action(host, 'Open my room')
  await expect(host.locator('.my-seat')).toHaveAttribute('data-status', /Mic on|Speaking/)
  await expect(mode(host)).toHaveValue('piano')
  await expect(host.locator('.piano-key[data-player]')).toHaveCount(0)
  await exitRoom(host, 'Exit')
})

// Opt in because ten independent contexts open 45 peer connections plus audio.
if (process.env.FULL_STAGE === '1')
  test('a full nine-seat stage leaves a tenth participant listening and can pass OnBoard to them', async ({
    page: host,
    browser,
  }) => {
    const lobby = directory(),
      signal = signaling()
    const participants = [host]
    try {
      for (let i = 0; i < 9; i++)
        participants.push(await browser.newPage({ viewport: { width: 320, height: 568 } }))
      for (const p of participants) {
        await lobby.watch(p)
        await signal(p)
        await p.addInitScript(syntheticAudio, 400)
      }
      const link = await create(host)
      await seatAction(host, 'Mute')
      await mode(host).selectOption('piano')
      for (const [i, guest] of participants.entries()) {
        if (!i) continue
        await request(guest, link)
        await connected(guest, i + 1)
        if (i > 8) break
        await action(guest, i === 1 ? 'Take OnBoard seat' : 'Take seat ' + i)
        await expect(host.locator('.voice-seat.occupied')).toHaveCount(i + 1)
        if (i !== 1) await seatAction(guest, 'Mute')
        await expect(guest.locator('[data-seat="' + i + '"]')).toHaveAttribute('data-status', 'Muted')
      }
      const learner = participants[1],
        listener = participants[9]
      for (const p of participants) {
        await expect(p.locator('.voice-seat.occupied')).toHaveCount(9)
        await expect(p.locator('.listener-strip .listener')).toHaveCount(1)
        expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBe(p.viewportSize()!.width)
      }
      await expect(listener.getByRole('button', { name: 'Seats full' })).toBeDisabled()
      await expect(pianoKey(listener, 'D4')).toBeDisabled()
      await learner.keyboard.down('x')
      await noteSound(listener)
      for (const p of participants)
        await expect(pianoKey(p, 'D4')).toHaveAttribute('data-player', 'board')
      await seatAction(learner, 'Leave seat')
      await learner.keyboard.up('x')
      await quiet(listener)
      await action(listener, 'Take OnBoard seat')
      await expect(pianoKey(listener, 'D4')).toBeEnabled()
      await expect(host.locator('.voice-seat.occupied')).toHaveCount(9)
      await exitRoom(host, 'End room')
    } finally {
      await Promise.all(participants.slice(1).map((p) => p.close()))
    }
  })

test('Midi fun room switches seats atomically and keeps self controls off the bottom bar', async ({
  page: host,
  receiver: guest,
}) => {
  const route = signaling()
  for (const p of [host, guest]) {
    await route(p)
    await p.addInitScript(syntheticAudio, 440)
  }
  const link = await create(host)
  await mode(host).selectOption('piano')
  await expect(host.locator('.room-mode')).toContainText('Midi fun room')
  await request(guest, link)
  await connected(guest, 2)
  await action(guest, 'Take seat 4')
  await expect(guest.locator('.my-seat')).toHaveAttribute('data-seat', '4')
  await sound(host)
  await sound(guest)
  for (const p of [host, guest])
    await expect(p.locator('.room-dock')).not.toContainText(/Mute|Unmute|Leave seat/)
  await action(guest, 'Switch to OnBoard')
  await action(guest, 'Cancel')
  await expect(guest.locator('.my-seat')).toHaveAttribute('data-seat', '4')
  await action(guest, 'Switch to OnBoard')
  await action(guest, 'Switch seat')
  await expect(pianoKey(guest, 'C4')).toBeEnabled()
  await expect(host.locator('.board-seat')).toHaveAttribute('data-status', 'Speaking')
  expect(await mic(guest)).toEqual([['live', true]])
  await seatAction(guest, 'Mute')
  await quiet(host)
  await action(guest, 'Switch to seat 5')
  await action(host, 'Switch to seat 5')
  await action(host, 'Switch seat')
  await expect(guest.getByRole('dialog')).toContainText('Seat unavailable')
  await action(guest, 'Got it')
  await expect(guest.locator('.my-seat')).toHaveAttribute('data-status', 'Muted')
  await expect(guest.locator('.host-seat')).toBeDisabled()
  await expect(host.locator('.my-seat')).toHaveAttribute('data-seat', '5')
  await action(guest, 'Switch to seat 8')
  await action(guest, 'Switch seat')
  await expect(guest.locator('.my-seat')).toHaveAttribute('data-seat', '8')
  await expect(pianoKey(guest, 'C4')).toBeDisabled()
  expect(await mic(guest)).toEqual([['live', false]])
  await seatAction(guest, 'Unmute')
  await sound(host)
  await seatAction(host, 'Leave seat')
  await expect(guest.locator('.listener-strip .listener')).toHaveCount(1)
  await quiet(guest)
  await action(host, 'Take the host seat')
  await sound(guest)
  await expect(guest.locator('.host-seat')).toHaveAttribute('data-status', 'Speaking')
  await seatAction(guest, 'Leave seat')
  await quiet(host)
  await expect.poll(() => mic(guest)).toEqual([['ended', true]])
  await exitRoom(host, 'End room')
})

test('Midi fun room on a phone gives each rapid tap its own attack', async ({ browser }) => {
  const phone = await browser.newPage({ hasTouch: true, viewport: { width: 390, height: 844 } })
  try {
    await directory().watch(phone)
    await signaling()(phone)
    await phone.addInitScript(syntheticAudio, 410)
    await create(phone)
    await mode(phone).selectOption('piano')
    await expect(phone.locator('.my-seat')).toHaveAttribute('data-status', /Mic on|Speaking/)
    const key = pianoKey(phone, 'C4')
    await expect(key).toBeInViewport({ ratio: 0.99 })
    const rect = (await key.boundingBox())!
    expect(rect.width).toBeGreaterThan(140)
    expect(rect.height).toBeGreaterThan(44)
    await expect(phone.locator('.natural[tabindex="0"]')).toHaveCount(17)
    // Count audio starts. A short press can remain highlighted until the next
    // one, so visual feedback alone doesn't tell us whether every tap sounded.
    await phone.evaluate(() => {
      const start = OscillatorNode.prototype.start
      window.testVoice.attacks = 0
      OscillatorNode.prototype.start = function (when) {
        window.testVoice.attacks!++
        start.call(this, when)
      }
    })
    const tap = () => phone.touchscreen.tap(rect.x + rect.width * 0.2, rect.y + rect.height * 0.5)
    await tap()
    const first = await phone.evaluate(() => window.testVoice.attacks!)
    expect(first).toBeGreaterThan(0)
    await tap()
    await tap()
    expect(await phone.evaluate(() => window.testVoice.attacks)).toBe(first * 3)
    await expect(key).toHaveAttribute('aria-pressed', 'false')
    await phone.locator('.my-seat').tap()
    await phone.getByRole('button', { name: 'Mute', exact: true }).tap()
    await expect(phone.locator('.my-seat')).toHaveAttribute('data-status', 'Muted')
    await pianoKey(phone, 'C♯4').tap()
    await noteSound(phone)
    await phone.getByRole('button', { name: 'Use portrait layout' }).tap()
    await expect(phone.locator('.midi-landscape')).toHaveCount(0)
    await expect(phone.locator('.natural[tabindex="0"]')).toHaveCount(7)
    await phone.getByRole('button', { name: 'Use landscape layout' }).tap()
    await expect(phone.locator('.midi-turned')).toHaveCount(1)
    await phone.setViewportSize({ width: 844, height: 390 })
    await expect(phone.locator('.midi-turned')).toHaveCount(0)
    await expect(phone.locator('.natural[tabindex="0"]')).toHaveCount(17)
    await expect(key).toBeInViewport({ ratio: 0.99 })
    await mode(phone).selectOption('chill')
    await expect(phone.locator('.midi-landscape')).toHaveCount(0)
    await exitRoom(phone, 'Exit')
  } finally {
    await phone.close()
  }
})

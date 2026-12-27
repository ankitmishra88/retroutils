import { directory } from './directory'
import { expect, type Page } from '@playwright/test'
import { test, signaling, live } from './peers'

test.beforeEach(async ({ page }) => {
  await directory().watch(page)
})
const action = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true }).press('Enter')
const seats = (page: Page) => page.locator('.voice-seat')
const mic = (page: Page) =>
  page.evaluate(() => window.testVoice.tracks.map((t) => [t.readyState, t.enabled]))
const volume = (page: Page) => page.evaluate(() => window.testVoice.level())
const sound = async (page: Page) =>
  expect.poll(() => volume(page), { timeout: 12000 }).toBeGreaterThan(0.06)
const quiet = async (page: Page) => expect.poll(() => volume(page), { timeout: 8000 }).toBeLessThan(0.01)

declare global {
  interface Window {
    testVoice: { tracks: MediaStreamTrack[]; level: () => number; deny: boolean }
  }
}

// Replace the entire device object before app startup. Instrument the final
// mix and silence the local output. No device or microphone permission needed.
function syntheticAudio(frequency: number) {
  const state: Window['testVoice'] = { tracks: [], level: () => -1, deny: false }
  window.testVoice = state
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
        const context = new AudioContext()
        await context.resume()
        const output = context.createMediaStreamDestination()
        const source = context.createOscillator()
        source.frequency.value = frequency
        const gain = context.createGain()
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
  await expect(seats(host)).toHaveCount(8)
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

test('listening is opt-in and blocked microphones never claim a seat', async ({ page }) => {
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
  await action(page, 'Take seat 1')
  await expect(page.getByText(/Microphone access is blocked/)).toBeVisible()
  expect(await mic(page)).toEqual([])
  await expect(page.getByRole('button', { name: /Take seat [1-8]/ })).toHaveCount(8)
  await page.evaluate(() => {
    window.testVoice.deny = false
  })
  await action(page, 'Take seat 1')
  await expect(page.getByRole('button', { name: 'Mute', exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  await action(page, 'Converter')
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
  await expect(seats(guest)).toHaveCount(8)
  expect(await mic(host)).toEqual([])
  expect(await mic(guest)).toEqual([])
  expect(guest.url()).not.toContain('#room=')
  await action(guest, 'Take seat 3')
  await expect(host.locator('[data-seat="3"]')).toHaveAttribute('data-status', 'Speaking')
  await sound(host)
  await quiet(guest)
  await action(guest, 'Mute')
  await expect(host.locator('[data-seat="3"]')).toHaveAttribute('data-status', 'Muted')
  await quiet(host)
  await action(host, 'Take seat 1')
  await sound(guest)
  await quiet(host)
  await action(guest, 'Unmute')
  await sound(host)
  await action(guest, 'Stand up')
  await quiet(host)
  await expect.poll(() => mic(guest)).toEqual([['ended', true]])
  await expect(host.getByRole('button', { name: 'Take seat 3' })).toBeVisible()
  await action(host, 'End room')
  await host.getByRole('dialog').getByRole('button', { name: 'End room' }).press('Enter')
  await expect(guest.getByRole('alert')).toHaveText(/ended|closed/)
  expect(await mic(host)).toEqual([['ended', true]])
  if (live) expect(signals.some((msg) => msg.includes('OFFER'))).toBe(true)
  expect(signals.some((s) => s.includes(link.split('=')[1]) || s.includes('m=audio'))).toBe(false)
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
  await expect(host.getByRole('button', { name: 'Take seat 5' })).toBeEnabled()
})

import { test as base, expect, type Page, type WebSocketRoute } from '@playwright/test'
import { readFile } from 'node:fs/promises'

const live = process.env.LIVE_PAIRING === '1'
const click = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click()
const choose = (page: Page) => page.getByLabel('Choose photos and videos')
const field = (page: Page) => page.getByLabel('Private share link')

// Some WebKit hosts provide only local mDNS candidates. Exercise WebKit
// against a real Chromium peer by default and allow same-engine checks.
const test = base.extend<{ receiver: Page }>({
  receiver: async ({ browserName, browser, playwright }, use) => {
    const second =
      browserName === 'webkit' && process.env.SAME_ENGINE !== '1'
        ? await playwright.chromium.launch()
        : undefined
    const page = await (second ?? browser).newPage({ viewport: { width: 375, height: 760 } })
    try {
      await use(page)
    } finally {
      await page.close()
      await second?.close()
    }
  },
})

// Keep CI independent of the public pairing service. Only the offer/answer
// exchange is local to the test. Browsers use their real WebRTC data channels.
function signaling() {
  const peers = new Map<string, WebSocketRoute>()
  return async (page: Page) => {
    await page.routeWebSocket('wss://0.peerjs.com/**', (socket) => {
      const id = new URL(socket.url()).searchParams.get('id')!
      peers.set(id, socket)
      socket.onClose(() => {
        peers.delete(id)
      })
      socket.onMessage((raw) => {
        const msg = JSON.parse(raw.toString())
        if (!msg.dst) return
        const target = peers.get(msg.dst)
        if (target) target.send(JSON.stringify({ ...msg, src: id }))
        else if (msg.type === 'OFFER') socket.send(JSON.stringify({ type: 'EXPIRE', src: msg.dst }))
      })
      socket.send(JSON.stringify({ type: 'OPEN' }))
    })
  }
}

test('private invitations are opt-in, validate inputs and fit a small phone', async ({ page }) => {
  const sockets: string[] = []
  page.on('websocket', (ws) => sockets.push(ws.url()))
  await page.setViewportSize({ width: 320, height: 750 })
  await page.goto('./')
  await click(page, 'Quick Share')
  await choose(page).setInputFiles(['tests/fixtures/from-png.png', 'tests/fixtures/from-svg.svg'])
  await expect(page.getByRole('alert')).toContainText('Skipped')
  await expect(page.getByText('from-png.png')).toBeVisible()
  await expect(page.getByText('from-svg.svg')).toHaveCount(0)
  await click(page, 'Switch to dark mode')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  await click(page, 'Clear all')
  await click(page, 'Converter')
  await expect(page.getByRole('heading', { name: 'Image Converter' })).toBeVisible()
  await page.goto('./#share=invalid')
  await expect(page.getByRole('alert')).toContainText('complete link')
  await page.goto('./#share=' + 'e'.repeat(64))
  await expect(page.getByRole('button', { name: 'Request files' })).toBeVisible()
  expect(sockets).toEqual([])
})

test('revocation and the ten-minute deadline close unused invitations', async ({ page }) => {
  await signaling()(page)
  await page.clock.install()
  await page.goto('./#share')
  await choose(page).setInputFiles('tests/fixtures/from-png.png')
  await click(page, 'Create private link')
  const original = await field(page).inputValue()
  await click(page, 'Revoke link')
  await expect(field(page)).toHaveCount(0)
  await click(page, 'Create private link')
  expect(await field(page).inputValue()).not.toBe(original)
  await page.clock.fastForward(601000)
  await expect(page.getByRole('alert')).toContainText('expired')
  await expect(field(page)).toHaveCount(0)
})

test('declining closes the link before exposing the filenames', async ({ page: sender, receiver }) => {
  const route = signaling()
  await route(sender)
  await route(receiver)
  await sender.goto('./#share')
  await choose(sender).setInputFiles('tests/fixtures/from-heic.heic')
  await click(sender, 'Create private link')
  const link = await field(sender).inputValue()
  await receiver.goto(link)
  await click(receiver, 'Request files')
  await expect(receiver.locator('.verify-code')).toBeVisible()
  await click(sender, 'Decline and close link')
  await expect(receiver.getByRole('alert')).toContainText('connection closed')
  await expect(receiver.getByText('from-heic.heic')).toHaveCount(0)
  await expect(receiver.locator('a[download]')).toHaveCount(0)
  await expect(field(sender)).toHaveCount(0)
})

test('one peer receives byte-identical files only after both approvals', async ({
  page: sender,
  receiver,
  baseURL,
}) => {
  const route = signaling()
  const requests: string[] = []
  const signals: string[] = []
  const problems: string[] = []
  for (const p of [sender, receiver]) {
    if (!live) await route(p)
    p.on('pageerror', (err) => problems.push(err.message))
    p.on('request', (req) => {
      const url = new URL(req.url())
      if (url.protocol === 'blob:' || url.protocol === 'data:') return
      requests.push(req.url())
      if (req.method() !== 'GET' || url.origin !== new URL(baseURL!).origin)
        problems.push('unexpected HTTP request')
    })
    p.on('websocket', (ws) => {
      signals.push(ws.url())
      ws.on('framesent', (f) => signals.push(f.payload.toString()))
    })
  }
  await sender.goto('./#share')
  const photo = {
    name: 'private-photo.png',
    mimeType: 'image/png',
    buffer: await readFile('tests/fixtures/from-png.png'),
  }
  const video = {
    name: 'private-movie.webm',
    mimeType: 'video/webm',
    buffer: process.env.VIDEO_FIXTURE
      ? await readFile(process.env.VIDEO_FIXTURE)
      : Buffer.alloc(2 * 1024 * 1024 + 15, 42),
  }
  await choose(sender).setInputFiles([photo, video])
  await click(sender, 'Create private link')
  const link = await field(sender).inputValue()
  expect(link.startsWith(baseURL! + '#share=')).toBe(true)
  const secret = link.split('#share=')[1]
  expect(secret).toMatch(/^[0-9a-f]{64}$/)
  await expect(sender.getByRole('img', { name: 'Scan to request these files' })).toBeVisible()
  await receiver.goto(link)
  await click(receiver, 'Request files')
  await expect(sender.locator('.verify-code')).toHaveText(/^\d{6}$/)
  await expect(receiver.locator('.verify-code')).toHaveText(
    await sender.locator('.verify-code').innerText(),
  )
  expect(receiver.url()).not.toContain(secret)
  await expect(receiver.locator('a[download]')).toHaveCount(0)
  await expect(receiver.getByRole('button', { name: 'Receive files' })).toHaveCount(0)
  await click(sender, 'Approve transfer')
  await expect(receiver.getByRole('button', { name: 'Receive files' })).toBeVisible()
  await expect(receiver.getByText(photo.name)).toHaveCount(0)
  await click(receiver, 'Receive files')
  await expect(receiver.getByText('Files received', { exact: true })).toBeVisible()
  await expect(sender.getByText('Transfer complete', { exact: true })).toBeVisible()
  for (const file of [photo, video]) {
    const download = receiver.waitForEvent('download')
    await receiver.getByRole('link', { name: 'Save ' + file.name }).click()
    const saved = await download
    expect(saved.suggestedFilename()).toBe(file.name)
    expect((await readFile(await saved.path())).equals(file.buffer)).toBe(true)
  }
  expect(await receiver.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
  if (live) expect(signals.some((s) => s.includes('OFFER'))).toBe(true)
  for (const raw of [...requests, ...signals]) {
    if ([secret, photo.name, video.name].some((v) => raw.includes(v)))
      problems.push('sensitive data left the page')
  }
  expect(problems).toEqual([])
  await click(receiver, 'Clear files')
  await expect(receiver.locator('a[download]')).toHaveCount(0)
  await receiver.goto(link)
  await click(receiver, 'Request files')
  await expect(receiver.getByRole('alert')).toContainText(/unavailable|connect directly/)
})

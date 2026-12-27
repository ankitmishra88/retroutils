import { test as base, type Page, type WebSocketRoute } from '@playwright/test'
import { directory } from './directory'

export const live = process.env.LIVE_PAIRING === '1'

// Some WebKit hosts provide only local mDNS candidates. Exercise WebKit
// against a real Chromium peer by default and allow same-engine checks.
export const test = base.extend<{ receiver: Page }>({
  receiver: async ({ browserName, browser, playwright }, use) => {
    const second =
      browserName === 'webkit' && process.env.SAME_ENGINE !== '1'
        ? await playwright.chromium.launch()
        : undefined
    const page = await (second ?? browser).newPage({ viewport: { width: 375, height: 760 } })
    try {
      await directory().watch(page)
      await use(page)
    } finally {
      await page.close()
      await second?.close()
    }
  },
})

// Keep CI independent of the public pairing service. Only the offer/answer
// exchange is local to the test. Browsers use their real WebRTC data channels.
export function signaling(onRegister?: (page: Page, socket: WebSocketRoute) => void) {
  const peers = new Map<string, WebSocketRoute>()
  return async (page: Page) => {
    await page.routeWebSocket('wss://0.peerjs.com/**', (socket) => {
      const id = new URL(socket.url()).searchParams.get('id')!
      const expired = new Set<string>()
      peers.set(id, socket)
      onRegister?.(page, socket)
      socket.onClose(() => {
        if (peers.get(id) === socket) peers.delete(id)
      })
      socket.onMessage((raw) => {
        const msg = JSON.parse(raw.toString())
        if (!msg.dst) return
        const target = peers.get(msg.dst)
        if (target) target.send(JSON.stringify({ ...msg, src: id }))
        // The live service can leave repeat offers to a missing room unanswered.
        else if (msg.type === 'OFFER' && !expired.has(msg.dst)) {
          expired.add(msg.dst)
          socket.send(JSON.stringify({ type: 'EXPIRE', src: msg.dst }))
        }
      })
      socket.send(JSON.stringify({ type: 'OPEN' }))
    })
  }
}

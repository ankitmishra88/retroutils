import type { Page, WebSocketRoute } from '@playwright/test'

export const realDirectory = process.env.LIVE_DIRECTORY === '1'
const endpoints = /^wss:\/\/(nos\.lol|relay\.primal\.net)\//

// Deterministic relay for CI. Exercise the real Nostr events and deduplication,
// with distinct browser storage for each participant. No database or tab sharing.
export function directory() {
  const readers = new Set<WebSocketRoute>()
  const frames: string[] = []
  const watch = async (page: Page) => {
    if (realDirectory) {
      page.on('websocket', (socket) => {
        if (endpoints.test(socket.url()))
          socket.on('framesent', (frame) => frames.push(frame.payload.toString()))
      })
      return
    }
    await page.routeWebSocket(endpoints, (socket) => {
      socket.onClose(() => {
        readers.delete(socket)
      })
      socket.onMessage((data) => {
        frames.push(data.toString())
        const [op, item] = JSON.parse(data.toString())
        if (op === 'REQ') {
          readers.add(socket)
          socket.send(JSON.stringify(['EOSE', item]))
        } else if (op === 'EVENT') {
          socket.send(JSON.stringify(['OK', item.id, true, '']))
          for (const r of readers)
            if (r.url() === socket.url()) r.send(JSON.stringify(['EVENT', 'lobby', item]))
        }
      })
    })
  }
  return { watch, frames }
}

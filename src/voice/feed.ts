import { finalizeEvent, verifyEvent, type Event } from 'nostr-tools/pure'

const relays = ['wss://relay.primal.net', 'wss://nos.lol']
export type Status = 'connecting' | 'live' | 'offline'
export interface RelayScope {
  kind: number
  topic: string
  lifetime: number
  maxContent: number
}

export function relayEvent({ kind, topic, lifetime }: RelayScope, key: Uint8Array, payload: object) {
  const now = Date.now()
  const created_at = Math.floor(now / 1000)
  return finalizeEvent(
    {
      created_at,
      kind,
      content: JSON.stringify({ ...payload, time: now }),
      tags: [
        ['t', topic],
        ['expiration', String(created_at + lifetime / 1000)],
      ],
    },
    key,
  )
}

function readEvent({ kind, topic, lifetime, maxContent }: RelayScope, value: Event) {
  if (
    !value ||
    value.kind !== kind ||
    !Array.isArray(value.tags) ||
    !value.tags.some((t) => t[0] === 't' && t[1] === topic) ||
    typeof value.content !== 'string' ||
    value.content.length > maxContent ||
    Math.abs(Date.now() - value.created_at * 1000) > lifetime ||
    !verifyEvent(value)
  )
    return
  const data = JSON.parse(value.content)
  if (!Number.isSafeInteger(data?.time) || Math.floor(data.time / 1000) !== value.created_at) return
  return data
}

interface Handlers {
  connected: () => Event | undefined
  incoming: (key: string, value: Record<string, unknown>) => void
  status: (status: Status) => void
  published?: (id: string) => void
}

// One subscription per relay. Never pool with file sharing or room traffic.
export class Feed {
  private sockets = new Set<WebSocket>()
  private ready = new Set<WebSocket>()
  private timers = new Set<number>()
  private stopped = false
  private seen = new Set<string>()
  private initial?: number
  constructor(
    private scope: RelayScope,
    private handlers: Handlers,
  ) {
    this.initial = window.setTimeout(() => {
      if (!this.ready.size) handlers.status('offline')
    }, 8500)
    for (const url of relays) this.connect(url)
  }
  private connect(url: string, retry = 3000) {
    if (this.stopped) return
    let socket: WebSocket
    try {
      socket = new WebSocket(url)
    } catch {
      // A browser policy may block one relay before it opens a socket.
      return
    }
    this.sockets.add(socket)
    const timeout = window.setTimeout(() => socket.close(), 12000)
    const { kind, topic, maxContent } = this.scope
    const id = 'lobby'
    let budget = 120
    let start = Date.now()
    socket.onopen = () =>
      socket.send(JSON.stringify(['REQ', id, { kinds: [kind], '#t': [topic], limit: 0 }]))
    socket.onerror = () => socket.close()
    socket.onclose = () => {
      clearTimeout(timeout)
      this.sockets.delete(socket)
      this.ready.delete(socket)
      if (this.stopped) return
      if (!this.ready.size && !this.sockets.size) this.handlers.status('offline')
      const delay = window.setTimeout(
        () => {
          this.timers.delete(delay)
          this.connect(url, Math.min(45000, retry * 2))
        },
        retry + Math.random() * 1000,
      )
      this.timers.add(delay)
    }
    socket.onmessage = ({ data }) => {
      if (this.stopped || typeof data !== 'string' || data.length > maxContent * 2 + 1120) return
      try {
        const [op, subscription, value] = JSON.parse(data)
        if (op === 'OK' && value === true) return this.handlers.published?.(subscription)
        if (subscription !== id) return
        if (op === 'CLOSED') return socket.close()
        if (op === 'EOSE' && !this.ready.has(socket)) {
          clearTimeout(timeout)
          retry = 3000
          this.ready.add(socket)
          this.handlers.status('live')
          const hello = this.handlers.connected()
          if (hello) socket.send(JSON.stringify(['EVENT', hello]))
          return
        }
        if (op !== 'EVENT' || !this.ready.has(socket) || this.seen.has(value?.id)) return
        if (Date.now() - start > 1000) {
          budget = 120
          start = Date.now()
        }
        if (--budget < 0) return
        const payload = readEvent(this.scope, value)
        if (!payload) return
        if (this.seen.size >= 2048) this.seen.clear()
        this.seen.add(value.id)
        this.handlers.incoming(value.pubkey, payload)
      } catch {
        /* Ignore malformed or unrelated traffic on public relays. */
      }
    }
  }
  send(message: Event) {
    const frame = JSON.stringify(['EVENT', message])
    for (const socket of this.ready)
      if (socket.readyState === WebSocket.OPEN && socket.bufferedAmount < 65536) socket.send(frame)
  }
  close(flush = false) {
    this.stopped = true
    clearTimeout(this.initial)
    for (const timer of this.timers) clearTimeout(timer)
    // Allow the relays to process a final withdrawal before closing the socket.
    // A disconnected or suspended host is also covered by the listing expiry.
    for (const socket of this.sockets) {
      if (flush && this.ready.has(socket)) window.setTimeout(() => socket.close(), 2000)
      else socket.close()
    }
    this.ready.clear()
  }
}

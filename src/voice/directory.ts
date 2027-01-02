import { generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { Feed, relayEvent, type Status } from './feed'
import { roomProtocol, seats } from './stage'

export type { Status } from './feed'

// Each public room has a temporary signing key. Its public half doubles as the
// public invitation. No private room link is accepted by the directory API.
const kind = 26234 // NIP-01 ephemeral range
const topic =
  `retroutils-voice-v${roomProtocol}-` +
  (globalThis.location?.origin ?? 'local') +
  (globalThis.location?.pathname ?? '/')
const lifetime = 90_000
const pulse = 30_000
export const titleLimit = 20
export function roomTitle(text: unknown) {
  if (typeof text !== 'string') return ''
  const title = text
    .replace(/[\p{Cc}\p{Bidi_Control}]/gu, ' ')
    .trim()
    .slice(0, titleLimit)
    .replace(/[\uD800-\uDBFF]$/, '')
    .trimEnd()
  return /[^\p{Cf}\s]/u.test(title) ? title : ''
}
export interface Listing {
  invite: string
  title: string
  started: number
  people: number
  speaking: number
  piano?: boolean
}
type Details = Omit<Listing, 'invite'>

const directory = { kind, topic, lifetime, maxContent: 640 }
function event(key: Uint8Array, payload: object) {
  return relayEvent(directory, key, payload)
}

// The same announcement can arrive through either relay. Track withdrawals
// too so a delayed copy cannot bring back a locked or closed room.
export class Listings {
  private entries = new Map<string, { time: number; expires: number; room?: Listing }>()
  receive(invite: string, data: Record<string, unknown>, now: number) {
    const { time, title, started, people, speaking, type } = data
    if (typeof time !== 'number' || time <= (this.entries.get(invite)?.time ?? 0)) return false
    if (this.entries.size >= 1024 && !this.entries.has(invite)) return false
    const expires = now + lifetime
    if (type === 'leave') this.entries.set(invite, { time, expires })
    else {
      if (
        type !== 'room' ||
        typeof title !== 'string' ||
        !title ||
        title !== roomTitle(title) ||
        typeof started !== 'number' ||
        !Number.isSafeInteger(started) ||
        started <= 0 ||
        started > time ||
        typeof people !== 'number' ||
        !Number.isSafeInteger(people) ||
        people < 1 ||
        typeof speaking !== 'number' ||
        !Number.isInteger(speaking) ||
        speaking < 0 ||
        speaking > Math.min(seats, people)
      )
        return false
      this.entries.set(invite, {
        time,
        expires,
        room: { invite, title, started, people, speaking, piano: data.piano === true },
      })
    }
    return true
  }
  current(now = Date.now()) {
    const rooms: Listing[] = []
    for (const [key, entry] of this.entries) {
      if (entry.expires <= now) this.entries.delete(key)
      else if (entry.room) rooms.push(entry.room)
    }
    return rooms.sort((a, b) => b.started - a.started || a.invite.localeCompare(b.invite))
  }
}

export function browse(update: (rooms: Listing[]) => void, status: (state: Status) => void) {
  const listings = new Listings()
  const key = generateSecretKey()
  const query = () => event(key, { type: 'query' })
  let previous: Listing[] = []
  const render = () => {
    const rooms = listings.current()
    if (rooms.length !== previous.length || rooms.some((r, i) => r !== previous[i])) {
      previous = rooms
      update(rooms)
    }
  }
  const feed = new Feed(directory, {
    connected: query,
    status,
    incoming: (id, data) => {
      if (listings.receive(id, data, Date.now())) render()
    },
  })
  const timer = window.setInterval(render, 3000)
  function refresh() {
    render()
    feed.send(query())
  }
  function visible() {
    if (!document.hidden) refresh()
  }
  document.addEventListener('visibilitychange', visible)
  return {
    refresh,
    close() {
      document.removeEventListener('visibilitychange', visible)
      clearInterval(timer)
      feed.close()
    },
  }
}

export class PublicRoom {
  readonly invite: string
  private feed?: Feed
  private details?: Details
  private timer?: number
  private pending?: number
  private check?: number
  private sent = 0
  private lastAck = 0
  private ids = new Set<string>()
  constructor(
    private status: (status: Status) => void,
    private key = generateSecretKey(),
  ) {
    this.invite = getPublicKey(key)
  }

  // This is an ephemeral listing identity, never an account or a private
  // invitation. Transfer only over the encrypted link to the next moderator.
  successorKey() {
    return Array.from(this.key)
  }
  static restore(invite: string, value: number[], status: (s: Status) => void) {
    if (
      !Array.isArray(value) ||
      value.length !== 32 ||
      !value.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)
    )
      throw Error()
    const restored = new PublicRoom(status, Uint8Array.from(value))
    if (restored.invite !== invite) throw Error()
    return restored
  }
  private announcement() {
    if (!this.details) return
    const message = event(this.key, { type: 'room', ...this.details })
    this.sent = Date.now()
    if (this.ids.size > 24) this.ids.delete(this.ids.values().next().value!)
    this.ids.add(message.id)
    return message
  }
  private announce = () => {
    clearTimeout(this.pending)
    this.pending = undefined
    const message = this.announcement()
    if (message) this.feed?.send(message)
  }
  private schedule(delay: number) {
    if (this.pending === undefined) this.pending = window.setTimeout(this.announce, delay)
  }
  update(details: Details) {
    if (
      this.details?.title === details.title &&
      this.details.people === details.people &&
      this.details.piano === details.piano &&
      this.details.speaking === details.speaking
    )
      return
    this.details = details
    if (this.feed) return this.schedule(350)
    this.status('connecting')
    this.feed = new Feed(directory, {
      connected: () => this.announcement(),
      status: (s) => {
        if (s === 'offline') this.status(s)
      },
      incoming: (_, data) => {
        if (data.type === 'query') this.schedule(Math.max(120, 1500 - (Date.now() - this.sent)))
      },
      published: (id) => {
        if (this.ids.delete(id)) {
          this.lastAck = Date.now()
          this.status('live')
        }
      },
    })
    this.check = window.setTimeout(() => {
      if (!this.lastAck) this.status('offline')
    }, 10000)
    this.timer = window.setInterval(() => {
      if (Date.now() - this.lastAck > pulse * 2) this.status('offline')
      this.announce()
    }, pulse)
  }
  hide(withdraw = true) {
    clearInterval(this.timer)
    clearTimeout(this.pending)
    clearTimeout(this.check)
    this.pending = undefined
    this.details = undefined
    this.lastAck = 0
    this.ids.clear()
    if (!this.feed) return
    if (withdraw) this.feed.send(event(this.key, { type: 'leave' }))
    this.feed.close(true)
    this.feed = undefined
  }
}

// Older clients reject the reserved host seat. Keep discovery, pairing and
// the handshake on one protocol so they only join compatible rooms.
export const roomProtocol = 4
export const guestSeats = 8
// Keep guest numbers stable. Only succession can assign the host seat.
export const hostSeat = guestSeats
export const seats = guestSeats + 1
export interface Member {
  id: number
  seat: number | null
  muted: boolean
  returning?: boolean
}
export interface Roster {
  members: Member[]
  locked: boolean
  onBoard?: number
}

const colors = [
  'Mint',
  'Peach',
  'Sky',
  'Lilac',
  'Honey',
  'Blue',
  'Rose',
  'Lime',
  'Ruby',
  'Plum',
  'Ice',
  'Gold',
  'Indigo',
  'Jade',
  'Coral',
  'Pink',
]
const names = [
  'Fox',
  'Cat',
  'Cub',
  'Otter',
  'Owl',
  'Frog',
  'Koala',
  'Deer',
  'Panda',
  'Pup',
  'Duck',
  'Bee',
  'Seal',
  'Lynx',
  'Koi',
  'Bunny',
]
export function nickname(id: number) {
  if (id >= 2 ** 32) id %= 256
  const suffix = Math.floor(id / 256)
  return colors[Math.floor(id / 16) % 16] + ' ' + names[id % 16] + (suffix ? ' ' + (suffix + 1) : '')
}
export function validSeat(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < guestSeats
}

// Only the host assigns identities and seats. Guests never specify a sender ID.
export class Stage {
  members = new Map<number, Member>()
  locked = false
  onBoard?: number

  setPiano(enabled: boolean) {
    this.onBoard = enabled ? 0 : undefined
  }
  leaveHost() {
    const [host, successor] = this.members.values()
    if (host) this.members.delete(host.id)
    if (successor) successor.seat = hostSeat
  }
  canPlay(id: number) {
    if (this.onBoard === undefined) return false
    return id === this.members.keys().next().value || this.members.get(id)?.seat === this.onBoard
  }
  // A returning device can reclaim its own identity, never its former seat.
  private assigned = new Set<number>()
  recent() {
    return [...this.assigned].filter((id) => id >= 2 ** 32 && !this.members.has(id)).slice(-128)
  }
  // Roster order is also the succession order. Keep the surviving seats,
  // locks and issued nicknames when this browser becomes moderator.
  adopt(roster: Roster, recent: number[] = []) {
    if (!Array.isArray(recent) || recent.length > 128) throw Error()
    for (const id of recent) {
      if (!Number.isSafeInteger(id) || id < 2 ** 32) throw Error()
      this.assigned.add(id)
    }
    this.locked = roster.locked
    this.onBoard = roster.onBoard
    this.members.clear()
    for (const m of roster.members) {
      this.assigned.add(m.id)
      this.members.set(m.id, { ...m })
    }
  }
  join(device?: number) {
    let id = device ?? crypto.getRandomValues(new Uint8Array(1))[0]
    if (device === undefined) while (this.assigned.has(id)) id++
    if (this.members.has(id)) throw Error('Already present')
    const member: Member = { id, seat: this.members.size ? null : hostSeat, muted: true }
    if (this.assigned.delete(id)) member.returning = true
    this.assigned.add(id)
    this.members.set(id, member)
    return member
  }
  take(member: Member, seat: number) {
    if (!validSeat(seat) || this.members.get(member.id) !== member || member.seat !== null) return false
    for (const other of this.members.values()) if (other.seat === seat) return false
    member.seat = seat
    member.muted = this.onBoard === seat
    return true
  }
  stand(member: Member) {
    if (member.seat !== hostSeat) member.seat = null
    member.muted = true
  }
  snapshot(): Roster {
    return {
      locked: this.locked,
      onBoard: this.onBoard,
      members: Array.from(this.members.values(), (m) => ({ ...m })),
    }
  }
}

export function readRoster(value: Roster, me: number): Roster {
  if (!value || typeof value.locked !== 'boolean' || !Array.isArray(value.members)) throw Error()
  const ids = new Set<number>(),
    taken = new Set<number>()
  const members = value.members.map(({ id, seat, muted, returning }, index) => {
    if (!Number.isSafeInteger(id) || id < 0 || ids.has(id) || typeof muted !== 'boolean') throw Error()
    ids.add(id)
    if (index === 0) {
      if (seat !== hostSeat) throw Error()
    } else if (seat !== null) {
      if (!validSeat(seat) || taken.has(seat)) throw Error()
      taken.add(seat)
    } else if (!muted) throw Error()
    return returning === true ? { id, seat, muted, returning } : { id, seat, muted }
  })
  if (!ids.has(me)) throw Error()
  const { onBoard } = value
  if (onBoard !== undefined && onBoard !== 0) throw Error()
  return { members, locked: value.locked, onBoard }
}

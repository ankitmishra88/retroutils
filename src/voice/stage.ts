export const seats = 8
export interface Member {
  id: number
  seat: number | null
  muted: boolean
}
export interface Roster {
  members: Member[]
  locked: boolean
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
  const suffix = Math.floor(id / 256)
  return colors[Math.floor(id / 16) % 16] + ' ' + names[id % 16] + (suffix ? ' ' + (suffix + 1) : '')
}
export function validSeat(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < seats
}

// Only the host assigns identities and seats. Guests never specify a sender ID.
export class Stage {
  members = new Map<number, Member>()
  locked = false
  // Do not reuse a departed chat participant’s identity.
  private assigned = new Set<number>()
  // Roster order is also the succession order. Keep the surviving seats,
  // locks and issued nicknames when this browser becomes moderator.
  adopt(roster: Roster) {
    this.locked = roster.locked
    this.members.clear()
    for (const m of roster.members) {
      this.assigned.add(m.id)
      this.members.set(m.id, { ...m })
    }
  }
  join() {
    let id = crypto.getRandomValues(new Uint8Array(1))[0]
    while (this.assigned.has(id)) id++
    this.assigned.add(id)
    const member: Member = { id, seat: null, muted: true }
    this.members.set(id, member)
    return member
  }
  take(member: Member, seat: number) {
    if (!validSeat(seat) || this.members.get(member.id) !== member || member.seat !== null) return false
    for (const other of this.members.values()) if (other.seat === seat) return false
    member.seat = seat
    member.muted = false
    return true
  }
  stand(member: Member) {
    member.seat = null
    member.muted = true
  }
  snapshot(): Roster {
    return { locked: this.locked, members: Array.from(this.members.values(), (m) => ({ ...m })) }
  }
}

export function readRoster(value: Roster, me: number): Roster {
  if (!value || typeof value.locked !== 'boolean' || !Array.isArray(value.members)) throw Error()
  const ids = new Set<number>(),
    taken = new Set<number>()
  const members = value.members.map(({ id, seat, muted }) => {
    if (!Number.isSafeInteger(id) || id < 0 || ids.has(id) || typeof muted !== 'boolean') throw Error()
    ids.add(id)
    if (seat !== null) {
      if (!validSeat(seat) || taken.has(seat)) throw Error()
      taken.add(seat)
    } else if (!muted) throw Error()
    return { id, seat, muted }
  })
  if (!ids.has(me)) throw Error()
  return { members, locked: value.locked }
}

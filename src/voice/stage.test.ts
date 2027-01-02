import { expect, it } from 'vitest'
import { guestSeats, hostSeat, nickname, readRoster, seats, Stage } from './stage'
import { directRTC } from '../share/peer'

it('assigns unique anonymous names and keeps listeners off the mic', () => {
  const room = new Stage()
  const members = Array.from({ length: 48 }, () => room.join())
  expect(new Set(members.map((m) => nickname(m.id))).size).toBe(members.length)
  expect(members[0]).toMatchObject({ seat: hostSeat, muted: true })
  expect(members.slice(1).every((m) => m.muted && m.seat === null)).toBe(true)
})

it('resolves competing requests once and frees the seat on stand or departure', () => {
  const room = new Stage()
  room.join()
  const a = room.join(),
    b = room.join()
  expect(room.take(a, 2)).toBe(true)
  expect(room.take(b, 2)).toBe(false)
  expect(room.take(a, 3)).toBe(false)
  const before = room.snapshot()
  room.stand(a)
  expect(before.members[1].seat).toBe(2)
  expect(a.muted).toBe(true)
  expect(room.take(b, 2)).toBe(true)
  room.members.delete(b.id)
  expect(room.take(b, 1)).toBe(false)
  expect(room.take(a, 2)).toBe(true)
})

it('reserves the top seat for the host and rejects duplicate or invalid guest seats', () => {
  const room = new Stage()
  const host = room.join()
  expect(host.seat).toBe(hostSeat)
  const user = room.join()
  for (const n of [-1, NaN, 8, 0.5, Infinity]) expect(room.take(user, n)).toBe(false)
  for (let i = 0; i < guestSeats; i++) expect(room.take(room.join(), i)).toBe(true)
  expect(seats).toBe(9)
  expect(room.members.size).toBe(seats + 1)
  const state = room.snapshot()
  expect(readRoster(state, user.id)).toEqual(state)
  state.members[1].seat = hostSeat
  expect(() => readRoster(state, user.id)).toThrow()
  state.members[1].seat = 1
  expect(() => readRoster(state, user.id)).toThrow()
  expect(() => readRoster({ members: [user, user], locked: false }, user.id)).toThrow()
})

it('keeps admission order, seat ownership and the lock on transfer', () => {
  const room = new Stage()
  const host = room.join(),
    next = room.join(),
    third = room.join()
  room.locked = true
  room.take(third, 5)
  third.muted = true
  const copy = new Stage()
  const state = room.snapshot()
  copy.adopt(state)
  copy.leaveHost()
  expect(copy.members.has(host.id)).toBe(false)
  expect(copy.snapshot()).toEqual({ locked: true, members: [{ ...next, seat: hostSeat }, third] })
  expect(copy.take(copy.members.get(next.id)!, 5)).toBe(false)
  copy.stand(copy.members.get(third.id)!)
  expect(state.members[2].seat).toBe(5)
})

it('allows only STUN for direct browser connections', () => {
  const urls = directRTC.iceServers!.flatMap((server) => server.urls)
  expect(urls.length).toBeGreaterThan(0)
  expect(urls.every((url) => url.startsWith('stun:'))).toBe(true)
})

it('moves between empty seats atomically, preserves the mic and reserves the top seat', () => {
  const stage = new Stage()
  const host = stage.join(),
    guest = stage.join(),
    other = stage.join()
  stage.setPiano(true)
  host.muted = false
  expect(stage.take(guest, 2)).toBe(true)
  expect(stage.take(other, 3)).toBe(true)
  expect(stage.move(guest, 2, 0)).toBe(true)
  expect(stage.canPlay(guest.id)).toBe(true)
  expect(guest.muted).toBe(false)
  expect(stage.move(other, 3, 0)).toBe(false)
  expect(other).toMatchObject({ seat: 3, muted: false })
  expect(stage.move(guest, 2, 4)).toBe(false)
  guest.muted = true
  expect(stage.move(guest, 0, 4)).toBe(true)
  expect(guest.muted).toBe(true)
  expect(stage.canPlay(guest.id)).toBe(false)
  expect(stage.move(host, hostSeat, 5)).toBe(true)
  expect(stage.move(other, 3, hostSeat)).toBe(false)
  expect(readRoster(stage.snapshot(), guest.id)).toEqual(stage.snapshot())
  stage.stand(host)
  expect(host.seat).toBeNull()
  expect(stage.canPlay(host.id)).toBe(true)
  expect(stage.take(host, hostSeat)).toBe(true)
})

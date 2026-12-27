import { expect, it } from 'vitest'
import { nickname, readRoster, seats, Stage } from './stage'
import { directRTC } from '../share/peer'

it('assigns unique anonymous names and keeps listeners off the mic', () => {
  const room = new Stage()
  const members = Array.from({ length: 48 }, () => room.join())
  expect(new Set(members.map((m) => nickname(m.id))).size).toBe(members.length)
  expect(members.every((m) => m.muted && m.seat === null)).toBe(true)
})

it('resolves competing requests once and frees the seat on stand or departure', () => {
  const room = new Stage(),
    a = room.join(),
    b = room.join()
  expect(room.take(a, 2)).toBe(true)
  expect(room.take(b, 2)).toBe(false)
  expect(room.take(a, 3)).toBe(false)
  const before = room.snapshot()
  room.stand(a)
  expect(before.members[0].seat).toBe(2)
  expect(a.muted).toBe(true)
  expect(room.take(b, 2)).toBe(true)
  room.members.delete(b.id)
  expect(room.take(b, 1)).toBe(false)
  expect(room.take(a, 2)).toBe(true)
})

it('has eight seats and rejects invalid seat numbers and duplicate assignments', () => {
  const room = new Stage()
  const user = room.join()
  for (const n of [-1, NaN, 8, 0.5, Infinity]) expect(room.take(user, n)).toBe(false)
  for (let i = 0; i < seats; i++) expect(room.take(room.join(), i)).toBe(true)
  expect(room.members.size).toBe(9)
  const state = room.snapshot()
  expect(readRoster(state, user.id)).toEqual(state)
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
  copy.members.delete(host.id)
  expect(copy.snapshot()).toEqual({ locked: true, members: [next, third] })
  expect(copy.take(copy.members.get(next.id)!, 5)).toBe(false)
  copy.stand(copy.members.get(third.id)!)
  expect(state.members[2].seat).toBe(5)
})

it('allows only STUN for direct browser connections', () => {
  const urls = directRTC.iceServers!.flatMap((server) => server.urls)
  expect(urls.length).toBeGreaterThan(0)
  expect(urls.every((url) => url.startsWith('stun:'))).toBe(true)
})

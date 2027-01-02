import { expect, it } from 'vitest'
import { Listings, PublicRoom, roomTitle, titleLimit } from './directory'
import { chatText, ChatLimit, messageLimit } from './chat'

const room = { type: 'room', title: 'Listening lounge', time: 1000, started: 700, people: 2, speaking: 1 }

it('limits room names to 20 characters and rejects invisible titles', () => {
  expect(titleLimit).toBe(20)
  expect(roomTitle('x'.repeat(21))).toBe('x'.repeat(20))
  expect(roomTitle('a'.repeat(19) + '🎤')).toBe('a'.repeat(19))
  expect(roomTitle('  \u200B\u202E   ')).toBe('')
})

it('only restores the listing identity that matches the shared invite', () => {
  const status = () => {}
  const room = new PublicRoom(status)
  const key = room.successorKey()
  expect(PublicRoom.restore(room.invite, key, status).invite).toBe(room.invite)
  expect(() => PublicRoom.restore(new PublicRoom(status).invite, key, status)).toThrow()
  expect(() => PublicRoom.restore(room.invite, key.slice(1), status)).toThrow()
})

it('shows newly created rooms first, independent of heartbeat order', () => {
  const list = new Listings()
  list.receive('older', room, 1000)
  list.receive('newer', { ...room, started: 800 }, 1200)
  list.receive('older', { ...room, time: 1500, people: 5 }, 1600)
  expect(list.current(1700).map((x) => [x.invite, x.people])).toEqual([
    ['newer', 2],
    ['older', 5],
  ])
})
it('removes a withdrawn listing and ignores late duplicates from other relays', () => {
  const list = new Listings()
  list.receive('host', room, 1000)
  list.receive('host', { type: 'leave', time: 1100 }, 1100)
  expect(list.receive('host', room, 1200)).toBe(false)
  expect(list.current(1200)).toEqual([])
  list.receive('host', { ...room, time: 1300 }, 1300)
  expect(list.current(1301)).toHaveLength(1)
  expect(list.current(91300)).toEqual([])
})
it('ignores malformed rooms, invisible control characters and impossible counts', () => {
  const list = new Listings()
  for (const field of [
    { type: 'query' },
    { title: '' },
    { title: 5 },
    { title: 'x'.repeat(titleLimit + 1) },
    { started: 1001 },
    { people: -1 },
    { speaking: 3 },
    { people: 10, speaking: 10 },
  ]) {
    expect(list.receive('host', { ...room, ...field }, 1001)).toBe(false)
  }
  expect(roomTitle('   Evening\u202eChat ')).toBe('Evening Chat')
  expect(list.current(1001)).toEqual([])
})
it('keeps chat text plain, bounded and non-empty', () => {
  expect(chatText('  hello 👋  ')).toBe('hello 👋')
  expect(chatText('  \u202e\n  ')).toBe('')
  expect(chatText({ message: 'hi' })).toBe('')
  expect(chatText('a'.repeat(messageLimit + 1))).toBe('')
})
it('limits bursts per sender and recovers automatically', () => {
  const first = new ChatLimit()
  for (let n = 0; n < 6; n++) expect(first.allow(0)).toBe(true)
  expect(first.allow(100)).toBe(false)
  expect(new ChatLimit().allow(100)).toBe(true)
  expect(first.allow(5001)).toBe(true)
})

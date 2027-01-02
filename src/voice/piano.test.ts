import { expect, it } from 'vitest'
import {
  pianoWindow,
  visibleKeys,
  pianoPosition,
  clampOffset,
  initialOffset,
  keyboard,
  keyNames,
  rightEdge,
  validKeys,
  validOffset,
} from './piano'
import { hostSeat, Stage, readRoster } from './stage'
import { readRoom } from './profile'

it('assigns piano access only to the host and one current OnBoard occupant', () => {
  const stage = new Stage()
  const host = stage.join(),
    learner = stage.join(),
    spectator = stage.join()
  expect(stage.canPlay(host.id)).toBe(false)
  stage.setPiano(true)
  expect(stage.onBoard).toBe(0)
  expect(stage.take(host, 0)).toBe(false)
  expect(stage.take(learner, 0)).toBe(true)
  expect(learner.muted).toBe(true)
  expect(stage.take(spectator, 0)).toBe(false)
  expect(stage.take(spectator, 1)).toBe(true)
  expect(stage.canPlay(host.id)).toBe(true)
  expect(stage.canPlay(learner.id)).toBe(true)
  expect(stage.canPlay(spectator.id)).toBe(false)
  expect(stage.canPlay(-1)).toBe(false)
  stage.stand(learner)
  expect(stage.canPlay(learner.id)).toBe(false)
  stage.setPiano(false)
  expect(stage.canPlay(host.id)).toBe(false)
  expect(spectator.seat).toBe(1)
})

it('keeps the host microphone seat separate from OnBoard on switch and handoff', () => {
  const stage = new Stage(),
    host = stage.join(),
    next = stage.join()
  stage.take(next, 0)
  stage.setPiano(true)
  expect(stage.onBoard).toBe(0)
  expect(host.muted).toBe(true)
  const roster = stage.snapshot()
  for (const onBoard of [-1, 8, 1, 1.2])
    expect(() => readRoster({ ...roster, onBoard }, next.id)).toThrow()
  const copy = new Stage()
  copy.adopt(readRoster(roster, next.id))
  copy.leaveHost()
  copy.setPiano(true)
  expect(copy.onBoard).toBe(0)
  expect(copy.canPlay(next.id)).toBe(true)
  expect(copy.members.get(next.id)?.seat).toBe(hostSeat)
  expect(copy.take(copy.join(), 0)).toBe(true)
})
it('checks all 88 keys, keyboard shortcuts and the shared note range', () => {
  expect(keyboard).toHaveLength(88)
  expect(keyboard[0].frequency).toBe(27.5)
  expect(keyboard[48].frequency).toBe(440)
  expect(keyboard.filter((k) => !k.black)).toHaveLength(52)
  expect(new Set(keyboard.map((k) => k.shortcut).filter(Boolean)).size).toBe(25)
  expect(keyNames([21, 60, 64, 67, 108])).toBe('A0 C4 E4 G4 C8')
  expect(validKeys([21, 60, 108])).toBe(true)
  expect(validKeys([])).toBe(true)
  for (const invalid of [
    [109],
    [20],
    [64, 64],
    [60, 59],
    Array.from({ length: 11 }, (_, i) => 21 + i),
    [60.5],
    ['60'],
    [Infinity],
    null,
    0,
    true,
    '',
  ])
    expect(validKeys(invalid)).toBe(false)
})
it('keeps the shared keyboard window within the piano on every device', () => {
  expect(validOffset(initialOffset)).toBe(true)
  expect(clampOffset(-100)).toBe(0)
  expect(clampOffset(10000)).toBe(rightEdge)
  for (const value of [-1, 0.1, rightEdge + 1, null, Infinity, '50', true])
    expect(validOffset(value)).toBe(false)
})
it('remembers a piano room and keeps existing devices in chill mode', () => {
  const room = { title: 'Practice', privateRoom: false, locked: false }
  expect(readRoom({ ...room, piano: true })?.piano).toBe(true)
  expect(readRoom(room)?.piano).toBeFalsy()
  expect(readRoom({ ...room, piano: 'yes' })?.piano).toBeFalsy()
})

it('scales the shared range from one octave through the full keyboard', () => {
  expect(visibleKeys(320)).toBe(7)
  expect(visibleKeys(810)).toBe(17)
  expect(visibleKeys(1360)).toBe(29)
  expect(visibleKeys(3000)).toBe(52)
  expect(pianoWindow(initialOffset, 7, [])).toBe(23)
  expect(pianoWindow(initialOffset, 7, [55])).toBe(20)
  expect(pianoWindow(initialOffset, 7, [72])).toBe(24)
  for (const count of [7, 11, 17, 28, 41, 52]) {
    expect(pianoWindow(0, count, [21])).toBe(0)
    expect(pianoWindow(rightEdge, count, [108])).toBe(52 - count)
    for (let i = 0; i <= 52 - count; i++) expect(pianoWindow(pianoPosition(i, count), count, [])).toBe(i)
  }
})

import { expect, it } from 'vitest'
import { displayName, memberNumber, newDevice, readProfile, roomToken } from './profile'
import { Stage } from './stage'
import { makeSecret } from '../share/channel'

it('keeps the local ID private and creates stable, room-specific member numbers', async () => {
  const first = newDevice()
  const link = makeSecret()
  const token = await roomToken(first.id, link)
  const id = await memberNumber(token)
  expect(token).not.toBe(first.id)
  expect(await memberNumber(await roomToken(first.id, link))).toBe(id)
  expect(await memberNumber(await roomToken(first.id, makeSecret()))).not.toBe(id)
  expect(await memberNumber(await roomToken(newDevice().id, link))).not.toBe(id)
  expect(Number.isSafeInteger(id)).toBe(true)
  await expect(memberNumber('bad')).rejects.toThrow()
  expect(JSON.stringify(readProfile({ ...first.profile, id: first.id }))).not.toContain(first.id)
})

it('recognizes a returning device after handoff without restoring microphone or seat', () => {
  const original = new Stage()
  original.join()
  const id = 2 ** 32 + 5
  const person = original.join(id)
  expect(original.take(person, 1)).toBe(true)
  expect(() => original.join(id)).toThrow()
  original.members.delete(id)
  const next = new Stage()
  next.adopt(original.snapshot(), original.recent())
  expect(next.join(id)).toEqual({ id, returning: true, seat: null, muted: true })
})

it('validates display names and limits photos to embedded JPEG thumbnails', () => {
  const profile = newDevice().profile
  expect(displayName(' \u202e test    1 ')).toBe('test 1')
  expect(displayName('  \u200b ')).toBe('')
  expect(displayName('वीणा')).toBe('वीणा')
  expect(readProfile({ ...profile, avatar: -1 })).toBeUndefined()
  expect(readProfile({ ...profile, name: 'a'.repeat(29) })).toBeUndefined()
  for (const photo of [
    'https://example.org/pic.jpg',
    'data:image/svg+xml;base64,PHN2Zy8+',
    'data:image/jpeg;base64,/9j/2Q==',
    'data:image/jpeg;base64,' + 'A'.repeat(12000),
  ]) {
    expect(readProfile({ ...profile, photo })).toBeUndefined()
  }
})

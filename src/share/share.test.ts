import { describe, expect, it } from 'vitest'
import { challenge, makeSecret, openChannel, roomId, validSecret } from './channel'
import { blockSize, Inbox, isMedia, mediaType, packetSize } from './media'

describe('private invitation', () => {
  it('creates unique, opaque links and advertises only the room identifier', async () => {
    const secret = makeSecret()
    expect(validSecret(secret)).toBe(true)
    expect(validSecret(secret + 'a')).toBe(false)
    expect(validSecret('')).toBe(false)
    expect(makeSecret()).not.toBe(secret)
    expect(await roomId(secret)).not.toContain(secret)
    expect(await roomId(secret)).toBe(await roomId(secret))
  })
  it('uses fresh sessions and accepts an ordered message in each direction', async () => {
    const a = challenge(),
      b = challenge(),
      secret = makeSecret()
    const sender = await openChannel(secret, true, a, b.buffer)
    const receiver = await openChannel(secret, false, b, a.buffer)
    const other = await openChannel(secret, false, challenge(), a.buffer)
    const data = new TextEncoder().encode('photo')
    const packet = await sender.seal(data)
    expect(new Uint8Array(await receiver.unseal(packet))).toEqual(data)
    expect(new Uint8Array(await sender.unseal(await receiver.seal(data)))).toEqual(data)
    await expect(other.unseal(packet)).rejects.toThrow()
    await expect(receiver.unseal(packet)).rejects.toThrow()
  })
  it('refuses mismatched invitations and invalid handshakes', async () => {
    const a = challenge(),
      b = challenge()
    const sender = await openChannel(makeSecret(), true, a, b.buffer)
    const receiver = await openChannel(makeSecret(), false, b, a.buffer)
    await expect(receiver.unseal(await sender.seal(a))).rejects.toThrow()
    await expect(openChannel(makeSecret(), true, a, new ArrayBuffer(0))).rejects.toThrow()
  })
})

describe('media transfer', () => {
  it.each([
    'clip.mp4.exe',
    '../photo.jpg',
    'web.html',
    'foo.svg',
    'photo.png\u202E.jpg',
    'a\\b.jpg',
    'jpg',
    'constructor',
  ])('rejects unsafe names like %s', (name) => {
    expect(mediaType(name)).toBeUndefined()
  })
  it('supports phone and camera files', () => {
    expect(mediaType('IMG_123.HeIC')).toBe('image/heic')
    expect(mediaType('Summer.MOV')).toBe('video/quicktime')
    expect(isMedia({ name: 'empty.jpg', size: 0 })).toBe(false)
  })
  it('rejects inconsistent lengths and message order', () => {
    expect(() => new Inbox(0, 0)).toThrow()
    expect(() => new Inbox(1, Number.MAX_SAFE_INTEGER + 1)).toThrow()
    const inbox = new Inbox(1, 10)
    expect(() => inbox.append(new ArrayBuffer(10))).toThrow()
    expect(() => inbox.start('wrong.mp4', 9)).toThrow()
    expect(() => inbox.start('bad.svg', 10)).toThrow()
    inbox.start('pic.jpg', 10)
    expect(() => inbox.start('again.jpg', 10)).toThrow()
    expect(() => inbox.append(new ArrayBuffer(11))).toThrow()
  })
  it('assembles partial and whole blocks into separate originals', async () => {
    const inbox = new Inbox(2, blockSize + 4)
    inbox.start('a.webm', blockSize + 1)
    for (let n = 1; n <= 64; n++) expect(inbox.append(new ArrayBuffer(packetSize))).toBe(n === 64)
    inbox.append(Uint8Array.of(37).buffer)
    expect(inbox.done).toBe(false)
    inbox.start('b.png', 3)
    expect(inbox.append(Uint8Array.of(1, 2, 3).buffer)).toBe(true)
    expect(inbox.done).toBe(true)
    expect(inbox.files[0].size).toBe(blockSize + 1)
    expect(inbox.files[0].type).toBe('video/webm')
    expect(new Uint8Array(await inbox.files[0].slice(-1).arrayBuffer())).toEqual(Uint8Array.of(37))
    expect(new Uint8Array(await inbox.files[1].arrayBuffer())).toEqual(Uint8Array.of(1, 2, 3))
  })
})

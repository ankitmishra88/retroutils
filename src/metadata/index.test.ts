import { readFileSync } from 'node:fs'
import { readMetadata } from 'heifer-js'
import UTIF from 'utif2'
import { expect, it } from 'vitest'
import { preserveExif } from './index'

function fixture(name: string) {
  const data = readFileSync(new URL(`../../tests/fixtures/${name}`, import.meta.url))
  return new Blob([new Uint8Array(data)], { type: `image/${name.split('.').pop()}` })
}

const original = fixture('rotated.jpg')
const jpeg = fixture('from-jpg.jpg')

it.each(['jpg', 'png', 'webp', 'tiff', 'heic', 'avif'] as const)(
  'round-trips camera tags in %s and updates orientation and dimensions',
  async (format) => {
    const encoded = fixture(`from-${format}.${format}`)
    const tagged = await preserveExif(original, encoded, 'jpg', format, 64, 64)
    expect(tagged.warning).toBeUndefined()
    expect(tagged.blob.type).toBe(encoded.type)

    // Read the TIFF directory independently, without normalizing on import.
    const bytes = new Uint8Array(await tagged.blob.arrayBuffer())
    const profile =
      format === 'heic' || format === 'avif'
        ? (await readMetadata(bytes)).exif!
        : bytes.slice(Buffer.from(bytes).indexOf('MM\x00*'))
    const [directory] = UTIF.decode(new Uint8Array(profile).buffer)
    expect(directory.t272).toEqual(['Test Camera'])
    expect(directory.t274).toEqual([1])
    expect(directory.t256).toEqual([64])
    expect(directory.t257).toEqual([64])
    expect(directory.exifIFD).toMatchObject({ t40962: [64], t40963: [64] })

    if (format === 'tiff') {
      UTIF.decodeImage(bytes.buffer, directory)
      const raw = await encoded.arrayBuffer()
      const [source] = UTIF.decode(raw)
      UTIF.decodeImage(raw, source)
      expect(directory.data).toEqual(source.data)
    }
    const back = await preserveExif(tagged.blob, jpeg, format, 'jpg', 64, 64)
    expect(back.warning).toBeUndefined()
    expect(Buffer.from(await back.blob.arrayBuffer()).includes('Test Camera')).toBe(true)
  },
)

it('does not add synthetic camera metadata when none is present', async () => {
  const result = await preserveExif(jpeg, jpeg, 'jpg', 'jpg', 64, 64)
  expect(result.blob).toBe(jpeg)
  expect(result.warning).toBeUndefined()
})

it('rebases GPS pointers and preserves little-endian rational values', async () => {
  const input = new Blob([
    new Uint8Array([
      73,
      73,
      42,
      0,
      8,
      0,
      0,
      0,
      1,
      0,
      0x25,
      0x88,
      4,
      0,
      1,
      0,
      0,
      0,
      26,
      0,
      0,
      0, // GPS IFD
      0,
      0,
      0,
      0,
      1,
      0,
      6,
      0,
      5,
      0,
      1,
      0,
      0,
      0,
      44,
      0,
      0,
      0, // Altitude
      0,
      0,
      0,
      0,
      123,
      0,
      0,
      0,
      10,
      0,
      0,
      0, // 123/10 m
    ]),
  ])
  const target = fixture('from-avif.avif')
  const tagged = await preserveExif(input, target, 'tiff', 'avif', 64, 64)
  const { hasGps, exif } = await readMetadata(await tagged.blob.arrayBuffer())
  expect(hasGps).toBe(true)
  const [directory] = UTIF.decode(new Uint8Array(exif!).buffer)
  expect(directory.gpsiIFD).toMatchObject({ t6: [[123, 10]] })
})

it('keeps the converted image and warns if metadata is malformed or unsupported', async () => {
  const bad = new Uint8Array(await original.arrayBuffer())
  const pos = Buffer.from(bad).indexOf('MM\x00*')
  new DataView(bad.buffer).setUint32(pos + 4, 0xffffffff)
  const result = await preserveExif(new Blob([bad]), jpeg, 'jpg', 'jpg', 64, 64)
  expect(result.warning).toContain('EXIF')
  expect(result.blob).toBe(jpeg)
  const gif = fixture('from-gif.gif')
  const unsupported = await preserveExif(original, gif, 'jpg', 'gif', 64, 64)
  expect(unsupported.warning).toContain('GIF')
  expect(unsupported.blob).toBe(gif)
})

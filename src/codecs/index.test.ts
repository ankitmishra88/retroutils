import { crc32, inflateSync } from 'node:zlib'
import UTIF, { type IFD } from 'utif2'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { encodePng } from './png'
import { decodeTiff, encodeTiff } from './tiff'
import { encodeBitmap } from './containers'

class TestImageData {
  data: Uint8ClampedArray<ArrayBuffer>
  width: number
  height: number
  constructor(width: number, height: number) {
    this.width = width
    this.height = height
    this.data = new Uint8ClampedArray(width * height * 4)
  }
}

beforeAll(() => vi.stubGlobal('ImageData', TestImageData))
afterAll(() => vi.unstubAllGlobals())

it('preserves unassociated TIFF alpha and rejects truncated strips', async () => {
  const source = new ImageData(2, 1)
  source.data.set([60, 80, 100, 127, 240, 25, 10, 255])
  const bytes = await encodeTiff(source).arrayBuffer()
  expect(decodeTiff(bytes).data).toEqual(source.data)
  expect(() => decodeTiff(bytes.slice(0, -1))).toThrow('Incomplete TIFF')
})

it.each([
  [1, [1, 2, 3, 4, 5, 6]],
  [2, [3, 2, 1, 6, 5, 4]],
  [3, [6, 5, 4, 3, 2, 1]],
  [4, [4, 5, 6, 1, 2, 3]],
  [5, [1, 4, 2, 5, 3, 6]],
  [6, [4, 1, 5, 2, 6, 3]],
  [7, [6, 3, 5, 2, 4, 1]],
  [8, [3, 6, 2, 5, 1, 4]],
] as const)('applies TIFF orientation %i to non-square pixels', (orientation, expected) => {
  const data = new Uint8Array([1, 2, 3, 4, 5, 6].flatMap((n) => [n, 0, 0, 255]))
  const bytes = UTIF.encodeImage(data, 3, 2, { t274: [orientation] } as unknown as IFD)
  const result = decodeTiff(bytes)
  expect([result.width, result.height]).toEqual(orientation >= 5 ? [2, 3] : [3, 2])
  expect([...result.data.filter((_, i) => i % 4 === 0)]).toEqual(expected)
})

it('marks top-down BGRA pixels and the alpha channel in BMP', async () => {
  const source = new ImageData(1, 2)
  source.data.set([255, 0, 0, 128, 0, 0, 255, 255])
  const bytes = await encodeBitmap(source).arrayBuffer()
  const header = new DataView(bytes)
  expect(header.getInt32(22, true)).toBe(-2)
  expect(header.getUint32(66, true)).toBe(0xff000000)
  expect([...new Uint8Array(bytes, header.getUint32(10, true))]).toEqual([0, 0, 255, 128, 255, 0, 0, 255])
})

it.each([0, 0.2, 0.7, 1])(
  'writes lossless PNG scanlines and valid checksums at %f compression',
  async (compression) => {
    const image = new ImageData(2, 2)
    image.data.set([1, 3, 5, 255, 2, 6, 10, 128, 1, 3, 5, 255, 2, 6, 10, 128])
    const bytes = Buffer.from(await encodePng(image, compression).arrayBuffer())
    const chunks: Buffer[] = []
    for (let start = 8; start < bytes.length;) {
      const length = bytes.readUInt32BE(start)
      const end = start + length + 8
      expect(bytes.readUInt32BE(end)).toBe(crc32(bytes.subarray(start + 4, end)))
      if (bytes.toString('ascii', start + 4, start + 8) === 'IDAT')
        chunks.push(bytes.subarray(start + 8, end))
      start = end + 4
    }
    const pixels = [...inflateSync(Buffer.concat(chunks))]
    const first = compression ? [1, 1, 3, 5, 255, 1, 3, 5, 129] : [0, ...image.data.slice(0, 8)]
    const second = compression > 0.4 ? [4, 0, 0, 0, 0, 0, 0, 0, 0] : first
    expect(pixels).toEqual([...first, ...second])
  },
)

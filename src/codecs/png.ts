import { Zlib, type ZlibOptions } from 'fflate'
import { crc32 } from './crc32'

function chunk(name: 'IHDR' | 'IDAT' | 'IEND', payload: Uint8Array = new Uint8Array()) {
  const bytes = new Uint8Array(payload.length + 12)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, payload.length)
  bytes.set(new TextEncoder().encode(name), 4)
  bytes.set(payload, 8)
  view.setUint32(bytes.length - 4, crc32(bytes.subarray(4, -4)))
  return bytes
}

function paeth(left: number, above: number, diagonal: number) {
  const a = Math.abs(above - diagonal)
  const b = Math.abs(left - diagonal)
  const c = Math.abs(left + above - 2 * diagonal)
  return a <= b && a <= c ? left : b <= c ? above : diagonal
}

/** Lossless PNG with user-controlled DEFLATE effort. Canvas ignores quality on PNG. */
export function encodePng({ data, width, height }: ImageData, compression: number): Blob {
  let channels = 3
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 255) {
      channels = 4
      break
    }
  }
  const header = new DataView(new ArrayBuffer(13))
  header.setUint32(0, width)
  header.setUint32(4, height)
  header.setUint8(8, 8)
  header.setUint8(9, channels === 4 ? 6 : 2) // RGBA or RGB
  const parts: BlobPart[] = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', new Uint8Array(header.buffer)),
  ]
  const level = Math.round(compression * 9) as ZlibOptions['level']
  const stream = new Zlib({ level }, (bytes) => parts.push(chunk('IDAT', bytes)))
  // Emit one scanline at a time instead of allocating another image-sized buffer.
  const row = new Uint8Array(1 + width * channels)
  const stride = width * 4
  for (let y = 0; y < height; y++) {
    // Sub on the first row or at low effort, Paeth for better vertical prediction.
    const filter = !level ? 0 : !y || level < 4 ? 1 : 4
    row[0] = filter
    let at = 1
    for (let x = 0; x < width; x++) {
      const offset = y * stride + x * 4
      for (let channel = 0; channel < channels; channel++) {
        const i = offset + channel
        const left = x ? data[i - 4] : 0
        const prediction =
          filter === 4
            ? paeth(left, data[i - stride], x ? data[i - stride - 4] : 0)
            : filter === 1
              ? left
              : 0
        row[at++] = data[i] - prediction
      }
    }
    stream.push(row, y === height - 1)
  }
  parts.push(chunk('IEND'))
  return new Blob(parts, { type: 'image/png' })
}

import { crc32 } from '../codecs/crc32'
import type { Format } from '../types'
import { exifPayload, readProfile, tagTiff } from './tiff'

const exifId = new Uint8Array([69, 120, 105, 102, 0, 0])

function hasExifId(data: Uint8Array, pos: number) {
  return exifId.every((byte, i) => data[pos + i] === byte)
}

function jpegProfile(buffer: ArrayBuffer) {
  const view = new DataView(buffer)
  const data = new Uint8Array(buffer)
  let pos = 2
  while (data[pos] === 0xff) {
    while (data[pos] === 0xff) pos++
    const marker = data[pos++]
    if (marker === 0xda || marker === 0xd9) break // Start of scan or end of image
    const length = view.getUint16(pos)
    if (length < 2 || pos + length > data.length) throw new Error('Invalid JPEG segment')
    if (marker === 0xe1 && hasExifId(data, pos + 2)) {
      return data.subarray(pos + 2 + exifId.length, pos + length)
    }
    pos += length
  }
}

function chunkProfile(buffer: ArrayBuffer, webp: boolean) {
  const view = new DataView(buffer)
  const data = new Uint8Array(buffer)
  let pos = webp ? 12 : 8
  while (pos + 8 <= data.length) {
    const type = view.getUint32(pos + (webp ? 0 : 4))
    const length = view.getUint32(pos + (webp ? 4 : 0), webp)
    pos += 8
    if (pos + length > data.length) throw new Error('Invalid metadata chunk')
    if (type === (webp ? 0x45584946 : 0x65584966)) {
      // EXIF or eXIf
      const skip = webp && hasExifId(data, pos) ? exifId.length : 0
      return data.subarray(pos + skip, pos + length)
    }
    pos += length + (webp ? length % 2 : 4) // RIFF padding or PNG checksum
  }
}

async function sourceProfile(input: Blob, format: Format) {
  switch (format) {
    case 'jpg':
      return jpegProfile(await input.arrayBuffer())
    case 'webp':
    case 'png':
      return chunkProfile(await input.arrayBuffer(), format === 'webp')
    case 'tiff':
      return new Uint8Array(await input.arrayBuffer())
    case 'avif':
    case 'heic': {
      const { readMetadata } = await import('heifer-js')
      return (await readMetadata(await input.arrayBuffer())).exif
    }
  }
}

async function tagJpeg(output: Blob, exif: Uint8Array<ArrayBuffer>) {
  const size = 2 + exifId.length + exif.length
  if (size > 65535) throw new Error('EXIF is too large for JPEG')
  const app1 = new Uint8Array([0xff, 0xe1, size >>> 8, size & 255])
  const header = new DataView(await output.slice(0, 6).arrayBuffer())
  // Keep the JFIF marker first where present.
  const pos = header.getUint16(2) === 0xffe0 ? 4 + header.getUint16(4) : 2
  return new Blob([output.slice(0, pos), app1, exifId, exif, output.slice(pos)], { type: output.type })
}

function tagPng(output: Blob, exif: Uint8Array) {
  const chunk = new Uint8Array(exif.length + 12)
  const view = new DataView(chunk.buffer)
  view.setUint32(0, exif.length)
  view.setUint32(4, 0x65584966) // eXIf
  chunk.set(exif, 8)
  view.setUint32(8 + exif.length, crc32(chunk.subarray(4, -4)))
  // Insert the profile immediately after the fixed-length IHDR chunk.
  return new Blob([output.slice(0, 33), chunk, output.slice(33)], { type: output.type })
}

async function tagWebp(output: Blob, exif: Uint8Array, width: number, height: number) {
  const source = new Uint8Array(await output.slice(0, 30).arrayBuffer())
  const extended = new DataView(source.buffer).getUint32(12) === 0x56503858 // VP8X
  const header = new Uint8Array(30)
  const view = new DataView(header.buffer)
  header.set(source)
  if (!extended) {
    // Simple WebP files must be upgraded to extended WebP to carry metadata.
    view.setUint32(12, 0x56503858)
    view.setUint32(16, 10, true)
    const alpha = source[15] === 0x4c && source[24] & 0x10 // VP8L alpha bit
    view.setUint32(20, alpha ? 0x10 : 0, true)
    view.setUint32(24, width - 1, true)
    header.set([height - 1, (height - 1) >>> 8, (height - 1) >>> 16], 27)
  }
  header[20] |= 0x08 // EXIF flag
  const pixels = output.slice(extended ? 30 : 12)
  const chunk = new Uint8Array(8 + exif.length + (exif.length % 2))
  const chunkView = new DataView(chunk.buffer)
  chunkView.setUint32(0, 0x45584946)
  chunkView.setUint32(4, exif.length, true)
  chunk.set(exif, 8)
  view.setUint32(4, header.length + pixels.size + chunk.length - 8, true)
  return new Blob([header, pixels, chunk], { type: output.type })
}

/** Call only when the user opts in to keeping EXIF, including possible GPS tags. */
export async function preserveExif(
  input: Blob,
  output: Blob,
  from: Format,
  to: Format,
  width: number,
  height: number,
): Promise<{ blob: Blob; warning?: string }> {
  try {
    const data = await sourceProfile(input, from)
    const profile = data && readProfile(data, width, height)
    if (!profile) return { blob: output }
    if (to === 'tiff') return { blob: await tagTiff(output, profile) }
    const exif = exifPayload(profile)
    switch (to) {
      case 'jpg':
        return { blob: await tagJpeg(output, exif) }
      case 'png':
        return { blob: tagPng(output, exif) }
      case 'webp':
        return { blob: await tagWebp(output, exif, width, height) }
      case 'heic':
      case 'avif': {
        const { remuxMetadata } = await import('heifer-js')
        const tagged = await remuxMetadata(await output.arrayBuffer(), { exif })
        return { blob: new Blob([new Uint8Array(tagged)], { type: output.type }) }
      }
      default:
        return { blob: output, warning: `EXIF is unavailable for ${to.toUpperCase()} exports.` }
    }
  } catch {
    return { blob: output, warning: 'Converted successfully, but EXIF could not be preserved.' }
  }
}

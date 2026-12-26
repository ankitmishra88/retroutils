// EXIF embeds a TIFF header and a small set of image file directories (IFDs).
// Rebuild those directories so old thumbnails, pixel offsets, and private maker
// pointers cannot accidentally refer to data in the newly encoded image.
const EXIF = 0x8769
const GPS = 0x8825
const STRIP_OFFSET = 0x0111
const omittedExifTags = new Set([EXIF, GPS, 0x927c, 0xa005]) // Subdirectories and private MakerNotes
const typeSize = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8]
const photoTags = new Set([
  0x010d,
  0x010e,
  0x010f,
  0x0110, // document, description, make, model
  0x011a,
  0x011b,
  0x0128,
  0x0131,
  0x0132,
  0x013b,
  0x013c, // resolution, software, date, author
  0x4746,
  0x4749,
  0x8298,
  0x9c9b,
  0x9c9c,
  0x9c9d,
  0x9c9e,
  0x9c9f, // rating, copyright, XP tags
  0x0112,
  EXIF,
  GPS,
])

interface Tag {
  type: number
  bytes: Uint8Array
}

type Directory = Map<number, Tag>
type Profile = { main: Directory; exif: Directory; gps: Directory }

function scalar(value: number, type = 4): Tag {
  const bytes = new Uint8Array(typeSize[type])
  const view = new DataView(bytes.buffer)
  if (type === 3) view.setUint16(0, value)
  else view.setUint32(0, value)
  return { type, bytes }
}

function readNumber(entry?: Tag) {
  if (!entry) return 0
  const { type, bytes } = entry
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (type === 3 && bytes.length === 2) return view.getUint16(0)
  if (type === 4 && bytes.length === 4) return view.getUint32(0)
  throw new Error('Invalid TIFF offset')
}

function reader(data: Uint8Array) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const little = view.getUint16(0) === 0x4949
  if ((!little && view.getUint16(0) !== 0x4d4d) || view.getUint16(2, little) !== 42) {
    throw new Error('Invalid TIFF header')
  }
  // Bound cumulative allocations even if malformed fields overlap repeatedly.
  let remaining = Math.min(data.length, 4 * 1024 * 1024)
  return (keep: (id: number) => boolean, offset = view.getUint32(4, little)) => {
    const fields: Directory = new Map()
    if (!offset) return fields
    const count = view.getUint16(offset, little)
    if (offset < 8 || offset + 2 + count * 12 > data.length) throw new Error('Invalid TIFF directory')
    for (let i = 0; i < count; i++) {
      const pos = offset + 2 + 12 * i
      const id = view.getUint16(pos, little)
      if (!keep(id)) continue
      const type = view.getUint16(pos + 2, little)
      if (!typeSize[type]) continue
      const length = typeSize[type] * view.getUint32(pos + 4, little)
      const start = length > 4 ? view.getUint32(pos + 8, little) : pos + 8
      if (length > remaining || start + length > data.length) throw new Error('Invalid TIFF field')
      remaining -= length
      const bytes = data.slice(start, start + length)
      // Normalize to big endian. Rationals consist of two 32-bit integers.
      const unit = type === 5 || type === 10 ? 4 : typeSize[type]
      if (little && unit > 1) {
        for (let j = 0; j < length; j += unit) bytes.subarray(j, j + unit).reverse()
      }
      fields.set(id, { type, bytes })
    }
    return fields
  }
}

function serialize({ main, exif, gps }: Profile, isTiff: boolean) {
  // Lay out directory tables first, then word-aligned values too large to inline.
  const tableSize = (fields: Directory) => 6 + 12 * fields.size
  main.set(EXIF, scalar(0))
  if (!gps.size) main.delete(GPS)
  const exifOffset = 8 + tableSize(main)
  const gpsOffset = exifOffset + tableSize(exif)
  main.set(EXIF, scalar(exifOffset))
  if (gps.size) main.set(GPS, scalar(gpsOffset))

  const tables = gps.size ? [main, exif, gps] : [main, exif]
  let cursor = gpsOffset + (gps.size ? tableSize(gps) : 0)
  let length = cursor
  for (const table of tables) {
    for (const { bytes } of table.values()) {
      if (bytes.length > 4) length += bytes.length + (bytes.length % 2)
    }
  }
  if (isTiff) main.set(STRIP_OFFSET, scalar(length))

  const data = new Uint8Array(length)
  const view = new DataView(data.buffer)
  data.set([0x4d, 0x4d, 0, 42, 0, 0, 0, 8])
  let pos = 8
  for (const table of tables) {
    view.setUint16(pos, table.size)
    pos += 2
    for (const [id, { type, bytes }] of [...table].sort(([a], [b]) => a - b)) {
      view.setUint16(pos, id)
      view.setUint16(pos + 2, type)
      view.setUint32(pos + 4, bytes.length / typeSize[type])
      if (bytes.length <= 4) data.set(bytes, pos + 8)
      else {
        view.setUint32(pos + 8, cursor)
        data.set(bytes, cursor)
        cursor += bytes.length + (bytes.length % 2)
      }
      pos += 12
    }
    pos += 4 // Null next-IFD pointer. The source thumbnail is obsolete.
  }
  return data
}

export function readProfile(data: Uint8Array, width: number, height: number): Profile | undefined {
  const read = reader(data)
  const main = read((id) => photoTags.has(id))
  if (!main.size) return
  const exif = read(
    (id) => id >= 0x8000 && id <= 0xa5ff && !omittedExifTags.has(id),
    readNumber(main.get(EXIF)),
  )
  const gps = read((id) => id <= 0x1f, readNumber(main.get(GPS)))
  main.set(0x0112, scalar(1, 3)) // Decoders have already applied the orientation.
  main.set(0x0100, scalar(width))
  main.set(0x0101, scalar(height))
  exif.set(0xa002, scalar(width))
  exif.set(0xa003, scalar(height))
  return { main, exif, gps }
}

export function exifPayload(profile: Profile) {
  return serialize(profile, false)
}

export async function tagTiff(output: Blob, profile: Profile) {
  // UTIF encodes one uncompressed RGBA strip. Preserve its structural tags and
  // rebase its offset after merging the new EXIF header.
  const header = new Uint8Array(await output.slice(0, 65536).arrayBuffer())
  const fields = reader(header)(() => true)
  const start = readNumber(fields.get(STRIP_OFFSET))
  const length = readNumber(fields.get(0x0117))
  if (!start || !length || start + length !== output.size || readNumber(fields.get(0x0103)) !== 1) {
    throw new Error('Unsupported TIFF layout')
  }
  const main = new Map([...fields, ...profile.main])
  const tagged = serialize({ ...profile, main }, true)
  return new Blob([tagged, output.slice(start)], { type: output.type })
}

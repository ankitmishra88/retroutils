import UTIF, { type IFD } from 'utif2'

// The converter reads one page. Disconnect other pages, thumbnails and
// metadata directories in our private ArrayBuffer before UTIF follows them.
function firstPage(bytes: ArrayBuffer): IFD {
  const header = new DataView(bytes)
  const order = header.getUint16(0)
  const le = order === 0x4949
  if ((!le && order !== 0x4d4d) || header.getUint16(2, le) !== 42) throw new Error('Invalid TIFF header.')
  const start = header.getUint32(4, le)
  if (start < 8) throw new Error('Invalid TIFF directory.')
  const count = header.getUint16(start, le)
  const end = start + 2 + count * 12
  header.setUint32(end, 0, le)
  const typeSizes = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4]
  let available = bytes.byteLength
  for (let i = start + 2; i < end; i += 12) {
    const tag = header.getUint16(i, le)
    const type = header.getUint16(i + 2, le)
    const size = header.getUint32(i + 4, le) * (typeSizes[type] || 0)
    available -= size
    if (available < 0 || (size > 4 && header.getUint32(i + 8, le) + size > bytes.byteLength)) {
      throw new Error('Invalid TIFF directory.')
    }
    if ([330, 34665, 34853, 37500, 50740, 61440].includes(tag)) header.setUint16(i, 0, le)
  }
  return UTIF.decode(bytes)[0]
}

function tagValue(page: IFD, key: string, fallback = 0): number {
  const values = page[key]
  return typeof values === 'number' ? values : Number(values?.[0] ?? fallback)
}

// TIFF stores orientation as a directory entry, independent of strip order.
function orient(image: ImageData, orientation: number): ImageData {
  if (orientation < 2 || orientation > 8) return image
  const { width, height } = image
  const flipX = [2, 3, 7, 8].includes(orientation)
  const flipY = [3, 4, 6, 7].includes(orientation)
  const transpose = orientation >= 5
  const result = transpose ? new ImageData(height, width) : new ImageData(width, height)
  const source = new Uint32Array(image.data.buffer)
  const target = new Uint32Array(result.data.buffer)
  for (let y = 0; y < height; y++) {
    const row = flipY ? height - y - 1 : y
    for (let x = 0; x < width; x++) {
      const col = flipX ? width - x - 1 : x
      target[transpose ? col * height + row : row * width + col] = source[y * width + x]
    }
  }
  return result
}

export function decodeTiff(bytes: ArrayBuffer): ImageData {
  const page = firstPage(bytes)
  const width = tagValue(page, 't256')
  const height = tagValue(page, 't257')
  const compression = tagValue(page, 't259', 1)
  if (!width || !height || width * height * 4 > 0xffffffff) throw new Error('Invalid TIFF size.')
  if (
    ![1, 2, 3, 4, 5, 6, 7, 8, 32773, 32946, 34892].includes(compression) ||
    tagValue(page, 't284') === 2 ||
    (page.t322 && (!tagValue(page, 't322') || !tagValue(page, 't323')))
  ) {
    throw new Error('Unsupported TIFF encoding.')
  }
  const offsets = page.t322 ? page.t324 : page.t273
  const lengths = page.t322 ? page.t325 : page.t279
  if (
    !Array.isArray(offsets) ||
    !Array.isArray(lengths) ||
    !offsets.length ||
    offsets.length !== lengths.length ||
    offsets.some((offset, i) => Number(offset) + Number(lengths[i]) > bytes.byteLength)
  ) {
    throw new Error('Incomplete TIFF pixel data.')
  }
  UTIF.decodeImage(bytes, page)
  const samples = tagValue(page, 't277', 1)
  const color = tagValue(page, 't262')
  const bits = tagValue(page, 't258', 1)
  const image = new ImageData(width, height)
  const pixels = image.data
  if (color === 5 && samples >= 4 && bits === 8) {
    // UTIF's CMYK branch requires a window and cannot run inside a worker.
    for (let i = 0, j = 0; i < pixels.length; i += 4, j += samples) {
      const light = 1 - page.data[j + 3] / 255
      pixels[i] = (255 - page.data[j]) * light
      pixels[i + 1] = (255 - page.data[j + 1]) * light
      pixels[i + 2] = (255 - page.data[j + 2]) * light
      pixels[i + 3] = samples > 4 ? page.data[j + 4] : 255
    }
  } else {
    pixels.set(UTIF.toRGBA8(page))
  }
  const alpha = tagValue(page, 't338')
  if (samples === 2 && bits === 8 && color <= 1 && alpha) {
    for (let i = 3; i < pixels.length; i += 4) pixels[i] = page.data[i >> 1]
  }
  // The canvas expects straight alpha. TIFF can also store premultiplied RGB.
  if (alpha === 1) {
    for (let i = 0; i < pixels.length; i += 4) {
      const a = pixels[i + 3]
      if (a && a !== 255) {
        pixels[i] *= 255 / a
        pixels[i + 1] *= 255 / a
        pixels[i + 2] *= 255 / a
      }
    }
  }
  return orient(image, tagValue(page, 't274', 1))
}

export function encodeTiff({ data, width, height }: ImageData): Blob {
  if (Math.max(width, height) > 65535)
    throw new Error('This TIFF encoder requires dimensions under 65,536 pixels.')
  // Build just the header with UTIF, then append straight RGBA as one
  // uncompressed strip. This avoids duplicating a photo-sized pixel array.
  const directory = {
    t256: [width],
    t257: [height],
    t258: [8, 8, 8, 8],
    t259: [1],
    t262: [2],
    t273: [0],
    t277: [4],
    t278: [height],
    t279: [data.length],
    t284: [1],
    t338: [2],
  }
  // UTIF's IFD declaration also requires fields populated only during decode.
  const page = directory as unknown as IFD
  directory.t273[0] = UTIF.encode([page]).byteLength
  return new Blob([UTIF.encode([page]), data], { type: 'image/tiff' })
}

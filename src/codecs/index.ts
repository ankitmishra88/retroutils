import type { Format, Options } from '../types'

async function decodeHeic(bytes: ArrayBuffer): Promise<ImageData> {
  try {
    // Includes color conversion and support for iOS 18 auxiliary images.
    const { decode } = await import('heifer-js')
    const { data, width, height } = await decode(bytes)
    return new ImageData(data, width, height)
  } catch {
    // Some iPhone HEVC tile bitstreams are accepted by libde265 but
    // rejected by the Rust decoder. Only load the second codec on demand.
    const { ensureInitialized, jsDecodeImage } = await import('elheif')
    await ensureInitialized()
    const { data, err } = jsDecodeImage(new Uint8Array(bytes))
    if (err || !data.length) throw new Error('HEIC decoding failed.')
    const { data: pixels, width, height } = data[0]
    // elheif can return a second plane after the packed RGBA frame.
    return new ImageData(new Uint8ClampedArray(pixels.subarray(0, width * height * 4)), width, height)
  }
}

export async function decodeImage(file: Blob, format: Format): Promise<ImageBitmap | ImageData> {
  try {
    if (format === 'tiff') {
      const { decodeTiff } = await import('./tiff')
      return decodeTiff(await file.arrayBuffer())
    }

    if (format === 'ico') {
      const { decodeIcon } = await import('./containers')
      return await decodeIcon(file)
    }

    // Native decoders apply EXIF orientation, including the mirrored variants.
    // Safari can also use its native HEIC decoder.
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' })
    } catch (error) {
      if (format === 'heic') return await decodeHeic(await file.arrayBuffer())
      if (format === 'webp') {
        const { default: decode } = await import('@jsquash/webp/decode.js')
        return await decode(await file.arrayBuffer())
      }
      throw error
    }
  } catch (cause) {
    const name = format === 'heic' ? 'HEIC/HEIF' : format.toUpperCase()
    throw new Error(
      `Couldn’t open this ${name} image. It may be damaged or use an unsupported encoding.`,
      { cause },
    )
  }
}

function readPixels(canvas: OffscreenCanvas) {
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Image is too large for this browser. Try reducing its dimensions.')
  return context.getImageData(0, 0, canvas.width, canvas.height)
}

let nativeWebp: boolean | undefined

async function encodeWebp(canvas: OffscreenCanvas, quality: number) {
  const type = 'image/webp'
  // Safari may silently substitute PNG. Probe once on a single pixel to
  // avoid creating a full-resolution PNG for each photo in a batch.
  if (nativeWebp === undefined) {
    const probe = new OffscreenCanvas(1, 1)
    probe.getContext('2d')
    nativeWebp = await probe.convertToBlob({ type }).then(
      (blob) => blob.type === type,
      () => false,
    )
  }
  if (nativeWebp) {
    const blob = await canvas.convertToBlob({ type, quality }).catch(() => null)
    if (blob?.type === type && blob.size) return blob
  }
  const { default: encode } = await import('@jsquash/webp/encode.js')
  const bytes = await encode(readPixels(canvas), {
    quality: Math.round(100 * quality),
    lossless: quality === 1 ? 1 : 0,
  })
  return new Blob([bytes], { type })
}

export async function encodeImage(
  canvas: OffscreenCanvas,
  format: Format,
  quality: number,
  pngCompression: Options['pngCompression'],
): Promise<Blob> {
  const { width, height } = canvas
  const percent = Math.round(100 * quality)
  switch (format) {
    case 'png': {
      if (pngCompression === 'fast') return canvas.convertToBlob({ type: 'image/png' })
      const { encodePng } = await import('./png')
      return encodePng(readPixels(canvas), pngCompression === 'balanced' ? 0.45 : 0.9)
    }
    case 'jpg': {
      const type = 'image/jpeg'
      const blob = await canvas.convertToBlob({ type, quality })
      if (blob.type === type && blob.size) return blob
      throw new Error(`This browser could not save a ${format.toUpperCase()} image.`)
    }
    case 'webp':
      return encodeWebp(canvas, quality)
    case 'heic': {
      const { ensureInitialized, jsEncodeImage } = await import('elheif')
      await ensureInitialized()
      const pixels = readPixels(canvas)
      const { data, err } = jsEncodeImage(new Uint8Array(pixels.data.buffer), width, height)
      if (err || !data.length) throw new Error('HEIC encoding failed. Try reducing the image dimensions.')
      return new Blob([data.slice()], { type: 'image/heic' })
    }
    case 'avif': {
      const { encode } = await import('heifer-js/avif')
      const data = await encode(readPixels(canvas), { quality: percent, lossless: percent === 100 })
      return new Blob([data], { type: 'image/avif' })
    }
    case 'tiff': {
      const { encodeTiff } = await import('./tiff')
      return encodeTiff(readPixels(canvas))
    }
    case 'gif': {
      const { encodeGif } = await import('./gif')
      return encodeGif(readPixels(canvas), quality)
    }
    case 'bmp': {
      const { encodeBitmap } = await import('./containers')
      return encodeBitmap(readPixels(canvas))
    }
    case 'ico':
    case 'svg': {
      const { encodeIcon, encodeSvg } = await import('./containers')
      return format === 'ico' ? encodeIcon(canvas) : encodeSvg(canvas)
    }
  }
}

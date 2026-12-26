import type { Format, Options, Reply, Size, Task } from './types'
import { detect, targetSize } from './formats'
import { decodeImage, encodeImage } from './codecs'

function send(reply: Reply) {
  self.postMessage(reply)
}
function progress(percent: number, stage?: string) {
  send({ kind: 'progress', percent, stage })
}

async function load(file: Blob, format: Format, options?: Options) {
  if (format === 'svg') {
    const { readSvg } = await import('./svg')
    return readSvg(file, options)
  }
  const image = await decodeImage(file, format)
  return { source: { width: image.width, height: image.height }, image }
}

function paint(image: ImageBitmap | ImageData, size: Size, white = false) {
  const { width, height } = size
  const canvas = new OffscreenCanvas(width, height)
  const context = canvas.getContext('2d')
  if (!context || context.isContextLost?.())
    throw new Error('Canvas unavailable. Try smaller dimensions.')
  if (white) {
    context.fillStyle = '#fff'
    context.fillRect(0, 0, width, height)
  }
  context.imageSmoothingQuality = 'high'
  if (image instanceof ImageData) {
    if (image.width === width && image.height === height && !white) context.putImageData(image, 0, 0)
    else {
      const buffer = new OffscreenCanvas(image.width, image.height)
      const ctx = buffer.getContext('2d')
      if (!ctx) throw new Error('Not enough memory for this image.')
      ctx.putImageData(image, 0, 0)
      context.drawImage(buffer, 0, 0, width, height)
      buffer.width = 0
    }
  } else {
    context.drawImage(image, 0, 0, width, height)
    image.close()
  }
  if (context.isContextLost?.())
    throw new Error('Image exceeds this browser’s canvas limits. Try a smaller size.')
  return canvas
}

async function thumbnail(image: ImageBitmap | ImageData) {
  const scale = Math.min(1, 960 / Math.max(image.width, image.height))
  const canvas = paint(image, {
    width: Math.max(1, Math.round(image.width * scale)),
    height: Math.max(1, Math.round(image.height * scale)),
  })
  try {
    return await canvas.convertToBlob({ type: 'image/png' })
  } finally {
    canvas.width = 0
  }
}

async function run(task: Task) {
  if (task.kind === 'zip') {
    const { Zip, ZipPassThrough } = await import('fflate')
    // Avoid copying all photos into one giant JS array. Write each entry in
    // chunks, then let Blob compose them for download.
    const parts: Blob[] = []
    let bytes = 0
    const archive = new Zip((error, chunk) => {
      if (error) throw error
      bytes += chunk.length
      if (bytes > 0xffffffff) throw new Error('Archive exceeds the classic ZIP size limit.')
      parts.push(new Blob([chunk]))
    })
    if (task.files.length > 65535) throw new Error('Too many entries for a classic ZIP.')
    for (const { name, blob } of task.files) {
      const entry = new ZipPassThrough(name)
      archive.add(entry)
      const stride = 1024 * 1024
      for (let i = 0; i < blob.size; i += stride) {
        entry.push(new Uint8Array(await blob.slice(i, i + stride).arrayBuffer()), i + stride >= blob.size)
      }
    }
    archive.end()
    send({ kind: 'zip', blob: new Blob(parts, { type: 'application/zip' }) })
    return
  }
  if (typeof OffscreenCanvas === 'undefined' || !self.createImageBitmap)
    throw new Error('This browser lacks image worker support. Please update your browser.')
  if (task.kind === 'inspect') {
    const format = await detect(task.file)
    const { image, source } = await load(task.file, format)
    const preview = await thumbnail(image)
    send({ kind: 'inspected', input: { ...source, format, preview } })
    return
  }
  const { from, file, options } = task
  const { format, quality, strip } = options
  progress(8)
  const { image, source } = await load(file, from, options)
  const size = targetSize(source, options)
  let mask = task.mask
  let canvas = paint(
    image,
    options.removeBackground && !mask && from !== 'svg' ? source : size,
    format === 'jpg' && !options.removeBackground,
  )
  try {
    if (options.removeBackground) {
      progress(12, 'Preparing cutout…')
      const { segment, composite } = await import('./background')
      mask ??= await segment(canvas, options.fastMask, progress)
      if (canvas.width !== size.width || canvas.height !== size.height) {
        const original = canvas
        canvas = paint(original.transferToImageBitmap(), size)
        original.width = 0
      }
      progress(72, 'Applying background…')
      await composite(canvas, mask, options.fill)
    }
    progress(options.removeBackground ? 77 : 45)
    const encoded = await encodeImage(canvas, format, quality / 100, options.pngCompression)
    if (!encoded.size) throw new Error('The encoder returned an empty image.')
    progress(80)
    const result = strip
      ? { blob: encoded }
      : await (
          await import('./metadata')
        ).preserveExif(file, encoded, from, format, size.width, size.height)
    progress(90)
    // Preview actual encoded pixels, including changes from lossy compression.
    const lossless = ['svg', 'png', 'tiff', 'bmp', 'ico'].includes(format)
    const preview = await thumbnail(
      lossless ? canvas.transferToImageBitmap() : await decodeImage(result.blob, format),
    )
    send({ kind: 'converted', mask, output: { ...size, format, preview, ...result } })
  } finally {
    canvas.width = 0
  }
}
self.onmessage = ({ data }: MessageEvent<Task>) => {
  run(data).catch((error) => {
    const message =
      error instanceof Error && error.constructor === Error && !/import|fetch/i.test(error.message)
        ? error.message
        : 'Processing failed. Try a smaller image or a different format, or reload to refresh the codecs.'
    send({ kind: 'error', message })
  })
}

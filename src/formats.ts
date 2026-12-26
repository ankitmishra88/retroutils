import type { Format, Options, Size } from './types'

export const formats: Record<Format, string> = {
  jpg: 'JPG',
  png: 'PNG',
  webp: 'WebP',
  heic: 'HEIC',
  avif: 'AVIF',
  gif: 'GIF',
  bmp: 'BMP',
  tiff: 'TIFF',
  ico: 'ICO',
  svg: 'SVG',
}
export const formatList = Object.keys(formats) as Format[]
export const accept =
  '.heic,.heif,.jpg,.jpeg,.png,.webp,.avif,.bmp,.gif,.tif,.tiff,.ico,.svg,image/heic,image/heif,image/jpeg,image/png,image/webp,image/avif,image/bmp,image/gif,image/tiff,image/x-icon,image/svg+xml'
export const defaultOptions: Options = {
  format: 'jpg',
  quality: 90,
  pngCompression: 'fast',
  resize: false,
  width: 0,
  height: 0,
  locked: true,
  axis: 'width',
  strip: true,
  removeBackground: false,
  fill: null,
  fastMask: false,
}

export const cutoutOptions: Options = { ...defaultOptions, removeBackground: true, format: 'png' }

export async function detect(file: Blob): Promise<Format> {
  if (!file.size) throw new Error('This file is empty. Choose a different image.')
  const head = new TextDecoder('latin1').decode(await file.slice(0, 8192).arrayBuffer())
  if (head.startsWith('\xff\xd8\xff')) return 'jpg'
  if (head.slice(1, 8) === 'PNG\r\n\x1a\n') return 'png'
  if (head.startsWith('GIF87a') || head.startsWith('GIF89a')) return 'gif'
  if (head.startsWith('BM')) return 'bmp'
  if (head.startsWith('II*\0') || head.startsWith('MM\0*')) return 'tiff'
  if (head.startsWith('\0\0\x01\0')) return 'ico'
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return 'webp'
  if (head.slice(4, 8) === 'ftyp') {
    const brands = head.slice(8, 64)
    if (/avif|avis/.test(brands)) return 'avif'
    if (/heic|heif|heix|hevc|hevx|mif1|msf1|heim|heis/.test(brands)) return 'heic'
  }
  if (/<svg[\s>]/i.test(head) || file.type === 'image/svg+xml') return 'svg'
  throw new Error('Unsupported or damaged file. Choose an image in a supported format.')
}

export function targetSize(source: Size, options: Options): Size {
  let { width, height } = source
  if (options.resize) {
    width = options.width
    height = options.height
    if (options.locked) {
      if (options.axis === 'width') height = (width * source.height) / source.width
      else width = (height * source.width) / source.height
    }
  }
  const scale = options.format === 'ico' ? Math.min(1, 256 / Math.max(width, height)) : 1
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

export function outputNames(files: File[], format: Format, cutout = false) {
  const used = new Set<string>()
  return files.map((file) => {
    const base =
      file.name
        .replace(/\.[^.]*$/, '')
        .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
        .trim() || 'image'
    let stem = base
    for (let i = 2; used.has(stem.toLowerCase()); i++) stem = base + ' (' + i + ')'
    used.add(stem.toLowerCase())
    return stem + (cutout ? '-cutout.' : '.') + format
  })
}

export function bytes(n: number) {
  if (n < 1024) return n + ' B'
  const scale = Math.min(Math.floor(Math.log(n) / Math.log(1024)), 3)
  return +(n / 1024 ** scale).toFixed(2) + ' ' + ['B', 'KB', 'MB', 'GB'][scale]
}

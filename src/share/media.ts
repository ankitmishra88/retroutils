// Do not expose downloaded files as active document types or trust remote MIME strings.
const types = new Map(
  Object.entries({
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    jpe: 'image/jpeg',
    heic: 'image/heic',
    heif: 'image/heif',
    avif: 'image/avif',
    webp: 'image/webp',
    bmp: 'image/bmp',
    gif: 'image/gif',
    tif: 'image/tiff',
    tiff: 'image/tiff',
    ico: 'image/x-icon',
    mp4: 'video/mp4',
    m4v: 'video/mp4',
    mov: 'video/quicktime',
    webm: 'video/webm',
    avi: 'video/x-msvideo',
    mkv: 'video/x-matroska',
    ogv: 'video/ogg',
    '3gp': 'video/3gpp',
    mpeg: 'video/mpeg',
    mpg: 'video/mpeg',
    mts: 'video/mp2t',
    m2ts: 'video/mp2t',
  }),
)
export const acceptMedia = Array.from(types.keys(), (ext) => '.' + ext).join(',')
export function mediaType(name: string) {
  if (
    typeof name !== 'string' ||
    name.length > 512 ||
    /[\\/:*?"<>|\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(name)
  )
    return
  const dot = name.lastIndexOf('.')
  if (dot > 0) return types.get(name.slice(dot + 1).toLowerCase())
}
export const validSize = (size: number) => Number.isSafeInteger(size) && size > 0
export const isMedia = (file: Pick<File, 'name' | 'size'>) =>
  Boolean(mediaType(file.name)) && validSize(file.size)
export const totalSize = (files: File[]) => files.reduce((sum, file) => sum + file.size, 0)

// Keep each encrypted packet at or below 16 KiB. Acknowledge a block at a
// time to bound the sender's read-ahead and the receiver's work queue.
export const packetSize = 16384 - 16
export const blockSize = packetSize * 64
export class Inbox {
  readonly files: File[] = []
  loaded = 0
  private current?: { name: string; size: number; type: string; loaded: number }
  private packets: ArrayBuffer[] = []
  private blocks: Blob[] = []

  constructor(
    readonly count: number,
    readonly total: number,
  ) {
    if (!validSize(count) || !validSize(total) || count > total) throw Error()
  }

  get needsHeader() {
    return !this.current
  }
  get done() {
    return this.loaded === this.total && this.files.length === this.count
  }

  start(name: string, size: number) {
    const type = mediaType(name)
    const left = this.count - this.files.length - 1
    const remaining = this.total - this.loaded - size
    if (this.current || !type || !validSize(size) || left < 0 || remaining < left || (!left && remaining))
      throw Error()
    this.current = { name, size, type, loaded: 0 }
  }

  append(data: ArrayBuffer) {
    const file = this.current
    if (!file || data.byteLength !== Math.min(packetSize, file.size - file.loaded)) throw Error()
    file.loaded += data.byteLength
    this.loaded += data.byteLength
    this.packets.push(data)
    if (file.loaded !== file.size && file.loaded % blockSize !== 0) return false
    this.blocks.push(new Blob(this.packets))
    this.packets = []
    if (file.loaded === file.size) {
      this.files.push(new File(this.blocks, file.name, { type: file.type }))
      this.blocks = []
      this.current = undefined
    }
    return true
  }
}

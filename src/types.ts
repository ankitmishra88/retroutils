export type Format = 'heic' | 'jpg' | 'png' | 'webp' | 'avif' | 'bmp' | 'gif' | 'tiff' | 'ico' | 'svg'

export interface Size {
  width: number
  height: number
}
export interface Options extends Size {
  format: Format
  quality: number
  pngCompression: 'fast' | 'balanced' | 'high'
  resize: boolean
  locked: boolean
  axis: keyof Size
  strip: boolean
  removeBackground: boolean
  fill: string | null
  fastMask: boolean
}
export interface Preview extends Size {
  format: Format
  preview: Blob
}
export interface Output extends Preview {
  blob: Blob
  warning?: string
}
export type Task =
  | { kind: 'inspect'; file: File }
  | { kind: 'convert'; file: File; from: Format; options: Options; mask?: Blob }
  | { kind: 'zip'; files: { name: string; blob: Blob }[] }
export type Reply =
  | { kind: 'progress'; percent: number; stage?: string }
  | { kind: 'inspected'; input: Preview }
  | { kind: 'converted'; output: Output; mask?: Blob }
  | { kind: 'zip'; blob: Blob }
  | { kind: 'error'; message: string }

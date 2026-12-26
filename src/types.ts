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
  | { kind: 'convert'; file: File; from: Format; options: Options }
  | { kind: 'zip'; files: { name: string; blob: Blob }[] }
export type Reply =
  | { kind: 'progress'; percent: number }
  | { kind: 'inspected'; input: Preview }
  | { kind: 'converted'; output: Output }
  | { kind: 'zip'; blob: Blob }
  | { kind: 'error'; message: string }

declare module '@ffmpeg/core' {
  interface Core {
    FS: {
      filesystems: { WORKERFS: unknown }
      mkdir(path: string): void
      writeFile(path: string, data: Uint8Array): void
      mount(fs: unknown, options: { blobs: { name: string; data: Blob }[] }, path: string): void
      readFile(path: string): Uint8Array<ArrayBuffer>
      readFile(path: string, options: { encoding: 'utf8' }): string
    }
    exec(...args: string[]): number | Promise<number>
    ffprobe(...args: string[]): number | Promise<number>
    setProgress(listener: (status: { progress: number; time: number }) => void): void
    reset(): void
  }
  export default function createCore(options?: { mainScriptUrlOrBlob: string }): Promise<Core>
}

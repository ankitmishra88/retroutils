import createCore from '@ffmpeg/core'
import wasm from '@ffmpeg/core/wasm?url'
import { encodeArgs, inputArgs, isAudio, sourcePath, type Job, type Update } from './export'

const send = (update: Update) =>
  self.postMessage(update, { transfer: update.type === 'done' ? [update.data] : [] })
const fail = (message: string) => send({ type: 'error', message })

interface Stream {
  codec_type: string
  disposition?: { attached_pic?: number }
}

// Each job has an independent filesystem and heap. The UI terminates the
// worker on cancel or completion, including while Wasm is running.
self.onmessage = async ({ data: job }: MessageEvent<Job>) => {
  let stage: 'load' | 'read' | 'encode' = 'load'
  try {
    // Pass the hashed asset path using ffmpeg.wasm's worker configuration.
    // The default filename only works when the two files sit side by side.
    const wasmURL = new URL(wasm, location.href).href
    const core = await createCore({
      mainScriptUrlOrBlob: import.meta.url + '#' + btoa(JSON.stringify({ wasmURL })),
    })
    stage = 'read'
    const fs = core.FS
    fs.mkdir('/input')
    fs.mount(fs.filesystems.WORKERFS, { blobs: [{ name: 'source', data: job.file }] }, '/input')
    const code = await core.ffprobe(
      '-v',
      'error',
      ...inputArgs,
      '-show_entries',
      'stream=codec_type:stream_disposition=attached_pic:format=duration',
      '-of',
      'json',
      '-o',
      'info.json',
      sourcePath,
    )
    if (code !== 0) throw Error()
    const info = JSON.parse(fs.readFile('info.json', { encoding: 'utf8' }))
    const streams: Stream[] = info.streams || []
    const hasAudio = streams.some((s) => s.codec_type === 'audio')
    const hasVideo = streams.some((s) => s.codec_type === 'video' && !s.disposition?.attached_pic)
    if (isAudio(job.format) && !hasAudio)
      return fail('This file has no audio track. Choose Video to export the picture.')
    if (!isAudio(job.format) && !hasVideo)
      return fail('This file has no video track. Choose Audio to save the sound.')
    const seconds = Number(info.format?.duration) || 0
    send({ type: 'info', seconds, hasAudio })
    core.reset()
    stage = 'encode'
    let last = 0
    core.setProgress(({ progress }) => {
      const percent = Math.min(99, Math.floor(progress * 100))
      if (percent > last) {
        last = percent
        send({ type: 'progress', percent })
      }
    })
    const result = await core.exec(...encodeArgs(job))
    if (result !== 0) throw Error()
    const data = fs.readFile('output.' + job.format)
    if (!data.length) throw Error()
    send({ type: 'done', data: data.buffer })
  } catch {
    fail(
      {
        load: 'Could not load the converter. Check your connection and try again.',
        read: 'Could not read this file. Choose a complete, playable video or audio file.',
        encode:
          'Conversion failed. Try a smaller file or a lower resolution. Large exports need more browser memory.',
      }[stage],
    )
  }
}

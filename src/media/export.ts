export const audioFormats = ['mp3', 'm4a', 'wav', 'flac'] as const
export const videoFormats = ['mp4', 'webm', 'mov', 'mkv'] as const
export type AudioFormat = (typeof audioFormats)[number]
export type VideoFormat = (typeof videoFormats)[number]
export type MediaFormat = AudioFormat | VideoFormat
export const mime: Record<MediaFormat, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  flac: 'audio/flac',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
}
export interface Settings {
  format: MediaFormat
  bitrate: number
  height: number
  quality: 'small' | 'balanced' | 'high'
}
export type Job = Settings & { file: File }
export type Update =
  | { type: 'info'; seconds: number; hasAudio: boolean }
  | { type: 'progress'; percent: number }
  | { type: 'done'; data: ArrayBuffer }
  | { type: 'error'; message: string }

export function isAudio(format: MediaFormat): format is AudioFormat {
  return mime[format].startsWith('audio/')
}

export const studio = 'https://studio.youtube.com/'

// Only carry the video ID over to Studio. Discard tracking, timestamps, and
// playlist parameters. Pasted links are never used as fetch or encoder inputs.
export function studioURL(text: string) {
  const clean = text.trim()
  if (!clean) return studio
  let url: URL
  try {
    url = new URL(clean.includes('://') ? clean : 'https://' + clean)
  } catch {
    return
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port) return
  const { hostname, pathname, searchParams } = url
  let id: string | null | undefined
  if (/^(www\.)?youtu\.be$/.test(hostname)) id = pathname.match(/^\/([^/]+)\/?$/)?.[1]
  else if (/^((www|m|music)\.)?youtube\.com$/.test(hostname)) {
    id = /^\/watch\/?$/.test(pathname)
      ? searchParams.get('v')
      : pathname.match(/^\/(?:shorts|live|embed)\/([^/]+)\/?$/)?.[1]
  } else if (hostname === 'studio.youtube.com') {
    id = pathname.match(/^\/video\/([^/]+)\/edit\/?$/)?.[1]
  }
  if (id && /^[\w-]{11}$/.test(id)) return studio + 'video/' + id + '/edit'
}

export const inputExtensions = [
  'mp4',
  'm4v',
  'mov',
  'webm',
  'mkv',
  'avi',
  'mp3',
  'm4a',
  'wav',
  'aac',
  'ogg',
  'opus',
  'flac',
]
export function outputName(name: string, format: MediaFormat) {
  return (name.replace(/\.[^.]*$/, '').trim() || 'media') + '.' + format
}

// No network or playlist protocols. The worker mounts a single user-selected
// file at a fixed path, so a filename can never supply command-line options.
export const inputArgs = [
  '-protocol_whitelist',
  'file',
  '-format_whitelist',
  'mov,matroska,avi,mp3,wav,aac,ogg,flac',
]
export const sourcePath = '/input/source'
export function encodeArgs({ format, bitrate, height, quality }: Settings) {
  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-xerror',
    ...inputArgs,
    '-i',
    sourcePath,
    '-map_metadata',
    '-1',
    '-map_chapters',
    '-1',
  ]
  if (isAudio(format)) {
    const codec = { mp3: 'libmp3lame', m4a: 'aac', wav: 'pcm_s16le', flac: 'flac' }[format]
    args.push('-map', '0:a:0', '-vn', '-c:a', codec)
    if (format === 'm4a' || format === 'mp3') args.push('-ac', '2', '-b:a', bitrate + 'k')
  } else {
    const webm = format === 'webm'
    const crf = { small: 29, balanced: 23, high: 18 }[quality]
    // Limit the shorter side for portrait videos too. Avoid upscaling and
    // use even dimensions for the 4:2:0 encoders.
    const short = height ? `min(min(iw,ih),${height})` : 'min(iw,ih)'
    const even = `max(2,trunc(${short}/2)*2)`
    const scale = `scale='if(gt(iw,ih),-2,${even})':'if(gt(iw,ih),${even},-2)'`
    args.push('-map', '0:V:0', '-map', '0:a:0?', '-vf', scale, '-pix_fmt', 'yuv420p')
    if (webm)
      args.push(
        '-c:v',
        'libvpx-vp9',
        '-deadline',
        'realtime',
        '-cpu-used',
        '6',
        '-b:v',
        '0',
        '-crf',
        String(crf + 9),
        '-c:a',
        'libopus',
      )
    else args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf), '-c:a', 'aac')
    args.push('-ac', '2', '-b:a', '160k')
  }
  return [...args, 'output.' + format]
}

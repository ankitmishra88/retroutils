import { useEffect, useRef, useState } from 'react'
import {
  AudioLines,
  Check,
  CheckCircle2,
  Download,
  ExternalLink,
  Film,
  Link2,
  Music2,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react'
import { bytes } from './formats'
import {
  audioFormats,
  videoFormats,
  studioURL,
  mime,
  isAudio,
  outputName,
  inputExtensions,
  type AudioFormat,
  type VideoFormat,
  type Settings,
  type Update,
} from './media/export'
import './media.css'

function Studio() {
  const [link, setLink] = useState('')
  const url = studioURL(link)
  return (
    <section className="studio panel" aria-label="YouTube Studio">
      <div className="media-heading">
        <h2>
          <span className="studio-logo" aria-hidden="true" />
          Your YouTube uploads
        </h2>
        <a
          className="media-help"
          href="https://support.google.com/youtube/answer/56100"
          target="_blank"
          rel="noreferrer"
        >
          Download guide <ExternalLink size={13} />
        </a>
      </div>
      <p>
        Open your upload in YouTube Studio, choose <strong>⋮ → Download</strong>, then add the file below.
      </p>
      <div className="studio-row">
        <div className="studio-field">
          <Link2 size={17} />
          <input
            aria-label="Your YouTube video link"
            type="url"
            autoComplete="off"
            spellCheck={false}
            placeholder="Paste your YouTube link (optional)"
            value={link}
            onChange={(e) => setLink(e.target.value)}
            aria-invalid={!url}
            aria-describedby={!url ? 'studio-warning' : undefined}
          />
          {link && (
            <button className="icon-button" aria-label="Clear link" onClick={() => setLink('')}>
              <X size={16} />
            </button>
          )}
        </div>
        <a className="studio-open" href={url} aria-disabled={!url} target="_blank" rel="noreferrer">
          Open Studio <ExternalLink size={16} />
        </a>
      </div>
      {!url && (
        <p id="studio-warning" role="alert">
          Enter a YouTube video or Shorts link, or clear the field to open Studio.
        </p>
      )}
    </section>
  )
}

function Preview({ file }: { file: File }) {
  const [url, setUrl] = useState('')
  const [unavailable, setUnavailable] = useState(false)
  const audio = file.type.startsWith('audio/') || /\.(mp3|m4a|wav|ogg|aac|flac|opus)$/i.test(file.name)
  useEffect(() => {
    const object = URL.createObjectURL(file)
    setUrl(object)
    setUnavailable(false)
    return () => URL.revokeObjectURL(object)
  }, [file])
  const Player = audio ? 'audio' : 'video'
  return (
    <div className="media-player">
      {audio && <Music2 size={38} />}
      {url && !unavailable && (
        <Player
          key={url}
          src={url}
          controls
          preload="metadata"
          playsInline
          onError={() => setUnavailable(true)}
        />
      )}
      {unavailable && <p>Preview unavailable in this browser. You can still try converting the file.</p>}
    </div>
  )
}

function duration(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0')
}

export default function MediaExport({ setBusy }: { setBusy: (busy: boolean) => void }) {
  const [file, setFile] = useState<File>()
  const [drag, setDrag] = useState(false)
  const [audio, setAudio] = useState(true)
  const [sound, setSound] = useState<AudioFormat>('mp3')
  const [video, setVideo] = useState<VideoFormat>('mp4')
  const [bitrate, setBitrate] = useState(192)
  const [height, setHeight] = useState(0)
  const [quality, setQuality] = useState<Settings['quality']>('balanced')
  const [progress, setProgress] = useState<number>()
  const [result, setResult] = useState<{ url: string; size: number }>()
  const [error, setError] = useState('')
  const [info, setInfo] = useState<Extract<Update, { type: 'info' }>>()
  const picker = useRef<HTMLInputElement>(null)
  const worker = useRef<Worker | null>(null)
  const format = audio ? sound : video
  const busy = progress !== undefined

  useEffect(
    () => () => {
      worker.current?.terminate()
      setBusy(false)
    },
    [setBusy],
  )
  useEffect(
    () => () => {
      if (result) URL.revokeObjectURL(result.url)
    },
    [result],
  )

  function clearResult() {
    setError('')
    setResult(undefined)
  }
  function select(files?: FileList | null) {
    if (worker.current) return
    clearResult()
    setInfo(undefined)
    setFile(undefined)
    if (!files?.length) return
    const value = files[0]
    if (files.length > 1) return setError('Choose one file at a time.')
    if (!inputExtensions.includes(value.name.split('.').pop()!.toLowerCase()) || !value.size) {
      return setError('Choose a nonempty video or audio file such as an MP4, WebM or MP3.')
    }
    if (value.type.startsWith('audio/')) setAudio(true)
    setFile(value)
  }
  function stop(message = '') {
    worker.current?.terminate()
    worker.current = null
    setProgress(undefined)
    setBusy(false)
    setError(message)
  }
  function convert() {
    if (!file || worker.current) return
    clearResult()
    setProgress(-1)
    setBusy(true)
    const failed = () => stop('The converter stopped. Try again with a smaller file or reload the page.')
    try {
      const task = new Worker(new URL('./media/encode.worker.ts', import.meta.url), { type: 'module' })
      worker.current = task
      task.onerror = task.onmessageerror = () => {
        if (worker.current === task) failed()
      }
      task.onmessage = ({ data }: MessageEvent<Update>) => {
        if (worker.current !== task) return
        switch (data.type) {
          case 'error':
            stop(data.message)
            break
          case 'info':
            setInfo(data)
            setProgress(0)
            break
          case 'progress':
            setProgress(data.percent)
            break
          case 'done': {
            const blob = new Blob([data.data], { type: mime[format] })
            setResult({ url: URL.createObjectURL(blob), size: blob.size })
            stop()
          }
        }
      }
      task.postMessage({ file, format, bitrate, quality, height })
    } catch {
      failed()
    }
  }

  return (
    <main className="media-export">
      <div className="intro text-center">
        <h1>
          Video &amp; <span>Audio</span>
        </h1>
        <p>Convert your YouTube uploads and local files right in your browser.</p>
      </div>
      {!file && <Studio />}
      <div className="media-grid">
        <section
          className="media-source panel"
          aria-label="Source file"
          onDragOver={(e) => {
            e.preventDefault()
            if (!busy) setDrag(true)
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrag(false)
          }}
          onDrop={(e) => {
            e.preventDefault()
            setDrag(false)
            select(e.dataTransfer.files)
          }}
        >
          <input
            type="file"
            hidden
            ref={picker}
            aria-label="Choose media file"
            disabled={busy}
            accept={inputExtensions.map((x) => '.' + x).join(',')}
            onChange={(e) => {
              if (e.target.files?.length) select(e.target.files)
              e.target.value = ''
            }}
          />
          {file ? (
            <>
              <div className="media-heading">
                <h2>
                  <Film size={19} />
                  Source file
                </h2>
                <button
                  className="icon-button"
                  aria-label="Remove file"
                  disabled={busy}
                  onClick={() => select()}
                >
                  <X size={19} />
                </button>
              </div>
              <Preview file={file} />
              <div className="source-info">
                <strong dir="auto">{file.name}</strong>
                <p>
                  {bytes(file.size)}
                  {info && info.seconds > 0 ? ' · ' + duration(info.seconds) : ''}
                  {info && !info.hasAudio ? ' · Silent video' : ''}
                </p>
              </div>
            </>
          ) : (
            <button
              className={'media-drop' + (drag ? ' over' : '')}
              onClick={() => picker.current?.click()}
            >
              <img src={import.meta.env.BASE_URL + 'media.svg'} width="176" height="106" alt="" />
              <strong>Drop a video or audio file</strong>
              <span>MP4, MOV, WebM, MP3 and more</span>
              <span className="primary">
                <Upload size={17} />
                Choose file
              </span>
            </button>
          )}
        </section>
        <section className="media-settings panel" aria-label="Output settings">
          <h2>Save as</h2>
          <fieldset disabled={busy}>
            <legend className="sr-only">Output type</legend>
            <div className="media-modes compare-toggle">
              <button
                aria-pressed={audio}
                onClick={() => {
                  if (!audio) clearResult()
                  setAudio(true)
                }}
              >
                <AudioLines size={18} />
                Audio
              </button>
              <button
                aria-pressed={!audio}
                onClick={() => {
                  if (audio) clearResult()
                  setAudio(false)
                }}
              >
                <Film size={17} />
                Video
              </button>
            </div>
            <div className="format-options" role="group" aria-label="Output format">
              {(audio ? audioFormats : videoFormats).map((f) => (
                <button
                  key={f}
                  aria-pressed={format === f}
                  onClick={() => {
                    if (format !== f) clearResult()
                    if (isAudio(f)) setSound(f)
                    else setVideo(f)
                  }}
                >
                  {f.toUpperCase()}
                  {format === f && <Check size={14} />}
                </button>
              ))}
            </div>
            {audio ? (
              sound === 'mp3' || sound === 'm4a' ? (
                <label>
                  Audio bitrate
                  <select
                    value={bitrate}
                    onChange={(e) => {
                      clearResult()
                      setBitrate(Number(e.target.value))
                    }}
                  >
                    {[128, 192, 256, 320].map((b) => (
                      <option key={b} value={b}>
                        {b} kbps
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <p>
                  {sound === 'wav'
                    ? 'Uncompressed 16-bit audio. Best for editing.'
                    : 'Lossless compression keeps the decoded audio intact.'}
                </p>
              )
            ) : (
              <>
                <label>
                  Resolution
                  <select
                    value={height}
                    onChange={(e) => {
                      clearResult()
                      setHeight(Number(e.target.value))
                    }}
                  >
                    <option value={0}>Original</option>
                    {[1080, 720, 480, 360].map((h) => (
                      <option key={h} value={h}>
                        Up to {h}p
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Quality
                  <select
                    value={quality}
                    onChange={(e) => {
                      clearResult()
                      setQuality(e.target.value as Settings['quality'])
                    }}
                  >
                    <option value="high">High</option>
                    <option value="balanced">Balanced</option>
                    <option value="small">Smaller file</option>
                  </select>
                </label>
              </>
            )}
          </fieldset>
          <div className="media-actions">
            {error && <p role="alert">{error}</p>}
            {busy ? (
              <div className="media-progress">
                <div role="status">
                  {progress < 0
                    ? 'Loading converter…'
                    : 'Converting ' + format.toUpperCase() + '… ' + progress + '%'}
                </div>
                <progress
                  aria-label="Conversion progress"
                  max={100}
                  value={progress > 0 ? progress : undefined}
                />
                <button
                  className="media-help"
                  onClick={() => stop('Conversion canceled. Your file is still here.')}
                >
                  Cancel
                </button>
              </div>
            ) : result && file ? (
              <>
                <p className="media-done" role="status">
                  <CheckCircle2 size={16} />
                  Ready · {bytes(result.size)}
                </p>
                <a className="primary" href={result.url} download={outputName(file.name, format)}>
                  <Download size={17} />
                  Download {format.toUpperCase()}
                </a>
              </>
            ) : (
              <button className="primary" onClick={convert} disabled={!file}>
                Convert to {format.toUpperCase()}
              </button>
            )}
          </div>
        </section>
      </div>
      <p className="media-privacy">
        <ShieldCheck size={17} />
        Your files stay on this device.
      </p>
    </main>
  )
}

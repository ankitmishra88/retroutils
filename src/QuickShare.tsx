import { useEffect, useRef, useState } from 'react'
import {
  ArrowDownToLine,
  Check,
  CircleAlert,
  CircleCheck,
  Clock3,
  Copy,
  FileImage,
  FileVideo,
  Link2,
  LoaderCircle,
  LockKeyhole,
  Plus,
  Send,
  Share2,
  ShieldCheck,
  X,
} from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { bytes } from './formats'
import { useUrl } from './useConverter'
import { makeSecret, validSecret } from './share/channel'
import { acceptMedia, isMedia, mediaType, totalSize } from './share/media'
import { ShareSession, type ShareState } from './share/session'
import './share.css'

const countLabel = (count: number) => (count === 1 ? '1 file' : count + ' files')

function MediaRow({ file, remove }: { file: File; remove?: () => void }) {
  const url = useUrl(file)
  const [fallback, setFallback] = useState(false)
  const video = mediaType(file.name)?.startsWith('video/')
  return (
    <li className="share-item">
      <div className="share-thumb">
        {fallback || !url ? (
          video ? (
            <FileVideo />
          ) : (
            <FileImage />
          )
        ) : video ? (
          <video
            aria-label={file.name}
            muted
            playsInline
            preload="metadata"
            src={url}
            onError={() => setFallback(true)}
          />
        ) : (
          <img loading="lazy" src={url} alt="" onError={() => setFallback(true)} />
        )}
      </div>
      <div className="flex-1 min-w-0">
        <div className="truncate" title={file.name}>
          {file.name}
        </div>
        <span className="muted text-xs">{bytes(file.size)}</span>
      </div>
      {remove ? (
        <button className="icon-button" onClick={remove} aria-label={'Remove ' + file.name}>
          <X size={18} />
        </button>
      ) : (
        <a href={url} className="small-button" download={file.name} aria-label={'Save ' + file.name}>
          <ArrowDownToLine size={16} />
          Save
        </a>
      )}
    </li>
  )
}

function Invitation({ link, expires }: { link: string; expires: number }) {
  const field = useRef<HTMLInputElement>(null)
  const [now, setNow] = useState(Date.now)
  const [copy, setCopy] = useState<'copied' | 'manual'>()
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(interval)
  }, [])
  useEffect(() => {
    if (copy !== 'copied') return
    const timeout = window.setTimeout(() => setCopy(undefined), 2200)
    return () => clearTimeout(timeout)
  }, [copy])
  const remaining = Math.max(0, Math.ceil((expires - now) / 1000))
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link)
      setCopy('copied')
    } catch {
      field.current?.select()
      setCopy('manual')
    }
  }
  return (
    <div className="invite">
      <div className="min-w-0">
        <div className="share-kicker" role="timer" aria-live="off">
          <Clock3 size={15} /> Expires in {Math.floor(remaining / 60)}:
          {String(remaining % 60).padStart(2, '0')}
        </div>
        <h2>Your private link is ready</h2>
        <p>
          Send it to one person or let them scan the QR code. Keep this tab open to approve their request.
        </p>
        <input
          ref={field}
          readOnly
          aria-label="Private share link"
          value={link}
          onFocus={(e) => e.target.select()}
        />
        <div className="flex items-center gap-3 flex-wrap">
          <button className="primary" onClick={copyLink}>
            {copy === 'copied' ? <Check size={18} /> : <Copy size={18} />}{' '}
            {copy === 'copied' ? 'Copied' : 'Copy link'}
          </button>
          {typeof navigator.share === 'function' && (
            <button
              className="small-button"
              onClick={async () => {
                try {
                  await navigator.share({ url: link })
                } catch (e) {
                  if (!(e instanceof DOMException && e.name === 'AbortError')) setCopy('manual')
                }
              }}
            >
              <Share2 size={16} /> Share
            </button>
          )}
        </div>
        {copy === 'manual' && <p role="status">Select the link above and copy it manually.</p>}
      </div>
      <QRCodeSVG
        value={link}
        size={176}
        marginSize={4}
        level="M"
        title="Scan to request these files"
        role="img"
        aria-label="Scan to request these files"
      />
    </div>
  )
}

export default function QuickShare({ invite, newShare }: { invite?: string; newShare: () => void }) {
  const receiver = invite !== undefined
  const [files, setFiles] = useState<File[]>([])
  const [state, setState] = useState<ShareState>()
  const [warning, setWarning] = useState('')
  const [drag, setDrag] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const session = useRef<ShareSession | null>(null)
  const enabled = typeof RTCPeerConnection !== 'undefined' && !!crypto.subtle
  const invalid = receiver && !validSecret(invite)
  const canChoose = enabled && !receiver && !state
  const choose = () => picker.current?.click()
  function add(items: FileList) {
    const valid = Array.from(items).filter(isMedia)
    setWarning(
      valid.length === items.length
        ? ''
        : 'Skipped empty or unsupported files. Choose photos or videos such as HEIC, PNG, JPG, MOV, WebM or MP4. SVG files cannot be shared.',
    )
    setFiles((current) => [...current, ...valid])
  }
  useEffect(() => {
    function over(e: DragEvent) {
      if (e.dataTransfer?.types.includes('Files')) {
        e.preventDefault()
        if (canChoose && !document.querySelector('dialog[open]')) setDrag(true)
      }
    }
    function leave(e: DragEvent) {
      if (!e.relatedTarget) setDrag(false)
    }
    function drop(e: DragEvent) {
      e.preventDefault()
      setDrag(false)
      if (canChoose && e.dataTransfer && !document.querySelector('dialog[open]'))
        add(e.dataTransfer.files)
    }
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragover', over)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop)
    }
  }, [canChoose])

  useEffect(() => {
    function leave() {
      session.current?.stop()
      session.current = null
      setState(undefined)
      setFiles([])
    }
    function check() {
      session.current?.checkExpiry()
    }
    window.addEventListener('pagehide', leave)
    document.addEventListener('visibilitychange', check)
    return () => {
      window.removeEventListener('pagehide', leave)
      document.removeEventListener('visibilitychange', check)
      session.current?.stop()
    }
  }, [])
  function start() {
    if (session.current) return
    if (receiver) history.replaceState(null, '', '#share')
    setWarning('')
    setState({ step: 'connecting' })
    const current = new ShareSession(receiver ? undefined : files, invite ?? makeSecret(), setState)
    session.current = current
    void current.start()
  }
  function reset() {
    session.current?.stop()
    session.current = null
    setState(undefined)
    if (receiver) newShare()
    if (state?.step === 'sent') setFiles([])
  }
  const initial = canChoose && !files.length
  const summary = countLabel(files.length) + ' · ' + bytes(totalSize(files))
  function body() {
    if (!enabled || invalid || state?.step === 'error')
      return (
        <>
          <CircleAlert className="error-text mx-auto" size={34} />
          <h2>{invalid ? 'Incomplete link' : !enabled ? 'Sharing unavailable' : 'Connection ended'}</h2>
          <p role="alert">
            {invalid
              ? 'Ask the sender for the complete link, including everything after #share=.'
              : !enabled
                ? 'Open this page over HTTPS in a browser that supports WebRTC.'
                : state?.step === 'error' && state.message}
          </p>
          {(receiver || enabled) && (
            <button className="small-button" onClick={reset}>
              {receiver ? 'Go to Quick Share' : 'Back to files'}
            </button>
          )}
        </>
      )
    if (state?.step === 'waiting')
      return (
        <>
          <Invitation link={state.link} expires={state.expires} />
          <div className="share-bar">
            <span>
              <LoaderCircle className="animate-spin" size={15} /> Waiting for your peer · {summary}
            </span>
            <button className="text-button error-text" onClick={reset}>
              Revoke link
            </button>
          </div>
        </>
      )
    if (state?.step === 'sent' || state?.step === 'received')
      return (
        <>
          <CircleCheck className="positive mx-auto" size={36} />
          <h2>{state.step === 'sent' ? 'Transfer complete' : 'Files received'}</h2>
          <p>
            {state.step === 'sent'
              ? 'Your peer received ' + summary + '. This link is closed.'
              : 'Save your files before leaving this page. The link is now closed.'}
          </p>
          {state.step === 'received' && (
            <ul className="share-list">
              {state.files.map((file, i) => (
                <MediaRow key={i} file={file} />
              ))}
            </ul>
          )}
          <button className="small-button" onClick={reset}>
            {receiver ? 'Clear files' : 'Share more files'}
          </button>
        </>
      )
    if (state)
      return (
        <>
          {state.step === 'connecting' && (
            <>
              <LoaderCircle size={32} className="mx-auto animate-spin accent-text" />
              <h2>{receiver ? 'Connecting to the sender…' : 'Creating your private link…'}</h2>
            </>
          )}
          {state.step === 'verify' && (
            <>
              <div className="share-kicker">
                <LockKeyhole size={15} /> Verification code
              </div>
              <h2>{receiver ? 'Waiting for approval' : 'Your peer is ready'}</h2>
              <p>
                {receiver
                  ? 'Tell the sender this code over a trusted chat or call.'
                  : 'Check this code with your peer by phone or chat. Only approve if both codes match.'}
              </p>
              <strong className="verify-code">{state.code}</strong>
              {!receiver && (
                <button className="primary" onClick={() => session.current?.approve()}>
                  <ShieldCheck size={19} />
                  Approve transfer
                </button>
              )}
            </>
          )}
          {state.step === 'offered' && (
            <>
              <h2>{receiver ? 'Ready to receive' : 'Waiting for your peer to accept'}</h2>
              <p>
                {countLabel(state.count)} · {bytes(state.total)}
              </p>
              {receiver && (
                <button className="primary" onClick={() => session.current?.accept()}>
                  <ArrowDownToLine size={19} />
                  Receive files
                </button>
              )}
            </>
          )}
          {state.step === 'transfer' && (
            <>
              <h2>
                {receiver ? 'Receiving' : 'Sending'} · {Math.floor((100 * state.loaded) / state.total)}%
              </h2>
              <progress aria-label="Transfer progress" max={state.total} value={state.loaded} />
              <p>
                {bytes(state.loaded)} of {bytes(state.total)}
              </p>
            </>
          )}
          <p>Keep both tabs open and devices awake.</p>
          <button className="text-button error-text" onClick={reset}>
            {state.step === 'verify' && !receiver ? 'Decline and close link' : 'Cancel'}
          </button>
        </>
      )
    if (receiver)
      return (
        <>
          <img className="folder" src={import.meta.env.BASE_URL + 'share.svg'} alt="" />
          <h2>You have a private invitation</h2>
          <p>
            Request files only from someone you trust. Connecting can reveal your IP address to the
            sender. They’ll need to approve your request.
          </p>
          <button className="primary" onClick={start}>
            <LockKeyhole size={18} />
            Request files
          </button>
          <button className="text-button" onClick={reset}>
            Start my own share
          </button>
        </>
      )
    return (
      <>
        <div className="share-bar">
          <h2>{summary}</h2>
          <button className="small-button" onClick={choose}>
            <Plus size={16} />
            Add files
          </button>
        </div>
        <ul className="share-list">
          {files.map((file, i) => (
            <MediaRow
              key={i + file.name}
              file={file}
              remove={() => setFiles(files.filter((_, idx) => idx !== i))}
            />
          ))}
        </ul>
        <p>
          Original files include any location metadata. Only share with someone you trust. Your IP address
          may be visible to them.
        </p>
        <button className="primary" onClick={start}>
          <Link2 size={20} />
          Create private link
        </button>
        <button
          className="text-button"
          onClick={() => {
            setFiles([])
            setWarning('')
          }}
        >
          Clear all
        </button>
      </>
    )
  }
  return (
    <main className="share-page">
      <div className="intro text-center">
        <h1>
          Quick <span>Share</span>
        </h1>
        <p>
          {receiver
            ? 'Receive photos and videos directly from your peer.'
            : 'Send photos and videos directly to one person.'}
        </p>
      </div>
      {canChoose && (
        <input
          hidden
          type="file"
          ref={picker}
          aria-label="Choose photos and videos"
          multiple
          accept={acceptMedia}
          onChange={(e) => {
            if (e.target.files) add(e.target.files)
            e.target.value = ''
          }}
        />
      )}
      {initial ? (
        <section className={'upload-card ' + (drag ? 'dragging' : '')}>
          <div
            className="drop-area flex flex-col items-center justify-center text-center"
            onClick={choose}
          >
            <img
              className="folder"
              src={import.meta.env.BASE_URL + 'share.svg'}
              alt=""
              draggable={false}
            />
            <h2>{drag ? 'Drop to add files' : 'Drag & drop photos or videos'}</h2>
            <p>HEIC, JPG, PNG, MP4, MOV, WebM and more</p>
            <button className="primary choose">
              <Plus size={20} />
              Choose files
            </button>
          </div>
        </section>
      ) : (
        <section aria-live="polite" className="panel share-panel">
          {body()}
        </section>
      )}
      {warning && (
        <p role="alert" className="text-center error-text mt-4 text-sm">
          {warning}
        </p>
      )}
      <div className="privacy flex items-center justify-center gap-2">
        <ShieldCheck size={17} />
        Encrypted transfer · No cloud storage
      </div>
      {initial && (
        <div className="share-guide">
          <div>
            <Link2 />
            <strong>One private link</strong>
            <p>Send the URL or show the QR code to your peer.</p>
          </div>
          <div>
            <Clock3 />
            <strong>10 minutes to approve</strong>
            <p>Check the matching code before sending.</p>
          </div>
          <div>
            <Send />
            <strong>Stay online</strong>
            <p>Keep both tabs open until the transfer finishes.</p>
          </div>
        </div>
      )}
      {drag && !initial && (
        <div className="overlay">
          <Plus size={28} /> Drop to add files
        </div>
      )}
    </main>
  )
}

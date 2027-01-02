import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  ArrowRightLeft,
  Scissors,
  Film,
  AudioLines,
  Send,
  ChevronRight,
  CircleHelp,
  Moon,
  ShieldCheck,
  Sun,
  Upload,
  X,
  Zap,
} from 'lucide-react'
import type { Format } from './types'
import { useConverter } from './useConverter'
import { accept, formatList, formats } from './formats'
import Workspace from './Workspace'
import { Dialog } from './Dialog'

const QuickShare = lazy(() => import('./QuickShare'))
const MediaExport = lazy(() => import('./MediaExport'))
const VoiceRoom = lazy(() => import('./VoiceRoom'))
const liveRoute = () => {
  if (!location.hash) return '#room'
  if (location.hash === '#youtube') return '#youtube'
  return /^#(?:share|room)(?:=|$)/.test(location.hash) ? location.hash : ''
}

function SecureConnection({ room }: { room: boolean }) {
  // Changing only the protocol keeps the private invite in the URL fragment.
  const secure = new URL(location.href)
  secure.protocol = 'https:'
  return (
    <main className="text-center">
      <div className="intro">
        <h1>{room ? 'Voice Room' : 'Quick Share'}</h1>
        <p role="alert">
          {room
            ? 'Your browser blocks microphone access on this HTTP page.'
            : 'Quick Share needs HTTPS to encrypt your files.'}
        </p>
      </div>
      <a className="primary" href={secure.href}>
        <ShieldCheck size={18} /> Open securely with HTTPS
      </a>
    </main>
  )
}

const popular: [Format, Format][] = [
  ['heic', 'jpg'],
  ['png', 'jpg'],
  ['jpg', 'webp'],
  ['webp', 'png'],
]
const extra: [Format, Format][] = [
  ['heic', 'png'],
  ['heic', 'webp'],
  ['jpg', 'png'],
  ['png', 'webp'],
  ['avif', 'jpg'],
  ['webp', 'jpg'],
  ['svg', 'png'],
  ['png', 'ico'],
]
const descriptions: Record<Format, string> = {
  jpg: 'Also JPEG. Compact photos on a white background.',
  heic: 'Reads HEIC and HEIF photos, including iPhone images. Saves HEIC.',
  png: 'Lossless images with transparency.',
  webp: 'Compact web images with transparency.',
  avif: 'High compression for photos and graphics.',
  bmp: 'Bitmap images with 32-bit color on export.',
  gif: 'One frame, up to 256 colors and binary transparency.',
  tiff: 'Also TIF. Reads the first page and exports a single page.',
  ico: 'Reads the largest icon. Saves one icon up to 256 × 256 px.',
  svg: 'Renders static SVGs locally. Exports an embedded PNG, without vector tracing.',
}

function PageIcon({ format }: { format: Format }) {
  return (
    <svg className={'page-icon ' + format} viewBox="0 0 30 36" aria-hidden="true">
      <path fill="currentColor" d="M3 0h16v3h3v3h3v3h3v24h-3v3H3v-3H0V3h3Z" />
      <path fill="white" opacity=".45" d="M17 0v11h11z" />
      <path fill="#181346" opacity=".13" d="M17 11h11v10z" />
      <path fill="white" d="M5 26v-2h2v-2h2v-2h3v2h2v2h2v-2h2v-2h2v2h2v2h2v4H5zm12-11h4v4h-4z" />
    </svg>
  )
}

function initialTheme() {
  try {
    const theme = localStorage.getItem('retro-theme')
    if (theme) return theme === 'dark'
  } catch {
    /* private storage */
  }
  return matchMedia('(prefers-color-scheme: dark)').matches
}

type Modal = 'formats' | 'help' | 'privacy'
function App() {
  const c = useConverter()
  const [dark, setDark] = useState(initialTheme)
  const [modal, setModal] = useState<Modal>()
  const [route, setRoute] = useState(liveRoute)
  const [inRoom, setInRoom] = useState(false)
  const [encoding, setEncoding] = useState(false)
  const roomChanged = useCallback((active: boolean) => {
    setInRoom(active)
    if (active) setModal(undefined)
  }, [])
  const room = route.startsWith('#room')
  const share = route.startsWith('#share')
  const media = route === '#youtube'
  function openTool(hash: '#share' | '#room' | '#youtube') {
    history.replaceState(null, '', hash)
    setDrag(false)
    setRoute(hash)
  }
  function goHome() {
    history.replaceState(null, '', location.pathname)
    setRoute('#room')
    window.scrollTo({ top: 0 })
  }
  const [drag, setDrag] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [quick, setQuick] = useState<[Format, Format]>()
  const picker = useRef<HTMLInputElement>(null)
  const empty = !c.items.length
  const cutout = c.options.removeBackground
  function tool(next: boolean) {
    setRoute('')
    history.replaceState(null, '', next ? '#background-remover' : '#converter')
    setQuick(undefined)
    c.selectTool(next)
  }
  useEffect(() => {
    const sync = () => setRoute(liveRoute())
    window.addEventListener('hashchange', sync)
    return () => window.removeEventListener('hashchange', sync)
  }, [])
  useEffect(() => {
    document.title = media
      ? 'Video & Audio Converter | YouTube Studio exports · RetroUtils'
      : room
        ? 'Voice Rooms | Live audio and chat · RetroUtils'
        : share
          ? 'Quick Share | Private photo and video links · RetroUtils'
          : cutout
            ? 'Background Remover | Transparent PNG · RetroUtils'
            : 'Image Converter | HEIC to JPG, PNG, WebP & more · RetroUtils'
  }, [cutout, share, room, media])
  const openPicker = () => picker.current?.click()
  const close = () => setModal(undefined)
  const themeLabel = dark ? 'Switch to light mode' : 'Switch to dark mode'
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
    try {
      localStorage.setItem('retro-theme', dark ? 'dark' : 'light')
    } catch {
      /* session only */
    }
  }, [dark])
  function add(files: FileList) {
    if (!files.length || c.busy) return
    c.add(Array.from(files), quick?.[1])
    setQuick(undefined)
    if (empty) window.scrollTo({ top: 0 })
  }
  useLayoutEffect(() => {
    if (route) return
    function over(event: DragEvent) {
      if (event.dataTransfer?.types.includes('Files')) {
        event.preventDefault()
        if (!document.querySelector('dialog[open]') && !c.busy) setDrag(true)
      }
    }
    function leave(event: DragEvent) {
      if (!event.relatedTarget) setDrag(false)
    }
    function drop(event: DragEvent) {
      event.preventDefault()
      setDrag(false)
      if (event.dataTransfer && !document.querySelector('dialog[open]')) add(event.dataTransfer.files)
    }
    function paste(event: ClipboardEvent) {
      if (event.clipboardData?.files.length && !document.querySelector('dialog[open]')) {
        event.preventDefault()
        add(event.clipboardData.files)
      }
    }
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    window.addEventListener('paste', paste)
    return () => {
      window.removeEventListener('dragover', over)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop)
      window.removeEventListener('paste', paste)
    }
  })
  function selectQuick(pair: [Format, Format]) {
    setQuick(pair)
    window.scrollTo({
      top: 0,
      behavior: matchMedia('(prefers-reduced-motion)').matches ? 'instant' : 'smooth',
    })
    openPicker()
  }
  const base = import.meta.env.BASE_URL
  return (
    <>
      <header hidden={inRoom}>
        <div className="nav-wrap flex items-center justify-between">
          <a className="brand" href={base}>
            <img src={base + 'icon.svg'} width="36" height="36" alt="" />
            RetroUtils
          </a>
          <div className="tool-switch" role="group" aria-label="Media tools">
            <button
              disabled={c.busy || encoding}
              aria-pressed={room}
              aria-label="Voice Room"
              onClick={() => {
                if (!room) openTool('#room')
              }}
            >
              <AudioLines size={16} />
              <span className="full-label">Voice Room</span>
              <span className="short-label">Voice</span>
            </button>
            <button
              disabled={c.busy || encoding}
              aria-pressed={!route && !cutout}
              onClick={() => tool(false)}
            >
              <ArrowRightLeft size={16} /> Converter
            </button>
            <button
              disabled={c.busy || encoding}
              aria-pressed={!route && cutout}
              onClick={() => tool(true)}
              aria-label="Background remover"
            >
              <Scissors size={16} />
              <span className="full-label">Background remover</span>
              <span className="short-label">BG remover</span>
            </button>
            <button
              disabled={c.busy}
              aria-pressed={media}
              aria-label="Video and audio"
              onClick={() => openTool('#youtube')}
            >
              <Film size={16} />
              <span className="full-label">Video &amp; audio</span>
              <span className="short-label">Video</span>
            </button>
            <button
              disabled={c.busy || encoding}
              aria-pressed={share}
              aria-label="Quick Share"
              onClick={() => {
                if (!share) openTool('#share')
              }}
            >
              <Send size={16} /> <span className="full-label">Quick Share</span>
              <span className="short-label">Share</span>
            </button>
          </div>
          <nav className="flex items-center">
            <button className="nav-link" onClick={() => setModal(route ? 'privacy' : 'formats')}>
              {route ? 'Privacy' : 'Supported formats'}
            </button>
            <button
              className="nav-link flex gap-2 items-center"
              onClick={() => setModal('help')}
              aria-label="How it works"
            >
              <CircleHelp size={17} />
              <span>How it works</span>
            </button>
            <div className="nav-line" />
            <button
              aria-label={themeLabel}
              title={themeLabel}
              className="icon-button theme"
              onClick={() => setDark(!dark)}
            >
              {dark ? <Sun size={19} /> : <Moon size={19} />}
            </button>
          </nav>
        </div>
      </header>
      <div aria-hidden className="sky" hidden={inRoom}>
        <div className="dots" />
        <div className="clouds" />
      </div>
      {route ? (
        <Suspense
          fallback={
            <main role="status">
              Opening {media ? 'Video & audio' : room ? 'Voice Room' : 'Quick Share'}…
            </main>
          }
        >
          {media ? (
            <MediaExport setBusy={setEncoding} />
          ) : !window.isSecureContext && location.protocol === 'http:' ? (
            <SecureConnection room={room} />
          ) : room ? (
            <VoiceRoom
              key={route}
              invite={route === '#room' ? undefined : route.slice(6)}
              onActiveChange={roomChanged}
              reset={goHome}
            />
          ) : (
            <QuickShare
              key={route}
              invite={route === '#share' ? undefined : route.slice(7)}
              newShare={() => openTool('#share')}
            />
          )}
        </Suspense>
      ) : (
        <main className={empty ? '' : 'loaded'}>
          <div className="intro text-center">
            {cutout ? (
              <h1 className="cutout-title">
                Background <span>Remover</span>
              </h1>
            ) : (
              <h1>
                Image <span>Converter</span>
              </h1>
            )}
            {empty && (
              <p>
                {cutout
                  ? 'Cut out people, pets, and products right in your browser.'
                  : 'Convert, resize, and compress images right in your browser.'}
              </p>
            )}
          </div>
          <input
            type="file"
            ref={picker}
            hidden
            multiple
            accept={accept}
            aria-label="Choose images"
            onChange={(event) => {
              if (event.target.files) add(event.target.files)
              event.target.value = ''
            }}
          />
          {empty ? (
            <section className={'upload-card ' + (drag ? 'dragging' : '')}>
              <div
                className="drop-area flex flex-col items-center justify-center text-center"
                onClick={openPicker}
              >
                <img
                  className="folder"
                  src={base + (cutout ? 'cutout.svg' : 'folder.svg')}
                  width="224"
                  height="136"
                  alt=""
                  draggable={false}
                />
                <h2>
                  {drag
                    ? 'Drop to add images'
                    : quick
                      ? 'Convert ' + formats[quick[0]] + ' to ' + formats[quick[1]]
                      : 'Drag & drop images here'}
                </h2>
                {quick ? (
                  <button
                    className="text-button my-2"
                    onClick={(event) => {
                      event.stopPropagation()
                      setQuick(undefined)
                    }}
                  >
                    Clear preset <X size={14} />
                  </button>
                ) : (
                  <p>
                    HEIC, JPG, PNG, WebP, AVIF,{' '}
                    <button
                      className="more"
                      onClick={(event) => {
                        event.stopPropagation()
                        setModal('formats')
                      }}
                    >
                      and more
                    </button>
                  </p>
                )}
                <button className="primary choose">
                  <Upload size={20} strokeWidth={2.3} />
                  Choose images
                </button>
                <div className="paste hidden sm:flex items-center gap-1.5">
                  or paste with <kbd>{/Mac|iPad|iPhone/.test(navigator.platform) ? '⌘' : 'Ctrl'}</kbd> +{' '}
                  <kbd>V</kbd>
                </div>
              </div>
            </section>
          ) : (
            <Workspace converter={c} choose={openPicker} />
          )}
          <div className="privacy flex items-center justify-center gap-2">
            <ShieldCheck size={17} />
            Your images never leave your device.
          </div>
          {empty && cutout && (
            <p className="cutout-note">
              Save a transparent PNG or pick a new background color. The first use downloads about 59 MB
              of tools.
            </p>
          )}
          {empty && !cutout && (
            <section className="quick">
              <div className="flex items-center justify-between mb-4">
                <h2>
                  <Zap size={19} className="accent-text" fill="currentColor" />
                  Quick conversions
                </h2>
                <button
                  className="text-button"
                  aria-expanded={expanded}
                  onClick={() => setExpanded(!expanded)}
                >
                  {expanded ? 'Show less' : 'View all'}{' '}
                  <ChevronRight size={16} className={expanded ? '-rotate-90' : ''} />
                </button>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
                {(expanded ? [...popular, ...extra] : popular).map((pair) => (
                  <button
                    key={pair.join()}
                    className="preset flex items-center justify-center"
                    onClick={() => selectQuick(pair)}
                  >
                    <PageIcon format={pair[0]} />
                    {formats[pair[0]]}
                    <span className="sr-only"> to </span>
                    <ArrowRight size={16} aria-hidden="true" />
                    {formats[pair[1]]}
                  </button>
                ))}
              </div>
            </section>
          )}
          {!empty && drag && (
            <div className="overlay">
              <Upload size={32} />
              Drop to add images
            </div>
          )}
        </main>
      )}
      <footer hidden={inRoom} className="flex items-center justify-between">
        <span>© {new Date().getFullYear()} RetroUtils</span>
        <div className="flex items-center gap-5">
          <button onClick={() => setModal('privacy')}>Privacy</button>
          <a href="https://github.com/ankitmishra88/retroutils" rel="noreferrer" target="_blank">
            GitHub
          </a>
        </div>
      </footer>
      {modal === 'formats' && (
        <Dialog title="Supported formats" close={close}>
          <dl className="format-list">
            {formatList.map((f) => (
              <div key={f}>
                <dt>{formats[f]}</dt>
                <dd>{descriptions[f]}</dd>
              </div>
            ))}
          </dl>
        </Dialog>
      )}
      {modal === 'help' && share && (
        <Dialog title="How Quick Share works" close={close}>
          <div className="explain">
            <h3>1. Create a private link</h3>
            <p>
              Choose photos or videos. Send the link privately to one person or let them scan the QR code.
              You have ten minutes to approve.
            </p>
            <h3>2. Check the code</h3>
            <p>
              Your peer opens the link and selects Request files. Compare the six digits by phone or in a
              trusted chat. Approve only if the codes match.
            </p>
            <h3>3. Stay online</h3>
            <p>
              Your peer accepts the file size, then saves the files. Keep both tabs open and devices
              awake. If a network blocks direct connections, try a different network and a new link.
            </p>
          </div>
        </Dialog>
      )}
      {modal === 'help' && media && (
        <Dialog title="Save video or audio" close={close}>
          <div className="explain">
            <h3>1. Get your upload</h3>
            <p>
              Open YouTube Studio with the channel that uploaded the video. In Content, find your video,
              open its menu and choose Download. You can also start with a file on this device.
            </p>
            <h3>2. Choose the file and format</h3>
            <p>
              Drop the file here. Choose Audio to extract the soundtrack or Video to keep the picture. A
              higher bitrate keeps more audio detail. A lower video resolution saves space.
            </p>
            <h3>3. Save a copy</h3>
            <p>
              Select Convert and keep this tab open. The first conversion loads the encoder. Large files
              can take time and use considerable memory. Download the result before leaving.
            </p>
          </div>
        </Dialog>
      )}
      {modal === 'help' && room && (
        <Dialog title="How Voice Room works" close={close}>
          <div className="explain">
            <h3>1. Start or join a room</h3>
            <p>
              Select the pencil next to your name to pick a nickname and photo. This browser remembers
              your profile. You can edit it during a conversation too.
            </p>
            <p>
              Public rooms appear on the homepage. Enable Private room before creating one to keep it
              unlisted. Anyone with the invite link or QR code can join an unlocked room. You can be in
              one room at a time across tabs. Leave your current room before joining another.
            </p>
            <p>
              After you create your room, open it again from My room. This browser remembers its name,
              mode, privacy and lock settings. Use the pencil to edit them. If others are still talking,
              choose Rejoin room to return to the conversation.
            </p>
            <h3>2. Sit down to speak</h3>
            <p>
              Opening your room turns on your microphone with permission. Guests join as listeners and can
              tap an empty seat to speak. Tap your own seat to mute, unmute or leave your seat and keep
              listening. To move, tap an empty seat and choose Switch seat. The top center seat is
              reserved for the host.
            </p>
            <h3>3. Play piano together</h3>
            <p>
              The host can switch from Chill Room to Midi fun room beside Speakers. Seat 1 becomes
              OnBoard. Only the host and the guest in that seat can play. Everyone can hear the notes and
              follow the highlighted keys. Purple shows the host and teal shows OnBoard.
            </p>
            <p>
              On phones, the piano opens along the long edge of the screen. Hold your phone sideways to
              play, or tap the rotate button beside your profile to use portrait mode.
            </p>
            <p>
              Tap or hold a key to play. Swipe or drag the slider to scroll the 88 keys for everyone. Only
              the host and OnBoard player can scroll. Select C4 to return to the middle. Playing works
              with your microphone off. The speaker button controls both voices and piano on your device.
            </p>
            <h3>4. Keep the room open</h3>
            <p>
              The current host can select the pencil beside the room name to change it. The invitation
              link stays the same.
            </p>
            <p>
              Exit takes you straight back to the homepage. If the host leaves, the next person takes
              over. The room closes when the last person exits. To close it for everyone, the host can
              open People in room and select End room.
            </p>
            <p>
              Speakers send voice to the host. The host’s browser mixes the voices and sends each guest
              one stream. Hosting uses more upload data as people join. Audio may pause briefly when the
              host changes.
            </p>
          </div>
        </Dialog>
      )}
      {modal === 'help' && !route && (
        <Dialog title="How it works" close={close}>
          <div className="explain">
            <h3>1. Choose images</h3>
            <p>
              Drop one or more files, browse your device, or paste an image. Quick conversions preselect
              the output format.
            </p>
            <h3>2. Adjust settings</h3>
            <p>
              {cutout
                ? 'Choose transparent or pick a solid color. Use a clear photo with one main subject. Fast mode uses less memory but may miss fine details.'
                : 'Choose a format and adjust quality or size. Keep the lock on to preserve each image’s proportions.'}{' '}
              EXIF data is removed by default.
            </p>
            <h3>3. Convert and download</h3>
            <p>
              Select {cutout ? 'Remove background' : 'Convert'}, then compare the previews. Save each file
              separately or download the batch as a ZIP. Animated and multi-page images use the first
              frame or page.
            </p>
            <button className="text-button" onClick={() => setModal('formats')}>
              See supported formats <ArrowRight size={16} />
            </button>
          </div>
        </Dialog>
      )}
      {modal === 'privacy' && (
        <Dialog title="Privacy" close={close}>
          <div className="explain">
            <h3>Processing stays in this tab</h3>
            <p>
              Your browser downloads the app, codecs, and optional background removal model from GitHub
              Pages. Images, videos and audio stay on your device during conversion. YouTube links are
              read locally. Opening Studio sends the video ID to YouTube. The app has no analytics.
            </p>
            <h3>Your room profile</h3>
            <p>
              This browser saves your name, a small copy of your profile photo and a random device ID. It
              also saves your room settings and a link to rejoin a continuing conversation. Each room gets
              a different identifier so it can recognize you when you rejoin. Room participants can see
              and copy your name and photo. Profiles are unverified. Anyone using this browser profile can
              use yours.
            </p>
            <p>
              To start fresh, leave the room, select the pencil next to your name and choose Reset
              profile. This also forgets your saved room. Clearing site data resets both.
            </p>
            <h3>Voice room privacy</h3>
            <p>
              The homepage uses public Nostr relays to find rooms. Relays can see your IP address and
              public room names, modes, invitation codes, start times and counts. Private rooms never
              publish a listing. Public and private rooms also connect to these relays for backup pairing.
              Relays can see the timing of encrypted setup messages. Your private invite link, voice and
              chat stay off the relays.
            </p>
            <p>
              The host forwards voices and piano key presses. Each browser creates the piano sounds. Chat
              travels directly between participants and stays in memory during the session. RetroUtils
              doesn’t record conversations. Other people can recognize your voice or record what they
              hear. Participants may see one another’s network addresses. Only join rooms you trust.
            </p>
            <h3>Private links and connections</h3>
            <p>
              Quick Share and Voice Room use PeerJS Cloud and Google STUN to connect browsers. They can
              see network details such as your IP address. Your peer may see it too. Files travel directly
              between browsers over an encrypted connection. No cloud copies are created by RetroUtils.
            </p>
            <p>
              Share links privately and check the code with your peer. Quick Share sends original files,
              including any location data. A recipient can keep or forward a copy. Your chat app,
              clipboard or browser history may retain the link.
            </p>
            <h3>You control the metadata</h3>
            <p>
              By default, converted images omit the original EXIF data. Turning removal off can preserve
              camera details, dates, and GPS coordinates in supported formats.
            </p>
            <h3>Clearing your files</h3>
            <p>
              Clear all or close the tab to release the images. Only the theme preference is saved locally
              by the app. Downloads you saved remain on your device.
            </p>
          </div>
        </Dialog>
      )}
    </>
  )
}
export default App

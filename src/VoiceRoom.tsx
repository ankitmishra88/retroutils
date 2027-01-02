import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import {
  AudioLines,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Copy,
  Crown,
  Ear,
  Headphones,
  Link2,
  LoaderCircle,
  Lock,
  MessageCircle,
  Globe2,
  LogOut,
  Mic,
  MicOff,
  Pencil,
  Piano,
  Plus,
  Radio,
  RotateCw,
  ShieldCheck,
  Unlock,
  UserMinus,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { Dialog } from './Dialog'
import { validSecret } from './share/channel'
import { RoomSession, type RoomView } from './voice/session'
import { reserveRoom } from './voice/roomSlot'
import { guestSeats, hostSeat, nickname, seats } from './voice/stage'
import { roomTitle, titleLimit } from './voice/directory'
import Lobby from './Lobby'
import { Avatar } from './Avatar'
import { ProfileButton } from './RoomProfile'
import {
  loadDevice,
  profileKey,
  updateDevice,
  type Device,
  type RoomSettings,
  type SavedRoom,
} from './voice/profile'
import type { ReactNode } from 'react'
import RoomChat from './RoomChat'
import RoomPiano, { RoomMode } from './RoomPiano'
import './voice.css'
import './lobby.css'
import './profile.css'
import './midi-layout.css'

function Invite({ link, close, privateRoom }: { link: string; close: () => void; privateRoom: boolean }) {
  const [copied, setCopied] = useState<'done' | 'manual'>()
  const field = useRef<HTMLInputElement>(null)
  async function copy() {
    try {
      await navigator.clipboard.writeText(link)
      setCopied('done')
    } catch {
      field.current?.select()
      setCopied('manual')
    }
  }
  return (
    <Dialog title="Invite to this room" close={close}>
      <div className="room-invite">
        <QRCodeSVG
          value={link}
          size={198}
          level="M"
          marginSize={4}
          role="img"
          aria-label="Scan to join the voice room"
        />
        <p>
          {privateRoom
            ? 'Anyone with this link can join. Only send it to people you trust.'
            : 'This room is public. Anyone can join from the homepage or with this link.'}
        </p>
        <input
          aria-label={privateRoom ? 'Private room link' : 'Public room link'}
          readOnly
          ref={field}
          value={link}
          onFocus={(e) => e.target.select()}
        />
        <button className="primary" onClick={copy}>
          {copied === 'done' ? <Check size={18} /> : <Copy size={18} />}
          {copied === 'done' ? 'Copied' : 'Copy link'}
        </button>
        {copied === 'manual' && <p role="status">Copy the selected link to share it.</p>}
      </div>
    </Dialog>
  )
}

function RenameRoom({
  view,
  session,
  close,
}: {
  view: RoomView
  session: RoomSession
  close: () => void
}) {
  const [draft, setDraft] = useState(view.title)
  const input = useRef<HTMLInputElement>(null)
  const title = roomTitle(draft)
  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [])
  return (
    <Dialog title="Rename room" close={close}>
      <form
        className="rename-room"
        onSubmit={(event) => {
          event.preventDefault()
          if (session.rename(draft)) close()
        }}
      >
        <label htmlFor="rename-title" className="title-field">
          Room name{' '}
          <span aria-hidden="true">
            {draft.length} / {titleLimit}
          </span>
        </label>
        <input
          id="rename-title"
          type="text"
          ref={input}
          dir="auto"
          required
          maxLength={titleLimit}
          autoComplete="off"
          aria-describedby="rename-note"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <p className="lobby-hint" id="rename-note">
          {view.privateRoom
            ? 'Only people in the room will see the name.'
            : view.locked
              ? 'The name will appear on the homepage when you unlock the room.'
              : 'Anyone browsing public rooms can see this name.'}{' '}
          The invitation link stays the same.
        </p>
        <div className="flex justify-end gap-2">
          <button type="button" className="room-action" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={!title || title === view.title}>
            Save name
          </button>
        </div>
      </form>
    </Dialog>
  )
}

// Use the longer dimension on phones, including when the OS keeps the
// browser upright. The layout is local to this participant and this room.
const portraitPhone = matchMedia('(orientation: portrait) and (max-width: 599px) and (min-height: 480px)')
const shortLandscape = matchMedia(
  '(orientation: landscape) and (max-height: 599px) and (min-width: 480px)',
)
function watchShape(update: () => void) {
  portraitPhone.addEventListener('change', update)
  shortLandscape.addEventListener('change', update)
  return () => {
    portraitPhone.removeEventListener('change', update)
    shortLandscape.removeEventListener('change', update)
  }
}
function roomShape() {
  return portraitPhone.matches ? 'portrait' : shortLandscape.matches ? 'landscape' : 'normal'
}

type Modal =
  'invite' | 'people' | 'end' | 'rename' | 'self' | { from: number; to: number; board: boolean }
function LiveRoom({
  view,
  session,
  leave,
  profileButton,
}: {
  profileButton: ReactNode
  view: RoomView
  session: RoomSession
  leave: (end?: boolean) => void
}) {
  const [modal, setModal] = useState<Modal>()
  const piano = view.onBoard !== undefined
  const shape = useSyncExternalStore(watchShape, roomShape)
  const [upright, setUpright] = useState(false)
  const turned = piano && shape === 'portrait' && !upright
  const compact = piano && (turned || shape === 'landscape')
  useEffect(() => {
    // On phones the lobby's create button is below the first screen.
    window.scrollTo({ top: 0 })
  }, [])
  const { members, me, locked, requesting } = view
  const [chatOpen, setChatOpen] = useState(false)
  const [read, setRead] = useState(0)
  const unread = Math.max(0, (view.messages.at(-1)?.id ?? 0) - read)
  const hideChat = () => {
    setRead(view.messages.at(-1)?.id ?? 0)
    setChatOpen(false)
  }
  const showChat = () => {
    setChatOpen(true)
    if (!compact && !matchMedia('(min-width: 1010px)').matches)
      requestAnimationFrame(() =>
        document.getElementById('room-chat')?.scrollIntoView({ block: 'nearest' }),
      )
  }
  const self = members.find((m) => m.id === me)!
  const host = members[0].id
  useEffect(() => {
    if (!piano || compact) return
    // On short screens the sticky controls can cover the bottom of the keys.
    const frame = requestAnimationFrame(() => {
      const keys = document.querySelector('.shared-piano')?.getBoundingClientRect()
      const dock = document.querySelector('.room-dock')?.getBoundingClientRect()
      if (keys && dock && keys.bottom > dock.top) window.scrollBy(0, keys.bottom - dock.top + 6)
    })
    return () => cancelAnimationFrame(frame)
  }, [piano, compact])
  const free =
    session.host && self.seat === null
      ? hostSeat
      : Array.from({ length: guestSeats }, (_, i) => i).find(
          (i) => i !== view.onBoard && !members.some((m) => m.seat === i),
        )
  const listeners = members.filter((m) => m.seat === null)
  const seated = self.seat !== null
  const close = () => setModal(undefined)
  const switching = typeof modal === 'object' ? modal : undefined
  const unavailable =
    switching &&
    (switching.from !== self.seat ||
      switching.board !== (switching.to === view.onBoard) ||
      members.some((m) => m.seat === switching.to))
  const seatName = (seat: number) =>
    seat === hostSeat ? 'the host seat' : seat === view.onBoard ? 'OnBoard' : 'seat ' + (seat + 1)
  const name = (id: number) => view.profiles[id]?.name ?? nickname(id)
  const who = (id: number) => (id === me ? 'You' : name(id))
  const chatButton = view.chat && (
    <button
      className="room-action chat-toggle"
      aria-controls="room-chat"
      aria-expanded={chatOpen}
      onClick={chatOpen ? hideChat : showChat}
    >
      <MessageCircle size={16} />
      Chat
      {!chatOpen && unread > 0 && (
        <span aria-label={unread + (unread === 1 ? ' new message' : ' new messages')}>
          {unread > 99 ? '99+' : unread}
        </span>
      )}
    </button>
  )
  const takeButton =
    !seated &&
    (requesting !== null ? (
      <button className="room-action" onClick={() => session.stand()}>
        <X size={16} />
        Cancel
      </button>
    ) : (
      <button
        className="primary"
        disabled={free === undefined}
        onClick={() => free !== undefined && void session.take(free)}
      >
        <Mic size={18} />
        {free === undefined ? 'Seats full' : 'Take a seat'}
      </button>
    ))
  const turnButton = piano && shape === 'portrait' && (
    <button
      type="button"
      className="room-action turn-room"
      title={turned ? 'Use portrait layout' : 'Use landscape layout'}
      aria-label={turned ? 'Use portrait layout' : 'Use landscape layout'}
      onClick={() => setUpright(!upright)}
    >
      <RotateCw size={17} />
    </button>
  )
  return (
    <main
      className={
        'voice-live' +
        (view.chat && chatOpen ? ' with-chat' : '') +
        (piano ? ' piano-room' : '') +
        (compact ? ' midi-landscape' : '') +
        (turned ? ' midi-turned' : '')
      }
    >
      <div className="room-columns">
        <section className="voice-stage">
          <div className="voice-bar">
            <div className="voice-title">
              <span className="on-air">
                <Radio size={15} />
                Live
              </span>
              <h1 dir="auto" aria-live="polite" title={view.title}>
                {view.title}
              </h1>
              {session.host && (
                <button
                  type="button"
                  className="edit-room-name"
                  aria-label="Rename room"
                  title="Rename room"
                  onClick={() => setModal('rename')}
                >
                  <Pencil size={16} />
                </button>
              )}
            </div>
            <div className="room-management flex shrink-0 items-center gap-2">
              <button
                className="room-action"
                aria-label="People in room"
                title="People in room"
                onClick={() => setModal('people')}
              >
                <Users size={17} />
                {members.length}
              </button>
              {session.host && (
                <>
                  <button
                    className={'room-action ' + (locked ? 'locked' : '')}
                    title={locked ? 'Unlock room' : 'Lock room'}
                    aria-label={locked ? 'Unlock room' : 'Lock room'}
                    onClick={() => session.lock()}
                  >
                    {locked ? <Lock size={17} /> : <Unlock size={17} />}
                  </button>
                  <button
                    className="primary invite-people"
                    disabled={locked || view.offline}
                    onClick={() => setModal('invite')}
                  >
                    <Link2 size={17} />
                    Invite
                  </button>
                </>
              )}
            </div>
          </div>
          <div className="room-privacy-bar">
            <span className="room-privacy-info">
              {view.privateRoom ? (
                <>
                  <Lock size={14} />
                  Private{!compact && ' · Invite only'}
                </>
              ) : (
                <>
                  <Globe2 size={14} />
                  Public
                  {!compact &&
                    session.host &&
                    !locked &&
                    !view.offline &&
                    (view.listing === 'live'
                      ? ' · Listed on homepage'
                      : view.listing === 'connecting'
                        ? ' · Connecting to homepage…'
                        : ' · Listing unavailable. Use Invite to share.')}
                </>
              )}
              {compact && (
                <span className="stage-total">
                  <Mic size={13} />
                  {members.length - listeners.length}/{seats}
                </span>
              )}
            </span>
            {!compact && chatButton}
          </div>
          <div className="room-alerts">
            {(locked || view.offline) && (
              <p role="status" className="room-notice">
                {view.offline
                  ? 'Reconnecting the room link. Current participants can keep talking.'
                  : 'Room locked. New people cannot join.'}
              </p>
            )}
            {view.missing > 0 && (
              <p role="status" className="room-notice">
                Connecting to {view.missing} {view.missing === 1 ? 'person' : 'people'}. Some messages or
                voices may be delayed.
              </p>
            )}
          </div>
          <div className="voice-section speakers">
            <div className="voice-label">
              <h2>
                <Mic size={17} /> Speakers
              </h2>
              <span>
                {members.length - listeners.length} / {seats}
              </span>
              <RoomMode
                piano={piano}
                change={session.host ? (enabled) => session.setPiano(enabled) : undefined}
              />
            </div>
            <div className="seat-grid">
              {Array.from({ length: seats }, (_, index) => {
                const i = index === 0 ? hostSeat : index - 1
                const person = members.find((m) => m.seat === i)
                const board = i === view.onBoard
                const label = i === hostSeat ? 'Host' : board ? 'OnBoard' : 'Seat ' + (i + 1)
                if (!person)
                  return (
                    <button
                      key={i}
                      className={
                        'voice-seat empty-seat' +
                        (board ? ' board-seat' : i === hostSeat ? ' host-seat' : '')
                      }
                      aria-label={
                        i === hostSeat && !session.host
                          ? 'Reserved host seat'
                          : seated
                            ? 'Switch to ' + seatName(i)
                            : board
                              ? 'Take OnBoard seat'
                              : 'Take ' + seatName(i)
                      }
                      aria-haspopup={seated ? 'dialog' : undefined}
                      disabled={(i === hostSeat && !session.host) || requesting !== null}
                      onClick={() => {
                        if (self.seat === null) void session.take(i)
                        else setModal({ from: self.seat, to: i, board })
                      }}
                    >
                      <span className="seat-circle">
                        {requesting === i ? (
                          <LoaderCircle size={23} className="animate-spin" />
                        ) : i === hostSeat ? (
                          <Crown size={21} />
                        ) : board ? (
                          <Piano size={24} />
                        ) : (
                          <Plus size={24} />
                        )}
                      </span>
                      <span className="seat-label">{label}</span>
                    </button>
                  )
                const talking = !person.muted && view.speaking.includes(person.id)
                const status = person.muted ? 'Muted' : talking ? 'Speaking' : 'Mic on'
                const mine = person.id === me
                const Tile = mine ? 'button' : 'div'
                return (
                  <Tile
                    key={i}
                    onClick={mine ? () => setModal('self') : undefined}
                    aria-haspopup={mine ? 'dialog' : undefined}
                    title={mine ? 'Manage your seat' : undefined}
                    data-seat={i === hostSeat ? 'host' : i + 1}
                    data-status={status}
                    className={
                      'voice-seat occupied ' +
                      (mine ? 'my-seat ' : '') +
                      (talking ? 'speaking ' : '') +
                      (board ? 'board-seat' : i === hostSeat ? 'host-seat' : '')
                    }
                    aria-label={[
                      label,
                      person.id === host && i !== hostSeat && 'Host',
                      who(person.id),
                      status,
                    ]
                      .filter(Boolean)
                      .join(', ')}
                  >
                    <span className="seat-circle">
                      <Avatar id={person.id} profile={view.profiles[person.id]} />
                      {board && <span className="board-badge">OnBoard</span>}
                      <span className={'mic-badge ' + (person.muted ? 'silent' : '')} title={status}>
                        {person.muted ? (
                          <MicOff size={13} />
                        ) : talking ? (
                          <AudioLines size={15} />
                        ) : (
                          <Mic size={13} />
                        )}
                      </span>
                    </span>
                    <span className="speaker-name">
                      {person.id === host && <Crown size={14} aria-label="Host" />}
                      {i === hostSeat && <strong>Host ·</strong>}
                      <bdi title={who(person.id)}>{who(person.id)}</bdi>
                      {mine && <ChevronDown size={13} aria-hidden />}
                    </span>
                  </Tile>
                )
              })}
            </div>
          </div>
          <div className="voice-section listeners">
            <div className="voice-label">
              <h2>
                <Headphones size={17} /> Listening
              </h2>
              <span>{listeners.length}</span>
            </div>
            <div className="listener-strip">
              {listeners.slice(0, 6).map((m) => (
                <div className="listener" key={m.id}>
                  <Avatar id={m.id} profile={view.profiles[m.id]} />
                  <bdi title={who(m.id)}>{who(m.id)}</bdi>
                  {m.id === host && <Crown size={14} aria-label="Host" />}
                </div>
              ))}
              {listeners.length > 6 && (
                <button className="text-button" onClick={() => setModal('people')}>
                  +{listeners.length - 6} more
                </button>
              )}
              {!listeners.length && <span className="muted">No listeners yet</span>}
            </div>
          </div>
          {piano && <RoomPiano view={view} session={session} turned={turned} />}
          <div
            className={view.paused || view.warning || requesting !== null ? 'room-feedback' : 'sr-only'}
            role="status"
          >
            {view.paused && (
              <button className="small-button" onClick={() => session.resume()}>
                <Volume2 size={16} />
                Enable audio
              </button>
            )}
            {view.warning ? (
              <p className="error-text">{view.warning}</p>
            ) : (
              <p className={view.paused && requesting === null ? 'sr-only' : undefined}>
                {requesting !== null
                  ? requesting === view.onBoard && !seated
                    ? 'Joining OnBoard…'
                    : 'Waiting for microphone access…'
                  : seated
                    ? self.muted
                      ? 'You’re muted.'
                      : 'Your microphone is on.'
                    : free === undefined
                      ? 'All seats are taken. You’re listening.'
                      : 'You’re listening. Tap an empty seat to speak.'}
              </p>
            )}
          </div>
          <div className="room-dock">
            <div className="room-dock-identity">
              {profileButton}
              {turnButton}
              {compact && takeButton}
            </div>
            <div className="room-controls">
              {compact && chatButton}
              <button
                className="room-action"
                title={view.listening ? 'Silence room audio' : 'Play room audio'}
                aria-label={view.listening ? 'Silence room audio' : 'Play room audio'}
                onClick={() => session.listen()}
              >
                {view.listening ? <Volume2 size={18} /> : <VolumeX size={18} />}
              </button>
              {!compact && takeButton}
              <button className="room-action exit-room" title="Exit to homepage" onClick={() => leave()}>
                <LogOut size={17} />
                <span>Exit</span>
              </button>
            </div>
          </div>
        </section>
        {view.chat && (
          <div id="room-chat" hidden={!chatOpen}>
            <RoomChat
              open={chatOpen}
              messages={view.messages}
              me={self.id}
              host={host}
              close={hideChat}
              send={(text) => session.sendMessage(text)}
            />
          </div>
        )}
      </div>
      <p role="status" className="sr-only">
        {view.transferred && (session.host ? 'You’re now the host.' : name(host) + ' is now the host.')}
      </p>
      {modal === 'self' && seated && (
        <Dialog title="Your seat" close={close}>
          <p className="room-copy">
            {self.muted ? 'Your microphone is off.' : 'Everyone in the room can hear you.'} Leaving this
            seat keeps you in the room as a listener.{session.host && ' You’ll still be the host.'}
          </p>
          <div className="seat-actions">
            <button
              className="primary"
              disabled={requesting !== null}
              onClick={() => {
                close()
                session.mute()
              }}
            >
              {self.muted ? <Mic size={18} /> : <MicOff size={18} />}
              {self.muted ? 'Unmute' : 'Mute'}
            </button>
            <button
              className="room-action exit-room"
              onClick={() => {
                close()
                session.stand()
              }}
            >
              <LogOut size={17} />
              Leave seat
            </button>
          </div>
        </Dialog>
      )}
      {switching && (
        <Dialog
          title={unavailable ? 'Seat unavailable' : 'Switch to ' + seatName(switching.to) + '?'}
          close={close}
        >
          <p className="room-copy">
            {unavailable ? (
              'The seating changed. Choose another empty seat.'
            ) : (
              <>
                {switching.from === hostSeat
                  ? 'The top seat will stay reserved for you.'
                  : 'Your current seat will become available.'}{' '}
                Your microphone will stay {self.muted ? 'off' : 'on'}.
                {switching.board && !session.host && ' You’ll be able to play and scroll the piano.'}
                {self.seat === view.onBoard && !session.host && ' You’ll give up piano controls.'}
              </>
            )}
          </p>
          <div className="seat-actions">
            {!unavailable && (
              <button
                className="primary"
                onClick={() => {
                  close()
                  session.switchSeat(switching.from, switching.to)
                }}
              >
                Switch seat
              </button>
            )}
            <button className="room-action" onClick={close}>
              {unavailable ? 'Got it' : 'Cancel'}
            </button>
          </div>
        </Dialog>
      )}
      {modal === 'rename' && session.host && <RenameRoom view={view} session={session} close={close} />}
      {modal === 'invite' && view.link && (
        <Invite link={view.link} close={close} privateRoom={view.privateRoom} />
      )}
      {modal === 'people' && (
        <Dialog title={'People in room (' + members.length + ')'} close={close}>
          <div className="voice-people">
            {members.map((m) => (
              <div key={m.id}>
                <Avatar id={m.id} profile={view.profiles[m.id]} />
                <span>
                  <bdi>{name(m.id)}</bdi>
                  {m.id === me ? ' (you)' : ''}
                  <small>
                    {m.id === host
                      ? 'Host'
                      : m.seat === null
                        ? 'Listening'
                        : m.seat === view.onBoard
                          ? 'OnBoard'
                          : 'Seat ' + (m.seat + 1)}
                    {m.returning && ' · Returning'}
                    {' · #' + m.id.toString(16).slice(-4).toUpperCase().padStart(4, '0')}
                  </small>
                </span>
                {session.host && m.id !== me && (
                  <button
                    aria-label={'Remove ' + name(m.id)}
                    className="small-button error-text"
                    onClick={() => session.remove(m.id)}
                  >
                    <UserMinus size={16} />
                    Remove
                  </button>
                )}
              </div>
            ))}
          </div>
          {session.host && !locked && (
            <p className="muted text-sm mt-4">
              Lock the room first to prevent people from rejoining with the link.
            </p>
          )}
          {session.host && (
            <button className="room-action exit-room mt-5" onClick={() => setModal('end')}>
              End room
            </button>
          )}
        </Dialog>
      )}
      {modal === 'end' && session.host && (
        <Dialog title="End room?" close={close}>
          <p className="room-copy">Everyone will be disconnected and this invite will stop working.</p>
          <div className="flex gap-3 mt-5">
            <button className="room-action exit-room" onClick={() => leave(true)}>
              End room
            </button>
            <button className="room-action" onClick={close}>
              Cancel
            </button>
          </div>
        </Dialog>
      )}
    </main>
  )
}

export default function VoiceRoom({
  invite,
  reset,
  onActiveChange,
}: {
  invite?: string
  reset: () => void
  onActiveChange: (active: boolean) => void
}) {
  const [device, setDevice] = useState(loadDevice)
  const currentDevice = useRef(device)
  const pendingReset = useRef<Device | undefined>(undefined)
  function changeDevice(next: Device) {
    currentDevice.current = next
    setDevice(next)
  }
  function remember(room: SavedRoom) {
    changeDevice(updateDevice(currentDevice.current, { room }))
  }
  const active = useRef<RoomSession | null>(null)
  const [view, setView] = useState<RoomView>()
  const connected = view?.me !== undefined
  useLayoutEffect(() => {
    if (!connected) return
    onActiveChange(true)
    return () => onActiveChange(false)
  }, [connected, onActiveChange])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const recipient = invite !== undefined
  async function saveSettings(settings: RoomSettings) {
    setBusy(true)
    setError('')
    try {
      const release = await reserveRoom()
      if (!release) {
        setError('Leave the active room in your other tab before editing these settings.')
        return false
      }
      try {
        if (currentDevice.current.room !== device.room) {
          setError('Your room changed in another tab. Check the latest settings and try again.')
          return false
        }
        remember(settings)
        return true
      } finally {
        release()
      }
    } catch {
      setError('Could not save your room settings. Please try again.')
      return false
    } finally {
      setBusy(false)
    }
  }
  const problem =
    recipient && !validSecret(invite)
      ? 'This invite is incomplete. Ask the host for the full room link.'
      : !crypto.subtle || typeof RTCPeerConnection === 'undefined' || typeof AudioContext === 'undefined'
        ? 'Voice Room needs WebRTC, Web Audio and Web Crypto. Try a current version of Chrome, Firefox or Safari.'
        : ''
  function clear() {
    active.current?.stop()
    active.current = null
    if (pendingReset.current) {
      changeDevice(pendingReset.current)
      pendingReset.current = undefined
    }
    setView(undefined)
    setBusy(false)
    setError('')
  }
  useEffect(() => {
    function sync(e: StorageEvent) {
      if (e.key !== profileKey || !e.newValue) return
      const next = loadDevice()
      if (active.current && next.id !== device.id) {
        pendingReset.current = next
        return
      }
      changeDevice(next)
      active.current?.changeProfile(next.profile)
    }
    window.addEventListener('storage', sync)
    window.addEventListener('pagehide', clear)
    return () => {
      window.removeEventListener('storage', sync)
      window.removeEventListener('pagehide', clear)
      active.current?.stop()
    }
  }, [device.id])
  function start(target = invite, options?: RoomSettings) {
    if (active.current || problem) return
    if (recipient) history.replaceState(null, '', '#room')
    setError('')
    setBusy(true)
    try {
      const room = new RoomSession(
        target,
        device,
        setView,
        (message) => {
          clear()
          setError(message)
        },
        remember,
        options,
      )
      active.current = room
      void room.start()
    } catch {
      clear()
      setError('Audio could not start. Try a different browser.')
    }
  }
  function leave(end = false) {
    if (end) active.current?.stop(true)
    clear()
    reset()
  }
  const self = view?.members.find((m) => m.id === view.me)
  const profileButton = (
    <ProfileButton
      device={device}
      disabled={busy && !self}
      roleLabel={self ? (active.current?.host ? 'Host' : 'Guest') + ' · You' : undefined}
      returning={self?.returning}
      change={(next) => {
        changeDevice(next)
        active.current?.changeProfile(next.profile)
      }}
    />
  )
  if (active.current && view?.me !== undefined)
    return <LiveRoom profileButton={profileButton} view={view} session={active.current} leave={leave} />
  if (!recipient && !problem)
    return (
      <Lobby
        key={device.id}
        profileButton={profileButton}
        busy={busy}
        error={error}
        saved={device.room}
        temporary={device.temporary}
        save={saveSettings}
        open={(settings) => start(device.room?.activeInvite, settings)}
        join={(key) => start(key)}
      />
    )
  return (
    <main className="voice-entry">
      <div className="intro text-center">
        <h1>
          Voice <span>Room</span>
        </h1>
        <p>
          {recipient
            ? 'You’ve been invited to a voice room.'
            : 'Listen, talk and chat with your room profile.'}
        </p>
      </div>
      <section className="panel room-landing">
        <img
          src={import.meta.env.BASE_URL + 'voice.svg'}
          className="folder"
          width="224"
          height="136"
          alt=""
        />
        <h2>
          {busy ? 'Joining the room…' : recipient ? 'Join as a listener' : 'Voice Room unavailable'}
        </h2>
        <p className="room-copy">
          You join with your microphone off. Everyone in the room can read your messages.
        </p>
        {!problem && profileButton}
        {(error || problem) && (
          <div className="room-error" role="alert">
            <CircleAlert size={18} />
            {problem || error}
          </div>
        )}
        {!problem && (
          <button className="primary choose" onClick={() => start()} disabled={busy}>
            {busy ? <LoaderCircle className="animate-spin" size={19} /> : <Ear size={20} />}
            Join room
          </button>
        )}
        {(recipient || busy) && (
          <button className="text-button mt-4" onClick={() => leave()}>
            {busy ? 'Cancel' : 'Create your own room'}
            <ChevronRight size={15} />
          </button>
        )}
      </section>
      <div className="voice-foot">
        <ShieldCheck size={17} />
        No account · No recording by RetroUtils
      </div>
      <p className="room-privacy">
        The host forwards voice. Chat goes directly to participants. People can recognize voices and may
        see one another’s IP addresses.
      </p>
    </main>
  )
}

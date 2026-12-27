import { useEffect, useRef, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import {
  AudioLines,
  Check,
  ChevronRight,
  CircleAlert,
  Copy,
  Crown,
  Ear,
  Headphones,
  Link2,
  LoaderCircle,
  Lock,
  LogOut,
  Mic,
  MicOff,
  Plus,
  Radio,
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
import { nickname, seats } from './voice/stage'
import './voice.css'

const tones = ['purple', 'peach', 'mint', 'blue', 'pink', 'lemon']
function Avatar({ id }: { id: number }) {
  return (
    <span aria-hidden="true" className={'voice-avatar ' + tones[id % tones.length]}>
      <svg viewBox="0 0 16 16" shapeRendering="crispEdges">
        <path
          d={
            [
              'M2 2h2v1h2v2h4V3h2V2h2v11H2z',
              'M3 4V1h3v3h4V1h3v3h1v9H2V4z',
              'M2 6h1V3h3V2h4v1h3v3h1v7H2z',
              'M1 6h2V4h4V2h2v2h4v2h2v4h-2v3H3v-3H1z',
            ][id % 4]
          }
          fill="currentColor"
        />
        <path fill="white" d="M4 6h3v3H4zm5 0h3v3H9z" />
        <path fill="#29204e" d="M5 7h2v2H5zm4 0h2v2H9zm-3 3h4v1H6z" />
        <path fill="#ffb1b1" d="M3 10h2v1H3zm8 0h2v1h-2z" />
      </svg>
    </span>
  )
}

function Invite({ link, close }: { link: string; close: () => void }) {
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
        <p>Anyone with this link can listen and take an open seat. Only send it to people you trust.</p>
        <input
          aria-label="Private room link"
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

type Modal = 'invite' | 'people' | 'end'
function LiveRoom({ view, session, leave }: { view: RoomView; session: RoomSession; leave: () => void }) {
  const [modal, setModal] = useState<Modal>()
  const { members, me, locked, requesting } = view
  const self = members.find((m) => m.id === me)!
  const host = members[0].id
  const free = Array.from({ length: seats }, (_, i) => i).find((i) => !members.some((m) => m.seat === i))
  const listeners = members.filter((m) => m.seat === null)
  const seated = self.seat !== null
  const close = () => setModal(undefined)
  const end = session.host ? 'End room' : 'Leave room'
  const who = (id: number) => (id === me ? 'You' : nickname(id))
  return (
    <main className="voice-live">
      <section className="voice-stage">
        <div className="voice-bar">
          <div className="voice-title">
            <span className="on-air">
              <Radio size={15} />
              Live
            </span>
            <h1>Voice Room</h1>
          </div>
          <div className="flex items-center gap-2">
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
        {(locked || view.offline) && (
          <p role="status" className="room-notice">
            {view.offline
              ? 'The pairing service disconnected. New people cannot join.'
              : 'Room locked. New people cannot join.'}
          </p>
        )}
        <div className="voice-section">
          <div className="voice-label">
            <h2>
              <Mic size={17} /> Speakers
            </h2>
            <span>
              {members.length - listeners.length} / {seats}
            </span>
          </div>
          <div className="seat-grid">
            {Array.from({ length: seats }, (_, i) => {
              const person = members.find((m) => m.seat === i)
              if (!person)
                return (
                  <button
                    key={i}
                    className="voice-seat empty-seat"
                    aria-label={'Take seat ' + (i + 1)}
                    disabled={seated || requesting !== null}
                    onClick={() => void session.take(i)}
                  >
                    <span className="seat-circle">
                      {requesting === i ? (
                        <LoaderCircle size={23} className="animate-spin" />
                      ) : (
                        <Plus size={24} />
                      )}
                    </span>
                    <span>Seat {i + 1}</span>
                  </button>
                )
              const talking = !person.muted && view.speaking.includes(person.id)
              const status = person.muted ? 'Muted' : talking ? 'Speaking' : 'Mic on'
              return (
                <div
                  key={i}
                  data-seat={i + 1}
                  data-status={status}
                  className={'voice-seat occupied ' + (talking ? 'speaking' : '')}
                  aria-label={'Seat ' + (i + 1) + ', ' + who(person.id) + ', ' + status}
                >
                  <div className="seat-circle">
                    <Avatar id={person.id} />
                    <span className={'mic-badge ' + (person.muted ? 'silent' : '')} title={status}>
                      {person.muted ? (
                        <MicOff size={13} />
                      ) : talking ? (
                        <AudioLines size={15} />
                      ) : (
                        <Mic size={13} />
                      )}
                    </span>
                  </div>
                  <span className="speaker-name">
                    {person.id === host && <Crown size={14} aria-label="Host" />}
                    {who(person.id)}
                  </span>
                </div>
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
                <Avatar id={m.id} />
                {who(m.id)}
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
        <div className="room-feedback" role="status">
          {view.paused && (
            <button className="small-button" onClick={() => session.resume()}>
              <Volume2 size={16} />
              Enable audio
            </button>
          )}
          {view.warning ? (
            <p className="error-text">{view.warning}</p>
          ) : (
            <p>
              {requesting !== null
                ? 'Waiting for microphone access…'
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
          <div className="room-self">
            <Avatar id={self.id} />
            <div>
              <strong>{nickname(self.id)}</strong>
              <span>{session.host ? 'Host' : 'Guest'} · You</span>
            </div>
          </div>
          <div className="room-controls">
            <button
              className="room-action"
              title={view.listening ? 'Silence room audio' : 'Play room audio'}
              aria-label={view.listening ? 'Silence room audio' : 'Play room audio'}
              onClick={() => session.listen()}
            >
              {view.listening ? <Volume2 size={18} /> : <VolumeX size={18} />}
            </button>
            {seated ? (
              <>
                <button
                  className={'primary ' + (self.muted ? '' : 'mic-live')}
                  onClick={() => session.mute()}
                >
                  {self.muted ? <Mic size={18} /> : <MicOff size={18} />}
                  {self.muted ? 'Unmute' : 'Mute'}
                </button>
                <button className="room-action" onClick={() => session.stand()}>
                  Stand up
                </button>
              </>
            ) : requesting !== null ? (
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
            )}
            <button
              className="room-action exit-room"
              aria-label={end}
              title={end}
              onClick={() => setModal('end')}
            >
              <LogOut size={17} />
              <span>{session.host ? 'End' : 'Leave'}</span>
            </button>
          </div>
        </div>
      </section>
      <p className="voice-foot">
        <ShieldCheck size={16} />
        {session.host ? 'Keep this tab open to host the room.' : 'Voice chat ends when the host leaves.'}
      </p>
      {modal === 'invite' && view.link && <Invite link={view.link} close={close} />}
      {modal === 'people' && (
        <Dialog title={'People in room (' + members.length + ')'} close={close}>
          <div className="voice-people">
            {members.map((m) => (
              <div key={m.id}>
                <Avatar id={m.id} />
                <span>
                  {nickname(m.id)}
                  {m.id === me ? ' (you)' : ''}
                  <small>
                    {m.id === host ? 'Host · ' : ''}
                    {m.seat === null ? 'Listening' : 'Seat ' + (m.seat + 1)}
                  </small>
                </span>
                {session.host && m.id !== me && (
                  <button
                    aria-label={'Remove ' + nickname(m.id)}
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
        </Dialog>
      )}
      {modal === 'end' && (
        <Dialog title={end + '?'} close={close}>
          <p className="room-copy">
            {session.host
              ? 'Everyone will be disconnected and this invite will stop working.'
              : 'Your microphone will disconnect. You can use the invitation to rejoin an open room.'}
          </p>
          <div className="flex gap-3 mt-5">
            <button className="room-action exit-room" onClick={leave}>
              {end}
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

export default function VoiceRoom({ invite, reset }: { invite?: string; reset: () => void }) {
  const active = useRef<RoomSession | null>(null)
  const [view, setView] = useState<RoomView>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const recipient = invite !== undefined
  const problem =
    recipient && !validSecret(invite)
      ? 'This invite is incomplete. Ask the host for the full room link.'
      : !crypto.subtle || typeof RTCPeerConnection === 'undefined' || typeof AudioContext === 'undefined'
        ? 'Voice Room needs WebRTC, Web Audio and Web Crypto. Try a current version of Chrome, Firefox or Safari.'
        : ''
  function clear() {
    active.current?.stop()
    active.current = null
    setView(undefined)
    setBusy(false)
    setError('')
  }
  useEffect(() => {
    window.addEventListener('pagehide', clear)
    return () => {
      window.removeEventListener('pagehide', clear)
      active.current?.stop()
    }
  }, [])
  function start() {
    if (active.current || problem) return
    if (recipient) history.replaceState(null, '', '#room')
    setError('')
    setBusy(true)
    try {
      const room = new RoomSession(invite, setView, (message) => {
        clear()
        setError(message)
      })
      active.current = room
      void room.start()
    } catch {
      clear()
      setError('Audio could not start. Try a different browser.')
    }
  }
  function leave() {
    clear()
    reset()
  }
  if (active.current && view?.me !== undefined)
    return <LiveRoom view={view} session={active.current} leave={leave} />
  return (
    <main className="voice-entry">
      <div className="intro text-center">
        <h1>
          Voice <span>Room</span>
        </h1>
        <p>
          {recipient
            ? 'You’ve been invited to a private voice room.'
            : 'One link, eight speaking seats, no sign-up.'}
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
          {busy
            ? recipient
              ? 'Joining the room…'
              : 'Creating your room…'
            : recipient
              ? 'Join as a listener'
              : 'Bring your people together'}
        </h2>
        <p className="room-copy">
          {recipient
            ? 'You’ll get a random nickname. Your microphone stays off until you take a seat.'
            : 'Share a private link. Everyone joins as a listener and can take an open seat to speak.'}
        </p>
        {(error || problem) && (
          <div className="room-error" role="alert">
            <CircleAlert size={18} />
            {problem || error}
          </div>
        )}
        {!problem && (
          <button className="primary choose" onClick={start} disabled={busy}>
            {busy ? (
              <LoaderCircle className="animate-spin" size={19} />
            ) : recipient ? (
              <Ear size={20} />
            ) : (
              <AudioLines size={20} />
            )}
            {recipient ? 'Join room' : 'Create room'}
          </button>
        )}
        {(recipient || busy) && (
          <button className="text-button mt-4" onClick={leave}>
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
        The host’s browser mixes the audio and must stay online. Voices can be recognized. The host and
        listeners may see each other’s IP addresses.
      </p>
    </main>
  )
}

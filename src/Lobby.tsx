import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  AudioLines,
  CircleAlert,
  Globe2,
  Headphones,
  LoaderCircle,
  Lock,
  Mic,
  Pencil,
  Piano,
  Plus,
  Radio,
  RefreshCw,
  Users,
} from 'lucide-react'
import { browse, roomTitle, titleLimit, type Listing, type Status } from './voice/directory'
import type { RoomSettings, SavedRoom } from './voice/profile'
import { seats } from './voice/stage'
import { RoomMode } from './RoomPiano'

interface Props {
  profileButton: React.ReactNode
  busy: boolean
  error: string
  saved?: SavedRoom
  temporary: boolean
  save: (settings: RoomSettings) => Promise<boolean>
  open: (settings: RoomSettings) => void
  join: (invite: string) => void
}

export default function Lobby({ profileButton, busy, error, saved, temporary, save, open, join }: Props) {
  const [rooms, setRooms] = useState<Listing[]>([])
  const [status, setStatus] = useState<Status>('connecting')
  const [refreshing, setRefreshing] = useState(true)
  const [joining, setJoining] = useState('')
  const [attempt, setAttempt] = useState(0)
  const feed = useRef<ReturnType<typeof browse>>(undefined)
  const timer = useRef<number>(undefined)
  const panel = useRef<HTMLElement>(null)
  const notice = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (error) notice.current?.scrollIntoView({ block: 'nearest' })
  }, [error])
  useEffect(() => {
    const connection = browse(setRooms, (value) => {
      setStatus(value)
      if (value === 'live') {
        clearTimeout(timer.current)
        timer.current = window.setTimeout(() => setRefreshing(false), 2500)
      }
    })
    feed.current = connection
    return () => {
      clearTimeout(timer.current)
      connection.close()
    }
  }, [attempt])
  function refresh() {
    setRefreshing(true)
    if (status === 'offline') {
      setStatus('connecting')
      setRooms([])
      setAttempt((a) => a + 1)
    } else {
      feed.current?.refresh()
      clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setRefreshing(false), 2200)
    }
  }
  const searching = status === 'connecting' || (refreshing && status === 'live')
  return (
    <main className="lobby">
      <div className="intro text-center">
        <h1>
          Voice <span>Rooms</span>
        </h1>
        <p>Drop in to listen, take a seat to speak, or join the chat.</p>
        {profileButton}
      </div>
      {error && (
        <div className="room-error lobby-error" role="alert" ref={notice}>
          <CircleAlert size={18} />
          {error}
        </div>
      )}
      <div className="lobby-grid">
        <section className="panel lobby-directory" aria-labelledby="public-rooms">
          <div className="lobby-heading">
            <h2 id="public-rooms">
              <Radio size={20} />
              Public rooms
            </h2>
            {rooms.length > 0 && <span className="count-pill">{rooms.length}</span>}
            <button
              className="icon-button ml-auto"
              aria-label="Refresh rooms"
              title="Refresh rooms"
              disabled={searching || busy}
              onClick={refresh}
            >
              <RefreshCw size={17} className={searching ? 'animate-spin' : ''} />
            </button>
            <button
              className="small-button lobby-jump"
              onClick={() => panel.current?.querySelector<HTMLElement>('input, .primary')?.focus()}
            >
              {saved ? <Headphones size={16} /> : <Plus size={16} />}
              {saved ? 'My room' : 'New room'}
            </button>
          </div>
          {rooms.length > 0 ? (
            <>
              {status === 'offline' && (
                <p className="lobby-hint" role="status">
                  Reconnecting. Listings may be out of date.
                </p>
              )}
              <ul className="room-list">
                {rooms.map((room) => (
                  <li key={room.invite}>
                    <div className={'room-symbol hue-' + (parseInt(room.invite[0], 16) % 4)}>
                      {room.piano ? <Piano size={25} /> : <AudioLines size={25} />}
                    </div>
                    <div className="min-w-0">
                      <h3 dir="auto">{room.title}</h3>
                      {room.piano && <span className="listing-mode">Midi fun room</span>}
                      <p>
                        <Users size={14} />
                        {room.people} {room.people === 1 ? 'person' : 'people'}
                        <span>·</span>
                        <Mic size={14} />
                        {room.speaking}/{seats} seats
                      </p>
                    </div>
                    <button
                      className="room-action join-public"
                      aria-label={'Join ' + room.title}
                      disabled={busy}
                      onClick={() => {
                        setJoining(room.invite)
                        join(room.invite)
                      }}
                    >
                      {busy && joining === room.invite ? (
                        <LoaderCircle size={16} className="animate-spin" />
                      ) : (
                        <>
                          Join
                          <ArrowRight size={15} />
                        </>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <div role="status" className="lobby-empty">
              <img src={import.meta.env.BASE_URL + 'voice.svg'} width="195" height="114" alt="" />
              {status === 'offline' ? (
                <>
                  <h3>Can’t reach the room list</h3>
                  <p>Retry or join a room with an invitation.</p>
                </>
              ) : searching ? (
                <>
                  <h3>Looking for live rooms…</h3>
                  <p>Public rooms appear here as hosts come online.</p>
                </>
              ) : (
                <>
                  <h3>No public rooms yet</h3>
                  <p>Start the first conversation. New rooms appear here automatically.</p>
                </>
              )}
            </div>
          )}
        </section>
        <section ref={panel} className="panel lobby-create" aria-labelledby="start-room">
          <RoomPanel
            key={saved && [saved.title, saved.privateRoom, saved.locked, !!saved.activeInvite].join('|')}
            saved={saved}
            busy={busy}
            temporary={temporary}
            opening={busy && !joining}
            save={save}
            open={(settings) => {
              setJoining('')
              open(settings)
            }}
          />
        </section>
      </div>
      <p className="lobby-note">
        <Globe2 size={15} />
        The host forwards voice. Public listings use open relays. Participants may see your IP address.
      </p>
    </main>
  )
}

function HostMicNotice() {
  return (
    <p className="host-mic-notice">
      <Mic size={14} /> Your mic starts on if allowed.
    </p>
  )
}

function RoomPanel({
  saved,
  busy,
  temporary,
  opening,
  save,
  open,
}: Pick<Props, 'saved' | 'busy' | 'temporary' | 'save' | 'open'> & { opening: boolean }) {
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(saved?.title ?? '')
  const [privateRoom, setPrivateRoom] = useState(saved?.privateRoom ?? false)
  const [locked, setLocked] = useState(saved?.locked ?? false)
  const [piano, setPiano] = useState(saved?.piano ?? false)
  const title = roomTitle(name)
  if (saved && !editing) {
    return (
      <>
        <div className="lobby-heading">
          <h2 id="start-room">
            <Headphones size={20} />
            My room
          </h2>
          {!saved.activeInvite && (
            <button
              className="icon-button ml-auto"
              aria-label="Edit room settings"
              title="Edit room settings"
              disabled={busy}
              onClick={() => setEditing(true)}
            >
              <Pencil size={17} />
            </button>
          )}
        </div>
        <div className="saved-room">
          <h3 dir="auto">{saved.title}</h3>
          <p>
            {saved.privateRoom ? <Lock size={15} /> : <Globe2 size={15} />}
            {saved.privateRoom ? 'Private' : 'Public'} ·{' '}
            {saved.locked ? 'Locked' : saved.privateRoom ? 'Invite only' : 'Listed when open'}
          </p>
          {saved.piano && (
            <p>
              <Piano size={15} />
              Midi fun room
            </p>
          )}
        </div>
        <p className="lobby-hint">
          {saved.activeInvite
            ? 'Return to the conversation if it’s still live. The current host manages the room.'
            : saved.locked
              ? 'Your room opens locked. Unlock it inside to let people join.'
              : temporary
                ? 'Your room settings are temporary for this visit.'
                : 'This browser remembers your room name and settings.'}
        </p>
        {!saved.activeInvite && <HostMicNotice />}
        <button className="primary" disabled={busy} onClick={() => open(saved)}>
          {opening ? <LoaderCircle size={19} className="animate-spin" /> : <AudioLines size={19} />}
          {opening ? 'Connecting…' : saved.activeInvite ? 'Rejoin room' : 'Open my room'}
        </button>
      </>
    )
  }
  return (
    <>
      <h2 id="start-room">
        <Headphones size={20} />
        {saved ? 'Room settings' : 'Start a room'}
      </h2>
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          const settings = { title, privateRoom, locked, piano }
          if (!saved) return open(settings)
          if (!title || busy) return
          if (await save(settings)) setEditing(false)
        }}
      >
        <label className="title-field" htmlFor="room-title">
          Room name{' '}
          <span>
            {!saved && 'Optional · '}
            {name.length} / {titleLimit}
          </span>
        </label>
        <input
          id="room-title"
          type="text"
          autoComplete="off"
          placeholder="What’s on your mind?"
          required={!!saved}
          value={name}
          dir="auto"
          onChange={(e) => setName(e.target.value)}
          maxLength={titleLimit}
          disabled={busy}
        />
        <RoomMode piano={piano} change={setPiano} disabled={busy} />
        <label className="visibility-switch">
          <Lock size={16} /> Private room
          <input
            type="checkbox"
            role="switch"
            checked={privateRoom}
            onChange={(e) => setPrivateRoom(e.target.checked)}
            disabled={busy}
            aria-describedby="visibility-hint"
          />
        </label>
        <p id="visibility-hint" className="lobby-hint" aria-live="polite">
          {privateRoom
            ? 'Hidden from the homepage. Anyone with your invite link can join.'
            : saved
              ? 'An unlocked public room appears on the homepage.'
              : 'Public by default. Anyone can see this room on the homepage and join.'}
        </p>

        {!saved && <HostMicNotice />}
        {saved ? (
          <>
            <label className="visibility-switch">
              <Lock size={16} /> Open locked
              <input
                type="checkbox"
                role="switch"
                checked={locked}
                disabled={busy}
                onChange={(e) => setLocked(e.target.checked)}
              />
            </label>
            <div className="saved-actions">
              <button
                type="button"
                className="room-action"
                disabled={busy}
                onClick={() => {
                  setName(saved.title)
                  setPrivateRoom(saved.privateRoom)
                  setLocked(saved.locked)
                  setPiano(saved.piano ?? false)
                  setEditing(false)
                }}
              >
                Cancel
              </button>
              <button type="submit" className="primary" disabled={busy || !title}>
                {opening ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          </>
        ) : (
          <button className="primary" disabled={busy}>
            {opening ? (
              <LoaderCircle size={19} className="animate-spin" />
            ) : privateRoom ? (
              <Lock size={17} />
            ) : (
              <Plus size={19} />
            )}
            {opening ? 'Creating…' : 'Create room'}
          </button>
        )}
      </form>
    </>
  )
}

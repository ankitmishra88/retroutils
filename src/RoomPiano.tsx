import { memo, useEffect, useRef, useLayoutEffect, useState, type PointerEvent } from 'react'
import { AudioLines, ChevronDown, ChevronLeft, ChevronRight, Piano, RotateCcw } from 'lucide-react'
import {
  keyboard,
  keyNames,
  whites,
  visibleKeys,
  pianoPosition,
  pianoWindow,
  rightEdge,
  clampOffset,
  initialOffset,
  type Keys,
} from './voice/piano'
import type { RoomSession, RoomView } from './voice/session'
import './piano.css'

export function RoomMode({
  piano,
  change,
  disabled,
}: {
  piano: boolean
  change?: (enabled: boolean) => void
  disabled?: boolean
}) {
  return (
    <div className={'room-mode' + (piano ? ' is-piano' : '')}>
      {piano ? <Piano size={16} /> : <AudioLines size={16} />}
      <span>{piano ? 'Midi fun room' : 'Chill Room'}</span>
      {change && (
        <>
          <ChevronDown size={14} />
          <select
            aria-label="Room mode"
            value={piano ? 'piano' : 'chill'}
            disabled={disabled}
            onChange={(event) => change(event.target.value === 'piano')}
          >
            <option value="chill">Chill Room</option>
            <option value="piano">Midi fun room</option>
          </select>
        </>
      )}
    </div>
  )
}

// The strip moves independently of the keys, so scrolling and microphone
// activity don't require recreating the 88 buttons on each frame.
const PianoKeys = memo(function PianoKeys({
  host,
  board,
  allowed,
  first,
  count,
}: {
  host: Keys
  board: Keys
  allowed: boolean
  first: number
  count: number
}) {
  function button(key: (typeof keyboard)[number], visible: boolean) {
    const teacher = host.includes(key.midi)
    const learner = board.includes(key.midi)
    const origin = teacher && learner ? 'both' : teacher ? 'host' : learner ? 'board' : undefined
    return (
      <button
        type="button"
        className={'piano-key ' + (key.black ? 'sharp' : 'natural')}
        data-note={key.name}
        data-player={origin}
        data-midi={key.midi}
        aria-label={key.name}
        aria-pressed={!!origin}
        disabled={!allowed}
        tabIndex={visible ? 0 : -1}
        aria-keyshortcuts={allowed ? key.shortcut : undefined}
      >
        <span>{key.name}</span>
        {allowed && key.shortcut && <kbd>{key.shortcut.toUpperCase()}</kbd>}
      </button>
    )
  }
  return whites.map((key, i) => (
    <div className="piano-pair" key={key.midi}>
      {button(key, i >= first && i < first + count)}
      {keyboard[key.index + 1]?.black &&
        button(keyboard[key.index + 1], i >= first && i < first + count - 1)}
    </div>
  ))
})

type Touch = { start: number; offset: number; time: number; dragging: boolean }
function noteAt(target: EventTarget | null) {
  const key = target instanceof Element && target.closest<HTMLButtonElement>('.piano-key')
  return key ? Number(key.dataset.midi) : undefined
}

export default function RoomPiano({
  view,
  session,
  turned,
}: {
  view: RoomView
  session: RoomSession
  turned: boolean
}) {
  const board = view.members.find((m) => m.seat === view.onBoard)
  const allowed = session.host || board?.id === view.me
  const leader = view.members[0].id
  const keys = useRef<HTMLDivElement>(null)
  const held = useRef(new Map<string, number>())
  const touches = useRef(new Map<number, Touch>())
  const releases = useRef(new Map<number, number>())
  const position = useRef(view.pianoOffset)
  position.current = view.pianoOffset
  const [count, setCount] = useState(7)
  useLayoutEffect(() => {
    const bed = keys.current!
    // clientWidth follows the keyboard's long axis even when the room is
    // turned in portrait. It also accounts for safe areas and the chat panel.
    const measure = () => setCount(visibleKeys(bed.clientWidth))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(bed)
    return () => observer.disconnect()
  }, [])
  const travel = count === whites.length ? 0 : (count * rightEdge) / (whites.length - count)
  const active = session.host
    ? [...view.boardKeys, ...view.hostKeys]
    : [...view.hostKeys, ...view.boardKeys]
  const first = pianoWindow(view.pianoOffset, count, active)
  const range = whites[first].name + ' – ' + whites[first + count - 1].name
  const offset = first * 100

  function shift(offset: number) {
    if (!allowed || !travel) return
    position.current = clampOffset(offset)
    session.scrollPiano(position.current)
  }
  function input(source: string, midi?: number) {
    if (!allowed || held.current.get(source) === midi) return
    if (midi) {
      // A short tap may still be highlighted. Release it before a repeat so
      // the audio engine and the other participants get a distinct attack.
      if (releases.current.has(midi)) {
        clearTimeout(releases.current.get(midi))
        releases.current.delete(midi)
        input('tap-' + midi)
      }
      held.current.set(source, midi)
    } else held.current.delete(source)
    session.play([...new Set(held.current.values())].sort((a, b) => a - b))
  }

  useEffect(() => {
    if (!allowed) return
    const bed = keys.current!
    function wheel(e: WheelEvent) {
      if (e.ctrlKey || (!turned && !e.shiftKey && Math.abs(e.deltaY) > Math.abs(e.deltaX))) return
      e.preventDefault()
      const delta = e.deltaX || e.deltaY
      const scale = e.deltaMode === 0 ? travel / bed.clientWidth : travel / count
      shift(position.current + delta * scale)
    }
    const release = () => {
      for (const timer of releases.current.values()) clearTimeout(timer)
      releases.current.clear()
      touches.current.clear()
      held.current.clear()
      session.play([])
    }
    function press(e: KeyboardEvent) {
      if (
        e.repeat ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.isComposing ||
        document.querySelector('dialog[open]')
      )
        return
      const target = e.target as HTMLElement
      if (target.isContentEditable || target.closest?.('input:not([type=range]),textarea,select')) return
      const key = keyboard.find((k) => k.shortcut === e.key.toLowerCase())
      if (!key) return
      e.preventDefault()
      // A shortcut outside the shared window moves the piano for the room.
      const index = whites.findIndex((k) => k.midi >= key.midi)
      const start = pianoWindow(position.current, count, [])
      if (index - Number(key.black) < start || index >= start + count)
        shift(pianoPosition(index - Math.floor(count / 2), count))
      input('key-' + e.code, key.midi)
    }
    const lift = (event: KeyboardEvent) => input('key-' + event.code)
    bed.addEventListener('wheel', wheel, { passive: false })
    window.addEventListener('keydown', press)
    window.addEventListener('keyup', lift)
    window.addEventListener('blur', release)
    document.addEventListener('visibilitychange', release)
    return () => {
      bed.removeEventListener('wheel', wheel)
      window.removeEventListener('keydown', press)
      window.removeEventListener('keyup', lift)
      window.removeEventListener('blur', release)
      document.removeEventListener('visibilitychange', release)
      release()
    }
  }, [allowed, leader, session, count, turned])

  function down(event: PointerEvent<HTMLDivElement>) {
    const midi = noteAt(event.target)
    if (!allowed || (event.pointerType !== 'touch' && event.button !== 0) || !midi) return
    event.preventDefault()
    const id = event.pointerId
    event.currentTarget.setPointerCapture(id)
    if (event.pointerType === 'touch')
      touches.current.set(id, {
        start: turned ? event.clientY : event.clientX,
        offset: position.current,
        time: performance.now(),
        dragging: false,
      })
    input('pointer-' + id, midi)
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const id = event.pointerId
    if (!allowed || !event.currentTarget.hasPointerCapture(id)) return
    const touch = touches.current.get(id)
    if (touch) {
      const pixels = touch.start - (turned ? event.clientY : event.clientX)
      if (!touch.dragging && (touches.current.size > 1 || Math.abs(pixels) < 22)) return
      touch.dragging = true
      input('pointer-' + id)
      shift(touch.offset + (pixels * travel) / event.currentTarget.clientWidth)
      return
    }
    const target = document.elementFromPoint(event.clientX, event.clientY)
    input('pointer-' + id, event.currentTarget.contains(target) ? noteAt(target) : undefined)
  }
  function tap(midi: number, duration = 100) {
    const source = 'tap-' + midi
    input(source, midi)
    releases.current.set(
      midi,
      window.setTimeout(() => {
        releases.current.delete(midi)
        input(source)
      }, duration),
    )
  }
  function up(event: PointerEvent<HTMLDivElement>) {
    const id = event.pointerId
    const touch = touches.current.get(id)
    if (touch) {
      touches.current.delete(id)
      const midi = held.current.get('pointer-' + id)
      const remaining = 85 - (performance.now() - touch.time)
      if (event.type === 'pointerup' && midi && remaining > 0) tap(midi, remaining)
    }
    input('pointer-' + id)
  }

  return (
    <section aria-label="Shared piano" className={'shared-piano' + (allowed ? ' can-play' : '')}>
      <div className="piano-heading">
        <h2>
          <Piano size={17} /> Piano
        </h2>
        <span className="piano-range">{range}</span>
        <div className="piano-legend">
          <span>Host</span>
          <span>OnBoard</span>
        </div>
      </div>
      <div className="piano-bed">
        <div
          className="piano-window"
          ref={keys}
          role="group"
          aria-label="Piano keys"
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onLostPointerCapture={(e) => {
            if (e.target === e.currentTarget) up(e)
          }}
          onPointerCancel={up}
          onClick={(e) => {
            const midi = noteAt(e.target)
            if (!e.detail && allowed && midi) tap(midi)
          }}
        >
          <div
            className="piano-strip"
            style={
              {
                transform: 'translateX(-' + offset / count + '%)',
                '--white-keys': count,
              } as React.CSSProperties
            }
          >
            <PianoKeys
              host={view.hostKeys}
              board={view.boardKeys}
              allowed={allowed}
              first={first}
              count={count}
            />
          </div>
        </div>
      </div>
      <div className="piano-navigation" hidden={!travel}>
        <button
          type="button"
          aria-label="Lower octave"
          title="Lower octave"
          disabled={!allowed || first === 0}
          onClick={() => shift(pianoPosition(first - 7, count))}
        >
          <ChevronLeft size={18} />
        </button>
        <input
          type="range"
          aria-label="Scroll piano"
          aria-valuetext={range}
          min={0}
          max={rightEdge}
          step={1}
          value={view.pianoOffset}
          disabled={!allowed || !travel}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
            e.preventDefault()
            shift(pianoPosition(first + (e.key === 'ArrowRight' ? 1 : -1), count))
          }}
          onChange={(e) => shift(e.currentTarget.valueAsNumber)}
        />
        <button
          type="button"
          aria-label="Higher octave"
          title="Higher octave"
          disabled={!allowed || first + count === whites.length}
          onClick={() => shift(pianoPosition(first + 7, count))}
        >
          <ChevronRight size={18} />
        </button>
        {allowed && (
          <button
            type="button"
            aria-label="Return to middle C"
            title="Return to middle C"
            onClick={() => shift(initialOffset)}
          >
            <RotateCcw size={13} /> C4
          </button>
        )}
      </div>
      <div className="piano-caption">
        {view.hostKeys.length || view.boardKeys.length ? (
          <>
            {view.hostKeys.length > 0 && (
              <span className="host-notes">Host · {keyNames(view.hostKeys)}</span>
            )}
            {view.boardKeys.length > 0 && (
              <span className="board-notes">OnBoard · {keyNames(view.boardKeys)}</span>
            )}
          </>
        ) : allowed ? (
          <span>
            Tap to play.{travel > 0 && ' Swipe to scroll for everyone.'}
            <span className="desktop-hint"> Play with Z–M and Q–I.</span>
          </span>
        ) : (
          <span>
            {board
              ? 'The host and OnBoard player control the piano.'
              : view.members.find((m) => m.id === view.me)?.seat !== null
                ? 'Tap OnBoard to switch seats and play.'
                : 'Take the OnBoard seat to play along.'}
          </span>
        )}
      </div>
    </section>
  )
}

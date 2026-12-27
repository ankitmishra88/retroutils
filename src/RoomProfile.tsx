import { useEffect, useRef, useState, type RefObject } from 'react'
import { Camera, LoaderCircle, Pencil, ShieldCheck, Trash2 } from 'lucide-react'
import { Avatar } from './Avatar'
import { Dialog } from './Dialog'
import type { Reply } from './types'
import {
  displayName,
  nameLimit,
  newDevice,
  photoLimit,
  photoSize,
  saveDevice,
  updateDevice,
  type Device,
} from './voice/profile'

interface Props {
  device: Device
  change: (device: Device) => void
  roleLabel?: string
  returning?: boolean
  disabled: boolean
}

export function ProfileButton({ device, change, roleLabel, returning, disabled }: Props) {
  const [editing, setEditing] = useState(false)
  return (
    <>
      <button
        type="button"
        disabled={disabled}
        aria-label="Edit profile"
        title="Edit profile"
        className={roleLabel ? 'room-self' : 'join-profile'}
        onClick={() => setEditing(true)}
      >
        <Avatar id={device.profile.avatar} profile={device.profile} />
        {roleLabel ? (
          <div>
            <strong dir="auto">{device.profile.name}</strong>
            <span>
              {roleLabel}
              {returning ? ' · Welcome back' : ''}
            </span>
          </div>
        ) : (
          <>
            <span>Join as</span>
            <strong dir="auto">{device.profile.name}</strong>
          </>
        )}
        <Pencil size={14} aria-hidden="true" />
      </button>
      {device.temporary && !roleLabel && (
        <small className="profile-temporary" role="status">
          Storage unavailable. This profile is temporary.
        </small>
      )}
      {editing && (
        <Editor
          device={device}
          inRoom={!!roleLabel}
          close={() => setEditing(false)}
          save={(next) => {
            change(next)
            setEditing(false)
          }}
        />
      )}
    </>
  )
}

function Editor({
  device,
  inRoom,
  close,
  save,
}: {
  device: Device
  inRoom: boolean
  close: () => void
  save: (next: Device) => void
}) {
  const [name, setName] = useState(device.profile.name)
  const [photo, setPhoto] = useState(device.profile.photo)
  const [image, setImage] = useState<ImageBitmap>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [forget, setForget] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const current = useRef<Worker | null>(null)
  useEffect(
    () => () => {
      current.current?.terminate()
      current.current = null
    },
    [],
  )
  useEffect(() => () => image?.close(), [image])

  function choose(source: File) {
    setBusy(true)
    setError('')
    // Use the same local image decoder as the converter, including iPhone HEIC.
    function fail() {
      setError('Could not open that photo. Try another image.')
      current.current?.terminate()
      current.current = null
      setBusy(false)
    }
    try {
      const worker = new Worker(new URL('./conversion.worker.ts', import.meta.url), { type: 'module' })
      current.current = worker
      worker.onerror = fail
      worker.onmessage = async ({ data }: { data: Reply }) => {
        if (data.kind === 'error') return fail()
        if (data.kind !== 'inspected') return
        worker.terminate()
        try {
          const bitmap = await createImageBitmap(data.input.preview)
          if (current.current !== worker) return bitmap.close()
          current.current = null
          setImage(bitmap)
          setBusy(false)
        } catch {
          fail()
        }
      }
      worker.postMessage({ kind: 'inspect', file: source })
    } catch {
      fail()
    }
  }
  function commit() {
    try {
      let thumbnail = photo
      if (image && canvas.current) {
        for (const quality of [0.86, 0.72, 0.54, 0.38]) {
          thumbnail = canvas.current.toDataURL('image/jpeg', quality)
          if (thumbnail.length <= photoLimit) break
        }
      }
      save(updateDevice(device, { profile: { avatar: device.profile.avatar, name, photo: thumbnail } }))
    } catch {
      setError('Could not save the profile. Check the name or try a different photo.')
    }
  }
  if (forget)
    return (
      <Dialog title="Reset this profile?" close={close}>
        <p className="room-copy">
          This browser will forget your saved room, name and photo and get a new ID. Rooms will see you as
          a new participant. This won’t erase messages other people have already received.
        </p>
        <div className="profile-actions">
          <button className="room-action exit-room" onClick={() => save(saveDevice(newDevice()))}>
            Reset profile
          </button>
          <button className="room-action" onClick={() => setForget(false)}>
            Cancel
          </button>
        </div>
      </Dialog>
    )
  return (
    <Dialog title="Your room profile" close={close}>
      <form
        className="profile-editor"
        onSubmit={(e) => {
          e.preventDefault()
          if (!busy && displayName(name)) commit()
        }}
      >
        <div className="profile-photo">
          {image ? (
            <Crop image={image} canvas={canvas} />
          ) : (
            <Avatar id={device.profile.avatar} profile={{ ...device.profile, photo }} />
          )}
          <div className="photo-options">
            <input
              type="file"
              hidden
              ref={file}
              aria-label="Profile photo"
              accept="image/*,.heic,.heif"
              onChange={(e) => {
                const source = e.target.files?.[0]
                e.target.value = ''
                if (source) choose(source)
              }}
            />
            <button
              type="button"
              className="room-action"
              disabled={busy}
              onClick={() => file.current?.click()}
            >
              {busy ? <LoaderCircle size={16} className="animate-spin" /> : <Camera size={17} />}
              {busy ? 'Preparing…' : photo || image ? 'Change photo' : 'Add photo'}
            </button>
            {(photo || image) && (
              <button
                type="button"
                disabled={busy}
                className="text-button"
                onClick={() => {
                  setPhoto(undefined)
                  setImage(undefined)
                  setError('')
                }}
              >
                <Trash2 size={14} /> Remove photo
              </button>
            )}
          </div>
        </div>
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <label htmlFor="profile-name">Display name</label>
        <input
          id="profile-name"
          autoComplete="off"
          dir="auto"
          value={name}
          required
          maxLength={nameLimit}
          placeholder="Your name or nickname"
          onChange={(e) => setName(e.target.value)}
        />
        <p className="profile-info">
          <ShieldCheck size={17} />
          <span>
            {device.temporary
              ? 'Storage is unavailable. Changes last for this visit only.'
              : 'Saved in this browser.'}{' '}
            People in rooms you join can see your name and photo. Your device ID stays here.
          </span>
        </p>
        <div className="profile-actions">
          {!inRoom && (
            <button type="button" className="text-button" disabled={busy} onClick={() => setForget(true)}>
              Reset profile
            </button>
          )}
          <button type="submit" className="primary" disabled={busy || !displayName(name)}>
            Save profile
          </button>
        </div>
      </form>
    </Dialog>
  )
}

function Crop({ image, canvas }: { image: ImageBitmap; canvas: RefObject<HTMLCanvasElement | null> }) {
  const [zoom, setZoom] = useState(1)
  const [center, setCenter] = useState({ x: 0.5, y: 0.5 })
  const drag = useRef<{ x: number; y: number } | null>(null)
  const side = Math.min(image.width, image.height) / zoom
  const x = Math.max(0, Math.min(image.width - side, center.x * image.width - side / 2))
  const y = Math.max(0, Math.min(image.height - side, center.y * image.height - side / 2))
  useEffect(() => {
    const ctx = canvas.current!.getContext('2d')!
    ctx.fillStyle = '#eeeaff'
    ctx.fillRect(0, 0, photoSize, photoSize)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(image, x, y, side, side, 0, 0, photoSize, photoSize)
  }, [canvas, image, x, y, side])
  useEffect(() => {
    setZoom(1)
    setCenter({ x: 0.5, y: 0.5 })
  }, [image])
  function move(dx: number, dy: number) {
    const clamp = (n: number, length: number) =>
      Math.max(side / 2, Math.min(length - side / 2, n)) / length
    setCenter({
      x: clamp(x + side * (0.5 + dx), image.width),
      y: clamp(y + side * (0.5 + dy), image.height),
    })
  }
  return (
    <div className="photo-crop">
      <canvas
        ref={canvas}
        width={photoSize}
        height={photoSize}
        tabIndex={0}
        aria-label="Photo crop. Drag or use the arrow keys to move the photo."
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { x: e.clientX, y: e.clientY }
        }}
        onPointerMove={(e) => {
          if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return
          const size = e.currentTarget.clientWidth
          move((drag.current.x - e.clientX) / size, (drag.current.y - e.clientY) / size)
          drag.current = { x: e.clientX, y: e.clientY }
        }}
        onLostPointerCapture={() => {
          drag.current = null
        }}
        onKeyDown={(e) => {
          if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return
          e.preventDefault()
          move(
            e.key === 'ArrowLeft' ? 0.05 : e.key === 'ArrowRight' ? -0.05 : 0,
            e.key === 'ArrowUp' ? 0.05 : e.key === 'ArrowDown' ? -0.05 : 0,
          )
        }}
      />
      <input
        aria-label="Photo zoom"
        type="range"
        min="1"
        max="3"
        step="0.05"
        value={zoom}
        onChange={(e) => setZoom(Number(e.target.value))}
      />
      <span>Drag to position</span>
    </div>
  )
}

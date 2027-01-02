import { makeSecret, roomId, validSecret } from '../share/channel'
import { roomTitle } from './directory'
import { nickname } from './stage'

export const profileKey = 'retroutils.voice.profile.v1'
export const nameLimit = 28
export const photoSize = 96
export const photoLimit = 12000

export interface Profile {
  name: string
  avatar: number
  photo?: string
}
// Local only. Never include these fields in a member's shared Profile.
export interface RoomSettings {
  title: string
  privateRoom: boolean
  locked: boolean
  piano?: boolean
}
export interface SavedRoom extends RoomSettings {
  activeInvite?: string
}
export interface Device {
  id: string
  profile: Profile
  room?: SavedRoom
  temporary: boolean
}

export function readRoom(value: unknown): SavedRoom | undefined {
  if (!value || typeof value !== 'object') return
  const { title, privateRoom, locked, activeInvite, piano } = value as SavedRoom
  if (!roomTitle(title) || title !== roomTitle(title)) return
  if (typeof privateRoom !== 'boolean' || typeof locked !== 'boolean') return
  if (activeInvite !== undefined && (typeof activeInvite !== 'string' || !validSecret(activeInvite)))
    return
  return { title, privateRoom, locked, activeInvite, piano: piano === true || undefined }
}

export function displayName(value: unknown) {
  if (typeof value !== 'string' || value.length > nameLimit) return ''
  const name = value
    .normalize('NFC')
    .replace(/[\p{Cc}\p{Bidi_Control}]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
  return /[^\p{Cf}\s]/u.test(name) ? name : ''
}

// Network profiles can contain only a small, square JPEG, never an external
// image URL. Check the JPEG frame size before putting it in an image element.
function validPhoto(value: unknown): value is string {
  const prefix = 'data:image/jpeg;base64,'
  if (typeof value !== 'string' || value.length > photoLimit || !value.startsWith(prefix)) return false
  try {
    const bytes = atob(value.slice(prefix.length))
    const word = (i: number) => bytes.charCodeAt(i) * 256 + bytes.charCodeAt(i + 1)
    if (word(0) !== 0xffd8 || word(bytes.length - 2) !== 0xffd9) return false
    for (let i = 2; i + 8 < bytes.length;) {
      const marker = word(i)
      if (marker === 0xffc0 || marker === 0xffc2)
        return word(i + 5) === photoSize && word(i + 7) === photoSize
      const length = word(i + 2)
      if (marker < 0xff00 || marker === 0xffda || length < 2) return false
      i += 2 + length
    }
  } catch {
    return false
  }
  return false
}

export function readProfile(value: unknown): Profile | undefined {
  if (!value || typeof value !== 'object') return
  const { name, avatar, photo } = value as Profile
  const clean = displayName(name)
  if (!clean || !Number.isInteger(avatar) || avatar < 0 || avatar > 255) return
  if (photo !== undefined && !validPhoto(photo)) return
  return { name: clean, avatar, photo }
}

export function newDevice(): Device {
  const avatar = crypto.getRandomValues(new Uint8Array(1))[0]
  return { id: makeSecret(), profile: { name: nickname(avatar), avatar }, temporary: false }
}

export function saveDevice(device: Device): Device {
  const profile = readProfile(device.profile)
  if (!profile) throw Error('Check the name and photo, then try again.')
  const record = { id: device.id, profile, room: readRoom(device.room) }
  try {
    localStorage.setItem(profileKey, JSON.stringify(record))
    return { ...record, temporary: false }
  } catch {
    return { ...record, temporary: true }
  }
}

function storedDevice(): Device | undefined {
  try {
    const stored = JSON.parse(localStorage.getItem(profileKey) ?? 'null')
    const profile = readProfile(stored?.profile)
    if (profile && typeof stored.id === 'string' && validSecret(stored.id))
      return { id: stored.id, profile, room: readRoom(stored.room), temporary: false }
  } catch {
    /* Browsing with site storage disabled is supported. */
  }
}

export function loadDevice() {
  return storedDevice() ?? saveDevice(newDevice())
}

// Merge with the latest record so a profile edit in another tab cannot undo a
// rename, and an old call cannot resurrect a profile reset in another tab.
export function updateDevice(device: Device, change: { profile: Profile } | { room: SavedRoom }) {
  const current = storedDevice()
  if (!current || current.id !== device.id) return { ...device, ...change, temporary: true }
  return saveDevice({ ...current, ...change })
}

// The browser ID stays local. Only the moderator receives the room-specific
// token. The roster uses a separate short number, never the token itself.
// Recognition is for continuity only and grants no permissions.
export async function roomToken(device: string, invite: string) {
  return (await roomId('profile/v1/' + device + '/' + invite)).slice(3)
}
export async function memberNumber(token: string) {
  if (typeof token !== 'string' || !validSecret(token)) throw Error('Invalid profile token')
  const digest = await roomId('member/v1/' + token)
  return 2 ** 32 + Number.parseInt(digest.slice(3, 15), 16)
}

import type { Peer } from 'peerjs'
import { makeSecret, roomId, validSecret } from '../share/channel'
import { peerOptions } from '../share/peer'
import { AudioRoom } from './audio'
import { sameKeys, silent, validKeys, validOffset, initialOffset, type Keys } from './piano'
import { VoiceLink, type Control, type RoomState, type VoiceConnection } from './link'
import { RelayPairing } from './relayPairing'
import { ChatLimit, chatText, type ChatMessage } from './chat'
import { PublicRoom, roomTitle, type Status } from './directory'
import {
  hostSeat,
  nickname,
  readRoster,
  roomProtocol,
  seats,
  Stage,
  validSeat,
  type Roster,
} from './stage'
import {
  memberNumber,
  readProfile,
  roomToken,
  type Device,
  type Profile,
  type RoomSettings,
  type SavedRoom,
} from './profile'
import { reserveRoom } from './roomSlot'

export interface RoomView extends Roster {
  hostKeys: Keys
  boardKeys: Keys
  pianoOffset: number
  me?: number
  title: string
  privateRoom: boolean
  listing: Status
  chat: boolean
  messages: ChatMessage[]
  link?: string
  speaking: number[]
  listening: boolean
  paused: boolean
  requesting: number | null
  warning: string
  offline: boolean
  missing: number
  transferred: boolean
  profiles: Record<number, Profile>
}

const routeError = 'Could not connect directly. Try another network or check that the room is still open.'
const pairingError = 'Room connections are temporarily unavailable. Please try again in a minute.'
// Browsers hide WebSocket handshake status codes. Give the primary service
// time to recover after a failed registration instead of retrying on each click.
let primaryRetryAfter = 0
const rejected = {
  duplicate: 'This profile is already in the room. Leave the other tab first or try again in a moment.',
  locked: 'The room is locked. Ask the host to unlock it and try again.',
  removed: 'The host removed you from this room.',
  ended: 'The host ended this room.',
}
const addressPattern = /^listener-[0-9a-f]{64}$/
function boardPlayer(roster: Roster) {
  return roster.members.find((m) => m.seat === roster.onBoard)?.id
}

export class RoomSession {
  private stage = new Stage()
  private started = Date.now()
  private publicRoom?: PublicRoom
  private messageId = 0
  private outgoing = new ChatLimit()
  private audio = new AudioRoom()
  // The room address accepts new members. A personal peer remains independent
  // of that address, so existing voice/chat links survive a moderator change.
  private entrance?: Peer
  private personal?: Peer
  private relay?: RelayPairing
  private tryingRelay = false
  private relayDials = new Set<number>()
  private useRelay = new Set<number>()
  // PeerJS clears peer.id during a signaling outage. The address used to
  // validate our own roster entry must survive that interruption.
  private personalAddress?: string
  private room = ''
  private token = ''
  private releaseTab?: () => void
  private profile: Profile
  private meshKey = makeSecret()
  private addresses: Record<number, string> = {}
  private links = new Map<number, VoiceLink>()
  private pending = new Set<VoiceLink>()
  private reservations = new Set<string>()
  private retry?: number
  private meter?: number
  private claimTimer?: number
  private track?: MediaStreamTrack
  private ended = false
  private attempt = 0
  private deadline?: number
  private micTimer?: number
  private pendingOffset?: number
  private view: RoomView = {
    hostKeys: silent,
    boardKeys: silent,
    pianoOffset: initialOffset,
    title: 'Voice Room',
    privateRoom: true,
    listing: 'connecting',
    chat: true,
    messages: [],
    members: [],
    locked: false,
    speaking: [],
    listening: true,
    paused: false,
    requesting: null,
    warning: '',
    offline: false,
    missing: 0,
    transferred: false,
    profiles: {},
  }
  private readonly secret: string
  private owned?: SavedRoom
  host: boolean

  constructor(
    invite: string | undefined,
    private device: Device,
    private update: (view: RoomView) => void,
    private finish: (message: string) => void,
    private remember: (room: SavedRoom) => void,
    options?: RoomSettings,
  ) {
    this.profile = device.profile
    this.host = invite === undefined
    if (this.host) {
      // Never publish a saved name as the default title on the public directory.
      this.view.title =
        roomTitle(options?.title) || nickname(crypto.getRandomValues(new Uint8Array(1))[0]) + ' Lounge'
      this.view.privateRoom = options?.privateRoom ?? false
      this.stage.locked = options?.locked ?? false
      if (options?.piano) this.stage.setPiano(true)
      if (!this.view.privateRoom) this.publicRoom = new PublicRoom(this.listing)
    } else if (device.room?.activeInvite === invite) {
      this.owned = device.room
    }
    this.secret = invite ?? this.publicRoom?.invite ?? makeSecret()
    const context = this.audio.context
    context.onstatechange = () => this.patch({ paused: context.state !== 'running' })
    this.resume()
  }

  // Becoming the moderator of somebody else's room never makes it ours.
  private saveOwnRoom(change: Partial<SavedRoom>) {
    if (!this.owned) return
    this.owned = { ...this.owned, ...change }
    this.remember(this.owned)
  }

  private listing = (listing: Status) => this.patch({ listing })
  private get leader() {
    return this.view.members[0]?.id
  }
  private get me() {
    return this.view.me === undefined ? undefined : this.stage.members.get(this.view.me)
  }
  private get invite() {
    return location.origin + location.pathname + '#room=' + this.secret
  }
  private patch(change: Partial<RoomView>) {
    if (this.ended) return
    const before = this.view
    this.view = { ...this.view, ...change }
    if (change.members) {
      const profiles: Record<number, Profile> = {}
      for (const { id } of change.members) {
        const profile = id === this.view.me ? this.profile : this.view.profiles[id]
        if (profile) profiles[id] = profile
      }
      this.view.profiles = profiles
      if (
        this.view.onBoard === undefined ||
        (before.members.length && this.leader !== before.members[0].id)
      ) {
        this.view.hostKeys = this.view.boardKeys = silent
        this.pendingOffset = undefined
        if (this.view.onBoard === undefined) this.view.pianoOffset = initialOffset
      } else if (before.members.length && boardPlayer(before) !== boardPlayer(this.view)) {
        this.view.boardKeys = silent
        this.pendingOffset = undefined
      }
    }
    if (this.view.hostKeys !== before.hostKeys || this.view.boardKeys !== before.boardKeys)
      this.audio.piano(this.view.hostKeys, this.view.boardKeys)
    this.update(this.view)
  }

  resume() {
    this.patch({ paused: this.audio.context.state !== 'running' })
    void this.audio.context.resume().catch(() => this.patch({ paused: true }))
  }
  listen() {
    this.resume()
    this.audio.listen(!this.view.listening)
    this.patch({ listening: !this.view.listening })
  }

  async start() {
    this.deadline = window.setTimeout(() => this.fail(pairingError), 18000)
    try {
      const release = await reserveRoom()
      if (this.ended) return release?.()
      if (!release)
        return this.fail(
          'This profile already has an active room. Leave it in the other tab or window first.',
        )
      this.releaseTab = release
    } catch {
      return this.fail(
        'Could not check for another active room. Allow site access in this browser and try again.',
      )
    }
    try {
      this.room = await roomId(`voice/v${roomProtocol}/` + this.secret)
      this.token = await roomToken(this.device.id, this.secret)
      if (this.host) this.stage.join(await memberNumber(this.token))
      if (this.ended) return
      const relay = await RelayPairing.listen(this.secret, {
        status: () => this.refreshEntrance(),
        accept: (address, entrance) => this.accepts(address, entrance),
        incoming: (conn, entrance) => this.incoming(conn, entrance),
      })
      if (this.ended) return relay.close()
      this.relay = relay
      if (this.host) await this.claim()
      else await this.join()
    } catch {
      this.fail(pairingError)
    }
  }

  private accepts(address: string, entrance: boolean) {
    if (this.ended || !this.me || !addressPattern.test(address)) return false
    if (entrance)
      return (
        this.host && !this.reservations.has(address) && !Object.values(this.addresses).includes(address)
      )
    // Only later arrivals in the authenticated roster can contact us directly.
    const members = this.view.members
    const source = members.findIndex((m) => this.addresses[m.id] === address)
    return source > members.findIndex((m) => m.id === this.view.me) && !this.links.has(members[source].id)
  }

  private incoming(conn: VoiceConnection, entrance: boolean) {
    if (!this.accepts(conn.peer, entrance)) return conn.close()
    if (entrance) this.connect(conn, 'admit')
    else {
      const member = this.view.members.find((m) => this.addresses[m.id] === conn.peer)!
      this.connect(conn, 'accept', member.id)
    }
  }

  private async join() {
    this.personalAddress = this.relay!.address
    if (Date.now() < primaryRetryAfter) return this.tryRelay()
    const { Peer } = await import('peerjs')
    if (this.ended) return
    let peer: Peer
    try {
      peer = new Peer(this.personalAddress, peerOptions)
    } catch {
      return this.tryRelay()
    }
    this.personal = peer
    peer.on('call', (call) => call.close())
    this.claimTimer = window.setTimeout(() => this.tryRelay(), 5000)
    peer.on('open', () => {
      if (this.ended || this.personal !== peer) return
      if (this.me) return this.reconcile()
      if (this.tryingRelay) return
      clearTimeout(this.deadline)
      clearTimeout(this.claimTimer)
      this.deadline = window.setTimeout(() => this.fail(routeError), 32000)
      const conn = peer.connect(this.room, { serialization: 'raw', reliable: true })
      this.connect(conn, 'enter')
      this.claimTimer = window.setTimeout(() => {
        if (!conn.open && !conn.peerConnection?.remoteDescription) this.tryRelay()
      }, 3800)
    })
    peer.on('error', (error) => {
      if (this.me || this.ended || this.personal !== peer) return
      if (!peer.open && error.type !== 'peer-unavailable') primaryRetryAfter = Date.now() + 60000
      this.tryRelay()
    })
    peer.on('disconnected', () => {
      if (this.personal === peer && !this.me) this.tryRelay()
    })
    peer.on('connection', (conn) => this.incoming(conn, false))
  }

  private tryRelay() {
    if (this.ended || this.me || this.tryingRelay) return
    this.tryingRelay = true
    clearTimeout(this.claimTimer)
    clearTimeout(this.deadline)
    this.deadline = window.setTimeout(() => this.fail(routeError), 35000)
    for (const link of this.pending) {
      this.pending.delete(link)
      link.close()
    }
    void this.relay!.dial()
      .then((result) => {
        if (this.ended || this.me) {
          if (typeof result !== 'string') result.close()
          return
        }
        if (typeof result !== 'string') return this.connect(result, 'enter')
        if (result === 'offline') return this.fail(pairingError)
        if (result === 'direct') return this.fail(routeError)
        if (!this.owned) return this.fail('Room unavailable. Check the invitation or try again shortly.')
        this.saveOwnRoom({ activeInvite: undefined })
        this.fail('The previous conversation is unavailable. You can open your saved room again.')
      })
      .catch(() => this.fail(pairingError))
  }

  // Keep the same invitation, roster and media if either service goes away.
  private refreshEntrance() {
    if (this.ended || !this.host) return
    const available = this.entrance?.open || this.relay?.canHost
    if (!available) {
      if (this.me && !this.view.offline) {
        this.patch({ offline: true })
        this.publicRoom?.hide()
      }
      return
    }
    clearTimeout(this.deadline)
    if (!this.me) {
      const roster = this.stage.snapshot()
      this.owned = {
        title: this.view.title,
        privateRoom: this.view.privateRoom,
        locked: roster.locked,
        piano: roster.onBoard !== undefined,
      }
      this.remember(this.owned)
      this.patch({ ...roster, me: roster.members[0].id, link: this.invite, offline: false })
      this.monitor()
      // Only the person opening a fresh room starts live. A reconnect or
      // change of host must preserve any deliberate mute or listener choice.
      void this.requestMic(hostSeat, true)
    } else if (this.view.offline || !this.view.link) this.patch({ offline: false, link: this.invite })
    this.list()
  }

  private async claim(delay = 800) {
    if (this.ended || !this.host || this.entrance) return
    const fallback = () => {
      if (!this.me) {
        clearTimeout(this.deadline)
        this.deadline = window.setTimeout(() => this.fail(pairingError), 9500)
      }
      this.relay?.verifyHosting()
      this.refreshEntrance()
    }
    if (Date.now() < primaryRetryAfter) return fallback()
    const { Peer } = await import('peerjs')
    if (this.ended) return
    let peer: Peer
    try {
      peer = new Peer(this.room, peerOptions)
    } catch {
      return fallback()
    }
    this.entrance = peer
    let registered = false
    this.claimTimer = window.setTimeout(fallback, 3000)
    const lost = (conflict = false) => {
      if (this.ended || this.entrance !== peer) return
      clearTimeout(this.claimTimer)
      this.entrance = undefined
      peer.destroy()
      if (!conflict) primaryRetryAfter = Date.now() + 60000
      fallback()
      // A departed host can briefly retain the original address.
      if (conflict && this.view.transferred)
        this.claimTimer = window.setTimeout(() => void this.claim(Math.min(delay * 2, 12000)), delay)
    }
    peer.on('call', (call) => call.close())
    peer.on('error', (error) => {
      if (!registered) lost(error.type === 'unavailable-id')
    })
    peer.on('disconnected', () => {
      if (this.ended || this.entrance !== peer) return
      if (!registered) return lost()
      fallback()
    })
    peer.on('close', () => lost())
    peer.on('open', () => {
      if (this.ended || this.entrance !== peer) return
      registered = true
      clearTimeout(this.claimTimer)
      this.refreshEntrance()
    })
    peer.on('connection', (conn) => {
      if (this.entrance !== peer) return conn.close()
      this.incoming(conn, true)
    })
  }

  private monitor() {
    this.meter = window.setInterval(() => {
      if (!this.host) return
      const speaking = this.audio.speaking()
      if (speaking.join(',') === this.view.speaking.join(',')) return
      this.patch({ speaking })
      for (const link of this.links.values())
        if (link.connected) link.send({ type: 'active', ids: speaking })
    }, 100)
    this.retry = window.setInterval(() => {
      for (const peer of [this.personal, this.entrance]) {
        if (!peer?.disconnected || peer.destroyed) continue
        try {
          peer.reconnect()
        } catch {
          /* Keep existing direct connections alive. */
        }
      }
      this.reconcile()
    }, 3000)
  }

  private connect(conn: VoiceConnection, mode: 'admit' | 'enter' | 'accept' | 'dial', known?: number) {
    if (this.ended || !conn.reliable || conn.serialization !== 'raw') return conn.close()
    const inbound = mode === 'admit' || mode === 'accept'
    const initial = mode === 'admit' || mode === 'enter'
    let id = known
    let recognized: number | undefined
    let joined = false
    const limit = new ChatLimit()
    const profileLimit = new ChatLimit()
    const link = new VoiceLink(conn, inbound, initial ? this.secret : this.meshKey, {
      token: mode === 'enter' ? this.token : undefined,
      message: async (event) => {
        if (this.ended) return
        if (inbound && !joined) {
          if (event.type !== 'join' || event.version !== roomProtocol) return link.close()
          if (mode === 'admit' && this.stage.locked) return link.depart('locked')
          if (mode === 'admit' && event.token !== undefined) {
            recognized = await memberNumber(event.token)
            if (this.stage.members.has(recognized)) return link.depart('duplicate')
          }
          joined = true
          void link.offer().catch(link.close)
          return
        }
        if (id === undefined) {
          if (mode !== 'enter') return link.close()
          if (event.type === 'closed') return this.closed(event)
          if (event.type !== 'roster') return link.close()
          id = event.roster.members[0].id
          this.links.set(id, link)
          this.pending.delete(link)
          this.acceptRoster(event)
          this.linkReady(id, link)
          return
        }
        if (this.links.get(id) !== link) return
        if (event.type === 'profile') {
          if (!profileLimit.allow()) return
          const profile = readProfile(event.profile)
          if (profile) this.showProfile(id, profile)
        } else if (event.type === 'say') {
          const text = chatText(event.text)
          if (text && limit.allow()) this.deliver(id, text)
        } else if (event.type === 'left') link.close()
        else if (this.host) this.fromGuest(id, event, link)
        else if (id === this.leader) this.fromLeader(event)
      },
      ready: () => {
        if (this.ended) return
        if (mode === 'admit') {
          if (this.stage.locked) return link.depart('locked')
          if (recognized !== undefined && this.stage.members.has(recognized))
            return link.depart('duplicate')
          id = this.stage.join(recognized).id
          this.links.set(id, link)
          this.pending.delete(link)
          this.reservations.delete(conn.peer)
          this.addresses[id] = conn.peer
          this.publish()
        }
        if (id !== undefined) this.linkReady(id, link)
      },
      left: () => {
        const pending = this.pending.delete(link)
        if (mode === 'admit') this.reservations.delete(conn.peer)
        if (this.ended) return
        if (id === undefined) {
          if (mode === 'enter' && pending) {
            if (this.tryingRelay) this.fail(routeError)
            else this.tryRelay()
          }
          return
        }
        if (this.links.get(id) !== link) return
        this.links.delete(id)
        this.audio.remove(id)
        if (this.host) this.drop(id)
        else if (id === this.leader) this.succeed()
        else this.count()
      },
    })
    if (mode === 'admit') this.reservations.add(conn.peer)
    if (id === undefined) this.pending.add(link)
    else this.links.set(id, link)
    return link
  }

  private linkReady(id: number, link: VoiceLink) {
    if (this.links.get(id) !== link) return
    link.send({ type: 'profile', profile: this.profile })
    this.routeAudio(id, link)
    if (!this.host && id === this.leader) link.send({ type: 'sync' })
    this.count()
  }

  private showProfile(id: number, profile: Profile) {
    this.patch({
      profiles: { ...this.view.profiles, [id]: profile },
      messages: this.view.messages.map((m) => (m.sender === id ? { ...m, profile } : m)),
    })
  }
  changeProfile(profile: Profile) {
    if (this.ended || !this.me) return
    this.profile = profile
    this.showProfile(this.me.id, profile)
    // Send thumbnails once on connect or edit, never inside repeated seat updates.
    for (const link of this.links.values()) if (link.connected) link.send({ type: 'profile', profile })
  }

  // Guest-to-guest links carry chat and provide a standby path for handoff.
  // Never send microphone audio to another guest or play a standby track.
  private routeAudio(id: number, link: VoiceLink) {
    if (!link.connected || (!this.host && id !== this.leader)) return
    const member = this.stage.members.get(id)
    const track = link.incomingAudio
    if (!track || !member) return
    if (this.host) {
      this.audio.input(id, track, member.seat !== null && !member.muted)
      this.forward(id, link)
    } else {
      // The host can mix other voices even without enabling their own mic.
      this.audio.input(id, track, true)
      if (this.me?.seat != null && !this.me.muted) this.microphone(this.track ?? null)
    }
  }

  private forward(id: number, link: VoiceLink) {
    const audible = this.view.members.some((m) => m.id !== id && m.seat !== null && !m.muted)
    void link.sendAudio(audible ? this.audio.output(id) : null).catch(link.close)
  }

  private count() {
    const missing = this.view.members.filter(
      (m) => m.id !== this.view.me && !this.links.get(m.id)?.connected,
    ).length
    if (missing !== this.view.missing) this.patch({ missing })
  }

  private reconcile() {
    if (!this.me || this.ended) return
    const peer = this.personal
    for (const member of this.view.members) {
      const id = member.id
      if (id === this.view.me) break
      const address = this.addresses[id]
      if (this.links.has(id) || this.relayDials.has(id) || !address) continue
      if (peer?.open && !this.useRelay.has(id)) {
        const conn = peer.connect(address, { serialization: 'raw', reliable: true })
        const link = this.connect(conn, 'dial', id)
        window.setTimeout(() => {
          if (
            this.ended ||
            !link ||
            this.links.get(id) !== link ||
            conn.open ||
            conn.peerConnection?.remoteDescription
          )
            return
          this.useRelay.add(id)
          link.close()
          this.reconcile()
        }, 3500)
      } else if (this.relay?.online) {
        this.relayDials.add(id)
        void this.relay
          .dial(address)
          .then((result) => {
            if (typeof result === 'string') {
              this.useRelay.delete(id)
              return
            }
            if (this.ended || this.links.has(id) || this.addresses[id] !== address) return result.close()
            this.connect(result, 'dial', id)
          })
          .finally(() => this.relayDials.delete(id))
      }
    }
    this.count()
  }

  private list() {
    if (!this.host || !this.publicRoom || this.ended) return
    if (this.view.locked) return this.publicRoom.hide()
    if (this.view.offline) return
    this.publicRoom.update({
      title: this.view.title,
      started: this.started,
      people: this.view.members.length,
      speaking: this.view.members.filter((m) => m.seat !== null).length,
      piano: this.view.onBoard !== undefined,
    })
  }

  private stateFor(id: number, roster: Roster): RoomState {
    // Existing v4 tabs require the host at the top. Carry a new placement
    // separately so an older tab can stay connected while the host moves.
    const [host, ...guests] = roster.members
    const moved = host.seat !== hostSeat
    return {
      type: 'roster',
      roster: moved ? { ...roster, members: [{ ...host, seat: hostSeat }, ...guests] } : roster,
      hostPosition: moved ? host.seat : undefined,
      hostKeys: this.view.hostKeys,
      boardKeys: this.view.boardKeys,
      pianoOffset: this.view.pianoOffset,
      me: id,
      title: this.view.title,
      privateRoom: this.view.privateRoom,
      started: this.started,
      addresses: { ...this.addresses },
      meshKey: this.meshKey,
      listingKey: id === roster.members[1]?.id ? this.publicRoom?.successorKey() : undefined,
      recent: id === roster.members[1]?.id ? this.stage.recent() : undefined,
    }
  }
  private publish() {
    const roster = this.stage.snapshot()
    // Keep an invitation only while other people could keep this call alive.
    const activeInvite = roster.members.length > 1 ? this.secret : undefined
    if (this.owned && this.owned.activeInvite !== activeInvite) this.saveOwnRoom({ activeInvite })
    this.patch(roster)
    this.count()
    this.list()
    for (const [id, link] of this.links) {
      if (!link.connected) continue
      this.forward(id, link)
      link.send(this.stateFor(id, roster))
    }
  }
  private acceptRoster(state: RoomState) {
    if (state.hostPosition !== undefined) state.roster.members[0].seat = state.hostPosition
    const roster = readRoster(state.roster, state.me)
    if (
      !roster.members.length ||
      roster.members[0].id === state.me ||
      (this.me && state.me !== this.view.me) ||
      typeof state.privateRoom !== 'boolean' ||
      !Number.isSafeInteger(state.started) ||
      typeof state.meshKey !== 'string' ||
      !validSecret(state.meshKey)
    )
      throw Error()
    const addresses: Record<number, string> = {}
    const used = new Set<string>()
    for (const m of roster.members) {
      const address = state.addresses[m.id]
      if (m === roster.members[0] && address === undefined) continue
      if (typeof address !== 'string' || !addressPattern.test(address) || used.has(address)) throw Error()
      addresses[m.id] = address
      used.add(address)
    }
    if (addresses[state.me] !== this.personalAddress) throw Error()
    if (
      this.me &&
      (this.view.privateRoom !== state.privateRoom ||
        state.meshKey !== this.meshKey ||
        this.leader !== roster.members[0].id)
    )
      throw Error()
    const backup =
      state.privateRoom || !state.listingKey
        ? undefined
        : (this.publicRoom ?? PublicRoom.restore(this.secret, state.listingKey, this.listing))
    if (!this.me) {
      clearTimeout(this.deadline)
      clearTimeout(this.claimTimer)
      this.monitor()
    }
    this.addresses = addresses
    this.meshKey = state.meshKey
    this.publicRoom = backup
    this.started = state.started
    const before = this.me?.seat
    const first = !this.me
    this.stage.adopt(roster, state.recent)
    for (const [id, link] of this.links)
      if (!this.stage.members.has(id)) {
        this.links.delete(id)
        this.audio.remove(id)
        link.close()
      }
    this.patch({
      ...roster,
      // New listeners see held keys immediately. Existing players have an
      // ordered key stream and must not be rewound by a concurrent seat update.
      ...(first
        ? {
            hostKeys: validKeys(state.hostKeys) ? state.hostKeys : silent,
            pianoOffset: validOffset(state.pianoOffset) ? state.pianoOffset : initialOffset,
            boardKeys:
              boardPlayer(roster) !== undefined && validKeys(state.boardKeys) ? state.boardKeys : silent,
          }
        : {}),
      me: state.me,
      title: roomTitle(state.title) || 'Voice Room',
      privateRoom: state.privateRoom,
    })
    const me = this.me!
    if (me.seat !== null && before == null) {
      if (this.view.requesting !== me.seat) return this.stand()
      if (me.seat === roster.onBoard && me.muted) this.release()
      else if (this.track) this.activate()
      else return this.stand()
    } else if (before != null && me.seat === null) this.release()
    this.reconcile()
  }

  private drop(id: number) {
    this.stage.members.delete(id)
    delete this.addresses[id]
    this.publish()
  }

  // The admission order is the same in every replicated roster. Removing
  // the first entry elects the next moderator without any public vote.
  private succeed() {
    const previous = this.leader
    const me = this.me
    if (!me || previous === undefined) return this.fail(routeError)
    this.stage.leaveHost()
    delete this.addresses[previous]
    const roster = this.stage.snapshot()
    this.host = roster.members[0]?.id === me.id
    this.patch({ ...roster, transferred: true, offline: this.host, speaking: [] })
    for (const [id, link] of this.links) this.routeAudio(id, link)
    if (this.host) {
      this.publish()
      void this.claim()
    } else {
      const next = this.links.get(this.leader)
      if (next?.connected) next.send({ type: 'sync' })
      this.reconcile()
    }
    if (this.view.requesting !== null) this.release('The host changed. Choose your seat again.')
  }

  private closed(event: Extract<Control, { type: 'closed' }>) {
    if (event.reason === 'ended') this.saveOwnRoom({ activeInvite: undefined })
    this.fail(rejected[event.reason] || 'The room is closed.')
  }
  private fromLeader(event: Control) {
    switch (event.type) {
      case 'piano-scroll':
        if (this.view.onBoard === undefined || !validOffset(event.offset)) return
        // The host orders both players' gestures. During a local drag, ignore
        // echoes of older positions until the last requested one comes back.
        if (this.pendingOffset !== undefined && event.offset !== this.pendingOffset) return
        this.pendingOffset = undefined
        if (this.view.pianoOffset !== event.offset) this.patch({ pianoOffset: event.offset })
        return
      case 'keys':
        if (this.view.onBoard === undefined || !validKeys(event.held)) return
        if (event.board) {
          if (boardPlayer(this.view) !== undefined && this.me?.seat !== this.view.onBoard)
            this.patch({ boardKeys: event.held })
        } else this.patch({ hostKeys: event.held })
        return
      case 'closed':
        return this.closed(event)
      case 'roster':
        return this.acceptRoster(event)
      case 'active':
        if (Array.isArray(event.ids) && event.ids.length <= seats)
          this.patch({
            speaking: event.ids.filter((id) => {
              const member = this.stage.members.get(id)
              return member && member.seat !== null && !member.muted
            }),
          })
        return
      case 'busy':
        if (this.me && this.me.seat !== null)
          return this.patch({ warning: 'That seat is no longer available. You kept your seat.' })
        return this.release('Another speaker took that seat. Pick an empty seat.')
    }
  }
  private fromGuest(id: number, event: Control, link: VoiceLink) {
    const member = this.stage.members.get(id)
    if (!member) return
    switch (event.type) {
      case 'piano-scroll':
        if (this.stage.canPlay(id) && validOffset(event.offset)) this.relayOffset(event.offset)
        return
      case 'keys':
        // The sender's authenticated link and the current seat decide the role.
        // A guest cannot send notes as the host or another participant.
        if (this.stage.canPlay(id) && validKeys(event.held)) this.relayKeys(true, event.held, id)
        return
      case 'sync':
        link.send(this.stateFor(id, this.stage.snapshot()))
        return link.send({ type: 'active', ids: this.view.speaking })
      case 'take':
        if ((event.board === true) !== (event.seat === this.stage.onBoard))
          return link.send({ type: 'busy' })
        if (event.from !== undefined) {
          if (!this.stage.move(member, event.from, event.seat)) return link.send({ type: 'busy' })
        } else if (!this.stage.take(member, event.seat)) return link.send({ type: 'busy' })
        break
      case 'stand':
        this.stage.stand(member)
        break
      case 'mute':
        if (member.seat === null || typeof event.muted !== 'boolean') return
        member.muted = event.muted
        break
      default:
        return
    }
    this.audio.allow(id, member.seat !== null && !member.muted)
    this.publish()
  }

  setPiano(enabled: boolean) {
    if (!this.host || this.ended || !this.me || enabled === (this.view.onBoard !== undefined)) return
    this.stage.setPiano(enabled)
    this.saveOwnRoom({ piano: enabled })
    this.publish()
  }

  scrollPiano(offset: number) {
    if (
      this.ended ||
      !this.me ||
      !this.stage.canPlay(this.me.id) ||
      !validOffset(offset) ||
      offset === this.view.pianoOffset
    )
      return
    if (this.host) this.relayOffset(offset)
    else {
      this.pendingOffset = offset
      this.patch({ pianoOffset: offset })
      this.links.get(this.leader)?.send({ type: 'piano-scroll', offset })
    }
  }
  private relayOffset(offset: number) {
    if (offset !== this.view.pianoOffset) this.patch({ pianoOffset: offset })
    for (const link of this.links.values())
      if (link.connected) link.send({ type: 'piano-scroll', offset })
  }

  play(held: Keys) {
    if (this.ended || !this.me || !this.stage.canPlay(this.me.id) || !validKeys(held)) return
    if (this.audio.context.state !== 'running' && held.length) this.resume()
    if (this.host) this.relayKeys(false, held)
    else if (!sameKeys(held, this.view.boardKeys)) {
      this.patch({ boardKeys: held })
      this.links.get(this.leader)?.send({ type: 'keys', held })
    }
  }

  private relayKeys(board: boolean, held: Keys, source?: number) {
    if (sameKeys(held, board ? this.view.boardKeys : this.view.hostKeys)) return
    this.patch(board ? { boardKeys: held } : { hostKeys: held })
    for (const [id, link] of this.links)
      if (link.connected && id !== source) link.send({ type: 'keys', held, board })
  }

  sendMessage(input: string) {
    const text = chatText(input)
    if (!text || !this.me || this.ended || !this.outgoing.allow()) return false
    this.deliver(this.me.id, text)
    for (const link of this.links.values()) if (link.connected) link.send({ type: 'say', text })
    return true
  }
  private deliver(sender: number, text: string) {
    const message = {
      id: ++this.messageId,
      sender,
      profile: this.view.profiles[sender],
      text,
      received: Date.now(),
    }
    this.patch({ messages: [...this.view.messages.slice(-149), message] })
  }

  switchSeat(from: number, seat: number) {
    if (!this.me || this.ended || this.me.seat !== from || this.view.requesting !== null) return
    if (!validSeat(seat) && !(this.host && seat === hostSeat)) return
    this.patch({ warning: '' })
    if (this.host) {
      if (this.stage.move(this.me, from, seat)) this.publish()
      else this.patch({ warning: 'That seat is no longer available. You kept your seat.' })
    } else
      this.links.get(this.leader)?.send({ type: 'take', from, seat, board: seat === this.view.onBoard })
  }
  take(seat: number) {
    if (
      !this.me ||
      this.ended ||
      (!validSeat(seat) && !(this.host && seat === hostSeat)) ||
      this.me.seat !== null ||
      this.view.requesting !== null
    )
      return
    this.resume()
    if (this.host) {
      if (!this.stage.take(this.me, seat)) return
      this.publish()
      if (seat !== this.view.onBoard) return this.requestMic(seat, true)
      return
    }
    if (seat === this.view.onBoard) {
      this.patch({ requesting: seat, warning: '' })
      this.requestSeat(seat, true)
      return
    }
    return this.requestMic(seat, false)
  }
  private requestSeat(seat: number, board: boolean) {
    this.micTimer = window.setTimeout(() => this.stand('Seat request timed out. Try again.'), 10000)
    this.links.get(this.leader)?.send({ type: 'take', seat, board })
  }
  private async requestMic(seat: number, alreadySeated: boolean) {
    const token = ++this.attempt
    this.patch({ requesting: seat, warning: '' })
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      })
      if (this.ended || token !== this.attempt) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      const track = stream.getAudioTracks()[0]
      this.track = track
      track.enabled = false
      track.onended = () => this.stand('Your microphone disconnected. Take a seat to reconnect.')
      if (alreadySeated) {
        if (this.me?.seat !== seat) return this.release()
        this.activate()
        if (this.host) {
          this.me.muted = false
          this.publish()
        } else this.links.get(this.leader)?.send({ type: 'mute', muted: false })
      } else {
        this.requestSeat(seat, false)
      }
    } catch (error) {
      if (token !== this.attempt || this.ended) return
      const message =
        error instanceof DOMException && error.name === 'NotAllowedError'
          ? 'Microphone access is blocked. Allow it in your browser to speak. You can still listen.'
          : 'No microphone is available. Check your audio device and try again.'
      if (alreadySeated) this.release(message)
      else this.stand(message)
    }
  }
  private microphone(track: MediaStreamTrack | null) {
    if (this.host) return
    const host = this.links.get(this.leader)
    if (host?.connected) void host.sendAudio(track).catch(host.close)
  }
  private activate() {
    clearTimeout(this.micTimer)
    this.track!.enabled = true
    this.audio.input(this.me!.id, this.track!, true, true)
    this.microphone(this.track!)
    this.patch({ requesting: null })
  }
  private release(warning = '') {
    this.attempt++
    clearTimeout(this.micTimer)
    if (this.track) {
      this.track.onended = null
      this.track.stop()
      this.track = undefined
      if (this.view.me !== undefined) this.audio.remove(this.view.me)
      if (!this.ended) this.microphone(null)
    }
    this.patch({ requesting: null, warning })
  }
  stand(warning = '') {
    this.release(warning)
    if (this.host && this.me) {
      this.stage.stand(this.me)
      this.publish()
    } else this.links.get(this.leader)?.send({ type: 'stand' })
  }
  mute() {
    if (!this.me || this.me.seat === null || this.view.requesting !== null) return
    if (!this.track) return void this.requestMic(this.me.seat, true)
    const muted = this.track.enabled
    this.track.enabled = !muted
    this.audio.allow(this.me.id, !muted)
    this.microphone(muted ? null : this.track)
    if (this.host) {
      this.me.muted = muted
      this.publish()
    } else this.links.get(this.leader)?.send({ type: 'mute', muted })
  }
  rename(value: string) {
    if (this.ended || !this.host || !this.me) return false
    const title = roomTitle(value)
    if (!title || title === this.view.title) return false
    this.saveOwnRoom({ title })
    this.patch({ title })
    this.publish()
    return true
  }
  lock() {
    if (!this.host) return
    this.stage.locked = !this.stage.locked
    this.saveOwnRoom({ locked: this.stage.locked })
    this.publish()
  }
  remove(id: number) {
    if (!this.host || id === this.view.me) return
    const link = this.links.get(id)
    this.links.delete(id)
    this.audio.remove(id)
    link?.depart('removed')
    this.drop(id)
  }
  private fail(message: string) {
    if (this.ended) return
    this.stop()
    this.finish(message)
  }
  stop(endForEveryone = false) {
    if (this.ended) return
    if (endForEveryone && this.host && this.owned?.activeInvite)
      this.saveOwnRoom({ activeInvite: undefined })
    this.ended = true
    this.releaseTab?.()
    clearInterval(this.meter)
    clearInterval(this.retry)
    clearTimeout(this.deadline)
    clearTimeout(this.claimTimer)
    this.release()
    this.relay?.close()
    this.audio.close()
    if (this.host) this.publicRoom?.hide(endForEveryone || this.stage.members.size <= 1)
    for (const link of this.pending) link.close()
    for (const link of this.links.values()) link.depart(this.host && endForEveryone ? 'ended' : undefined)
    const peers = [this.personal, this.entrance]
    for (const peer of peers) peer?.disconnect()
    window.setTimeout(() => {
      for (const peer of peers) peer?.destroy()
    }, 500)
  }
}

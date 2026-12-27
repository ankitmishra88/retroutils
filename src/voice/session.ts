import type { Peer, DataConnection } from 'peerjs'
import { makeSecret, roomId } from '../share/channel'
import { peerOptions } from '../share/peer'
import { AudioRoom } from './audio'
import { VoiceLink, type Control } from './link'
import { ChatLimit, chatText, type ChatMessage } from './chat'
import { PublicRoom, roomTitle, type Status } from './directory'
import { nickname, readRoster, Stage, validSeat, type Member, type Roster } from './stage'

export interface RoomView extends Roster {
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
}
const routeError =
  'Could not connect directly. Try another browser or network and check that the host is still online.'
const pairingError = 'Could not reach the pairing service. Check your connection and try again.'
const roomClosed = 'The host left or the connection was lost. This room is closed.'
const rejected = {
  locked: 'The room is locked. Ask the host to unlock it and try again.',
  removed: 'The host removed you from this room.',
  ended: 'The host ended this room.',
}

export class RoomSession {
  private stage = new Stage()
  private readonly started = Date.now()
  private publicRoom?: PublicRoom
  private messageId = 0
  private outgoing = new ChatLimit()
  private writers = new Map<VoiceLink, ChatLimit>()
  private me?: Member
  private audio: AudioRoom
  private peer?: Peer
  private guests = new Map<VoiceLink, Member>()
  private connections = new Set<VoiceLink>()
  private hostLink?: VoiceLink
  private track?: MediaStreamTrack
  private ended = false
  private ready = false
  private attempt = 0
  private deadline?: number
  private meter?: number
  private micTimer?: number
  private view: RoomView = {
    title: 'Voice Room',
    privateRoom: true,
    listing: 'connecting',
    chat: false,
    messages: [],
    members: [],
    locked: false,
    speaking: [],
    listening: true,
    paused: false,
    requesting: null,
    warning: '',
    offline: false,
  }
  private readonly secret: string
  readonly host: boolean

  constructor(
    invite: string | undefined,
    private update: (view: RoomView) => void,
    private finish: (message: string) => void,
    options?: { title: string; privateRoom: boolean },
  ) {
    this.host = invite === undefined
    if (this.host) {
      this.me = this.stage.join()
      this.view.title = roomTitle(options?.title) || nickname(this.me.id) + '’s room'
      this.view.privateRoom = options?.privateRoom ?? false
      this.view.chat = true
      if (!this.view.privateRoom) this.publicRoom = new PublicRoom((listing) => this.patch({ listing }))
    }
    this.secret = invite ?? this.publicRoom?.invite ?? makeSecret()
    this.audio = new AudioRoom(this.me?.id)
    const context = this.audio.context
    context.onstatechange = () => this.patch({ paused: context.state !== 'running' })
    this.resume()
  }

  private patch(change: Partial<RoomView>) {
    if (this.ended) return
    this.view = { ...this.view, ...change }
    this.update(this.view)
  }
  resume() {
    this.patch({ paused: this.audio.context.state !== 'running' })
    void this.audio.context.resume().catch(() => this.patch({ paused: true }))
  }
  listen() {
    this.resume()
    const listening = !this.view.listening
    this.audio.listen(listening)
    this.patch({ listening })
  }

  async start() {
    this.deadline = window.setTimeout(() => this.fail(pairingError), 18_000)
    try {
      const [room, { Peer }] = await Promise.all([roomId('voice/v1/' + this.secret), import('peerjs')])
      if (this.ended) return
      const peer = new Peer(this.host ? room : 'listener-' + makeSecret(), peerOptions)
      this.peer = peer
      peer.on('call', (call) => call.close())
      peer.on('error', (error) => {
        if (!this.ready)
          this.fail(
            error.type === 'peer-unavailable'
              ? 'Room unavailable. Check the invite or ask the host to start a new room.'
              : pairingError,
          )
        else if (this.host && peer.disconnected) this.offline()
      })
      peer.on('disconnected', () => {
        if (!this.ready) this.fail(pairingError)
        else if (this.host) this.offline()
      })
      peer.on('connection', (conn) => {
        if (!this.host || this.ended || !this.ready || !conn.reliable || conn.serialization !== 'raw')
          return conn.close()
        this.connect(conn)
      })
      peer.on('open', () => {
        if (this.ended) return
        clearTimeout(this.deadline)
        if (this.host) {
          this.ready = true
          this.patch({
            me: this.me!.id,
            link: location.origin + location.pathname + '#room=' + this.secret,
            offline: false,
            ...this.stage.snapshot(),
          })
          this.list()
          this.meter = window.setInterval(() => this.levels(), 100)
        } else {
          this.deadline = window.setTimeout(() => this.fail(routeError), 32_000)
          this.hostLink = this.connect(peer.connect(room, { serialization: 'raw', reliable: true }))
        }
      })
    } catch {
      this.fail(pairingError)
    }
  }

  private connect(conn: DataConnection) {
    let member: Member | undefined
    const link = new VoiceLink(conn, this.host, this.secret, {
      message: (event) => {
        if (!this.host) return this.fromHost(event)
        if (!member) {
          if (event.type !== 'join') return link.close()
          if (this.stage.locked) return link.reject('locked')
          member = this.stage.join()
          if (event.chat === true) this.writers.set(link, new ChatLimit())
          void link.offer(this.audio.output(member.id)).catch(link.close)
        } else if (this.guests.has(link)) this.fromGuest(event, link, member)
      },
      audio: (track) => {
        // Guests hear the combined room. New guest inputs stay gated at the
        // host until the seat has been granted by the authoritative roster.
        if (this.ended) return
        if (this.host && member) this.audio.input(member.id, track, member.seat !== null && !member.muted)
        else if (!this.host) this.audio.input(-1, track, true)
      },
      ready: () => {
        if (this.ended) return
        if (this.host && member) {
          if (this.stage.locked) return link.reject('locked')
          this.audio.admit(member.id)
          this.guests.set(link, member)
          this.publish()
          link.send({ type: 'active', ids: this.view.speaking })
        }
      },
      left: () => {
        this.connections.delete(link)
        this.writers.delete(link)
        if (this.ended) return
        if (!this.host) return this.fail(this.ready ? roomClosed : routeError)
        if (member && this.stage.members.get(member.id) === member) {
          this.audio.remove(member.id)
          this.stage.members.delete(member.id)
          if (this.guests.delete(link)) this.publish()
        }
      },
    })
    this.connections.add(link)
    return link
  }

  private offline() {
    this.publicRoom?.hide()
    this.patch({ offline: true })
  }

  private list() {
    if (!this.publicRoom || this.ended || this.view.offline) return
    if (this.view.locked) return this.publicRoom.hide()
    this.publicRoom.update({
      title: this.view.title,
      started: this.started,
      people: this.view.members.length,
      speaking: this.view.members.filter((m) => m.seat !== null).length,
    })
  }

  private publish() {
    const visible = new Set([this.me!.id, ...Array.from(this.guests.values(), (guest) => guest.id)])
    const roster = this.stage.snapshot()
    roster.members = roster.members.filter((m) => visible.has(m.id))
    this.patch(roster)
    this.list()
    for (const [link, member] of this.guests)
      link.send({
        type: 'roster',
        roster,
        me: member.id,
        title: this.view.title,
        privateRoom: this.view.privateRoom,
        chat: true,
      })
  }

  private levels() {
    const ids = this.audio.speaking()
    if (ids.join(',') === this.view.speaking.join(',')) return
    this.patch({ speaking: ids })
    for (const link of this.guests.keys()) link.send({ type: 'active', ids })
  }

  sendMessage(input: string) {
    const text = chatText(input)
    if (!text || !this.ready || this.ended || !this.me || !this.view.chat || !this.outgoing.allow())
      return false
    if (this.host) this.deliver(this.me.id, text)
    else this.hostLink?.send({ type: 'say', text })
    return true
  }

  private deliver(sender: number, text: string) {
    const message = { id: ++this.messageId, sender, text, received: Date.now() }
    this.patch({ messages: [...this.view.messages.slice(-149), message] })
    if (this.host)
      for (const link of this.guests.keys()) {
        if (this.writers.has(link)) link.send({ type: 'chat', sender, text })
      }
  }

  private fromGuest(event: Control, link: VoiceLink, member: Member) {
    switch (event.type) {
      case 'say': {
        const text = chatText(event.text)
        if (text && this.writers.get(link)?.allow()) this.deliver(member.id, text)
        return
      }
      case 'take':
        if (!this.stage.take(member, event.seat)) return link.send({ type: 'busy' })
        break
      case 'stand':
        this.stage.stand(member)
        break
      case 'mute':
        if (member.seat === null || typeof event.muted !== 'boolean') return
        member.muted = event.muted
        break
      default:
        return link.close()
    }
    this.audio.allow(member.id, !member.muted && member.seat !== null)
    this.publish()
  }

  private fromHost(event: Control) {
    switch (event.type) {
      case 'chat': {
        const text = chatText(event.text)
        if (text && this.view.members.some((m) => m.id === event.sender)) this.deliver(event.sender, text)
        return
      }
      case 'closed':
        return this.fail(rejected[event.reason] || roomClosed)
      case 'roster': {
        const roster = readRoster(event.roster, event.me)
        const me = roster.members.find((m) => m.id === event.me)!
        if (!this.ready) {
          this.ready = true
          clearTimeout(this.deadline)
          this.peer?.disconnect()
        }
        const wasSeated = this.me?.seat != null
        this.me = me
        this.patch({
          ...roster,
          me: me.id,
          title: roomTitle(event.title) || 'Voice Room',
          privateRoom: event.privateRoom !== false,
          chat: event.chat === true,
        })
        if (me.seat !== null && !wasSeated) {
          if (this.view.requesting !== me.seat || !this.track) return this.stand()
          clearTimeout(this.micTimer)
          this.track.enabled = true
          void this.hostLink!.microphone(this.track).catch(() =>
            this.stand('Could not start this microphone. Try another device.'),
          )
          this.patch({ requesting: null })
        } else if (wasSeated && me.seat === null) this.release()
        return
      }
      case 'active':
        if (Array.isArray(event.ids) && event.ids.every(Number.isSafeInteger))
          this.patch({ speaking: event.ids })
        return
      case 'busy':
        this.release('Another speaker took that seat. Pick an empty seat.')
        return
      default:
        throw Error()
    }
  }

  async take(seat: number) {
    if (
      !this.me ||
      this.ended ||
      !validSeat(seat) ||
      this.me.seat !== null ||
      this.view.requesting !== null
    )
      return
    this.resume()
    const token = ++this.attempt
    this.patch({ requesting: seat, warning: '' })
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      })
      if (this.ended || token !== this.attempt) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      const track = stream.getAudioTracks()[0]
      this.track = track
      track.enabled = false
      track.onended = () => this.stand('Your microphone disconnected. Take a seat to reconnect.')
      if (this.host) {
        if (!this.stage.take(this.me, seat))
          return this.release('That seat is already taken. Pick an empty seat.')
        track.enabled = true
        this.audio.input(this.me.id, track, true)
        this.patch({ requesting: null })
        this.publish()
      } else {
        this.micTimer = window.setTimeout(() => this.stand('Seat request timed out. Try again.'), 10_000)
        this.hostLink!.send({ type: 'take', seat })
      }
    } catch (error) {
      if (token !== this.attempt || this.ended) return
      this.stand(
        error instanceof DOMException && error.name === 'NotAllowedError'
          ? 'Microphone access is blocked. Allow it in your browser to speak. You can still listen.'
          : 'No microphone is available. Check your audio device and try again.',
      )
    }
  }

  private release(warning = '') {
    this.attempt++
    clearTimeout(this.micTimer)
    if (this.track) {
      this.track.onended = null
      this.track.stop()
      this.track = undefined
      if (this.host) this.audio.removeInput(this.me!.id)
      else void this.hostLink?.microphone(null).catch(() => {})
    }
    this.patch({ requesting: null, warning })
  }

  stand(warning = '') {
    this.release(warning)
    if (this.host && this.me) {
      this.stage.stand(this.me)
      this.publish()
    } else this.hostLink?.send({ type: 'stand' })
  }

  mute() {
    if (!this.track || !this.me || this.me.seat === null) return
    const muted = this.track.enabled
    this.track.enabled = !muted
    if (this.host) {
      this.me.muted = muted
      this.audio.allow(this.me.id, !muted)
      this.publish()
    } else this.hostLink?.send({ type: 'mute', muted })
  }

  lock() {
    if (!this.host) return
    this.stage.locked = !this.stage.locked
    this.publish()
  }

  remove(id: number) {
    for (const [link, member] of this.guests) {
      if (member.id !== id) continue
      this.audio.remove(id)
      this.guests.delete(link)
      this.stage.members.delete(id)
      link.reject('removed')
      this.publish()
      return
    }
  }

  private fail(message: string) {
    if (this.ended) return
    this.stop()
    this.finish(message)
  }

  stop() {
    if (this.ended) return
    this.ended = true
    this.publicRoom?.hide()
    clearInterval(this.meter)
    clearTimeout(this.deadline)
    this.release()
    this.audio.close()
    const peer = this.peer
    for (const link of this.connections) if (!this.guests.has(link)) link.close()
    if (this.host && this.guests.size) {
      for (const link of this.guests.keys()) link.reject('ended')
      peer?.disconnect()
      window.setTimeout(() => peer?.destroy(), 400)
    } else peer?.destroy()
  }
}

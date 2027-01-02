import type { DataConnection } from 'peerjs'
import type { RelayPipe } from './relayPairing'
import { challenge, openChannel } from '../share/channel'
import { directRTC } from '../share/peer'
import { roomProtocol, type Roster } from './stage'
import type { Keys } from './piano'
import type { Profile } from './profile'

export type VoiceConnection = DataConnection | RelayPipe

export interface RoomState {
  type: 'roster'
  roster: Roster
  me: number
  title: string
  privateRoom: boolean
  started: number
  addresses: Record<number, string>
  meshKey: string
  listingKey?: number[]
  recent?: number[]
  hostKeys?: Keys
  boardKeys?: Keys
  pianoOffset?: number
  hostPosition?: number | null
}
export type Control =
  | RoomState
  | { type: 'join'; version: typeof roomProtocol; token?: string }
  | { type: 'active'; ids: number[] }
  | { type: 'keys'; held: Keys; board?: boolean }
  | { type: 'piano-scroll'; offset: number }
  | { type: 'profile'; profile: Profile }
  | { type: 'sync' }
  | { type: 'left' }
  | { type: 'say'; text: string }
  | { type: 'take'; seat: number; board?: boolean; from?: number }
  | { type: 'busy' }
  | { type: 'stand' }
  | { type: 'mute'; muted: boolean }
  | { type: 'closed'; reason: 'locked' | 'removed' | 'ended' | 'duplicate' }

type Packet =
  Control | { type: 'description'; sdp: string } | { type: 'candidate'; ice: RTCIceCandidateInit }

interface Handlers {
  token?: string
  message: (event: Control) => void | Promise<void>
  ready: () => void
  left: () => void
}

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })

// The data channel authenticates the invitation and carries the audio
// negotiation, including DTLS fingerprints. Audio uses native WebRTC RTP.
export class VoiceLink {
  private nonce = challenge()
  private channel?: Awaited<ReturnType<typeof openChannel>>
  private pc?: RTCPeerConnection
  private sender?: RTCRtpSender
  private candidates: RTCIceCandidateInit[] = []
  private incoming = Promise.resolve()
  private outgoing = Promise.resolve()
  private pendingIn = 0
  private pendingOut = 0
  private done = false
  private closing = false
  private ready = false
  private timer?: number

  constructor(
    private conn: VoiceConnection,
    private offerer: boolean,
    secret: string,
    private handlers: Handlers,
  ) {
    this.timer = window.setTimeout(this.close, 30_000)
    conn.on('close', this.close)
    conn.on('error', this.close)
    conn.on('open', () => {
      if (!this.done) conn.send(this.nonce.buffer)
    })
    conn.on('data', (data) => {
      if (this.done || this.closing) return
      if (!(data instanceof ArrayBuffer) || data.byteLength > 65536 || ++this.pendingIn > 64)
        return this.close()
      this.incoming = this.incoming
        .then(async () => {
          this.pendingIn--
          if (this.done || this.closing) return
          if (!this.channel) {
            this.channel = await openChannel(secret, this.offerer, this.nonce, data, 'voice')
            if (!this.offerer) this.send({ type: 'join', version: roomProtocol, token: handlers.token })
            return
          }
          const event: Packet = JSON.parse(decoder.decode(await this.channel.unseal(data)))
          if (!this.done && !this.closing) await this.receive(event)
        })
        .catch(this.close)
    })
  }

  send(packet: Packet) {
    if (this.done || this.closing || !this.channel) return
    if (++this.pendingOut > 64) return this.close()
    this.outgoing = this.outgoing
      .then(async () => {
        this.pendingOut--
        if (this.done) return
        const bytes = await this.channel!.seal(encoder.encode(JSON.stringify(packet)))
        if (this.done) return
        if (
          !this.conn.open ||
          bytes.byteLength > 65536 ||
          this.conn.dataChannel.bufferedAmount > 1024 * 1024
        )
          return this.close()
        this.conn.send(bytes)
      })
      .catch(this.close)
  }

  private setupAudio() {
    const pc = new RTCPeerConnection(directRTC)
    this.pc = pc
    pc.onicecandidate = ({ candidate }) => {
      if (candidate) this.send({ type: 'candidate', ice: candidate.toJSON() })
    }
    pc.ontrack = ({ track }) => {
      if (track.kind !== 'audio') return this.close()
    }
    pc.onconnectionstatechange = () => {
      if (this.done) return
      switch (pc.connectionState) {
        case 'connected':
          clearTimeout(this.timer)
          if (!this.ready) {
            this.ready = true
            this.handlers.ready()
          }
          break
        case 'disconnected':
          clearTimeout(this.timer)
          this.timer = window.setTimeout(this.close, 12_000)
          break
        case 'failed':
        case 'closed':
          this.close()
      }
    }
    return pc
  }

  async offer() {
    if (this.done || this.pc || !this.offerer) return this.close()
    const pc = this.setupAudio()
    this.sender = pc.addTransceiver('audio', { direction: 'sendrecv' }).sender
    await pc.setLocalDescription(await pc.createOffer())
    this.send({ type: 'description', sdp: pc.localDescription!.sdp })
  }

  private async receive(packet: Packet) {
    if (packet.type === 'candidate') {
      if (!packet.ice || this.candidates.length >= 80) throw Error()
      if (!this.pc?.remoteDescription) this.candidates.push(packet.ice)
      else await this.pc.addIceCandidate(packet.ice)
    } else if (packet.type === 'description') {
      if (typeof packet.sdp !== 'string' || this.pc?.remoteDescription || (this.offerer && !this.pc))
        throw Error()
      const pc = this.pc ?? this.setupAudio()
      await pc.setRemoteDescription({ type: this.offerer ? 'answer' : 'offer', sdp: packet.sdp })
      if (this.done) return
      const streams = pc.getTransceivers()
      if (streams.length !== 1 || streams[0].receiver.track.kind !== 'audio') throw Error()
      if (!this.offerer) {
        streams[0].direction = 'sendrecv'
        this.sender = streams[0].sender
        await pc.setLocalDescription(await pc.createAnswer())
        this.send({ type: 'description', sdp: pc.localDescription!.sdp })
      }
      for (const ice of this.candidates) await pc.addIceCandidate(ice)
      this.candidates = []
    } else await this.handlers.message(packet)
  }

  get incomingAudio() {
    return this.pc?.getReceivers()[0]?.track
  }

  private sending: MediaStreamTrack | null = null
  async sendAudio(track: MediaStreamTrack | null) {
    if (!this.sender || this.done) throw Error()
    if (this.sending === track) return
    this.sending = track
    await this.sender.replaceTrack(track)
  }

  depart(reason?: Extract<Control, { type: 'closed' }>['reason']) {
    this.send(reason ? { type: 'closed', reason } : { type: 'left' })
    this.closing = true
    void this.outgoing.then(() => {
      window.setTimeout(this.close, 250)
    })
  }

  get connected() {
    return this.ready && !this.done && !this.closing
  }

  close = () => {
    if (this.done) return
    this.done = true
    clearTimeout(this.timer)
    this.pc?.close()
    this.conn.close()
    this.handlers.left()
  }
}

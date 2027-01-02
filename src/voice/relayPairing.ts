// Backup rendezvous for voice only. Relays carry signed, short-lived setup
// messages. The resulting data channel and all media connect browser to browser.
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { v2 as nip44 } from 'nostr-tools/nip44'
import { makeSecret, validSecret } from '../share/channel'
import { directRTC } from '../share/peer'
import { Feed, relayEvent, type RelayScope } from './feed'
import { roomProtocol } from './stage'

export type ConnectFailure = 'missing' | 'offline' | 'direct'
interface Callbacks {
  status: (online: boolean) => void
  accept: (address: string, entrance: boolean) => boolean
  incoming: (pipe: RelayPipe, entrance: boolean) => void
}

export class RelayPipe {
  readonly dataChannel: RTCDataChannel
  readonly peerConnection = new RTCPeerConnection(directRTC)
  readonly reliable = true
  readonly serialization = 'raw'
  constructor(readonly peer: string) {
    this.dataChannel = this.peerConnection.createDataChannel('room', { negotiated: true, id: 0 })
    this.dataChannel.binaryType = 'arraybuffer'
    this.peerConnection.onconnectionstatechange = () => {
      if (this.peerConnection.connectionState === 'failed') this.close()
    }
  }
  get open() {
    return this.dataChannel.readyState === 'open'
  }
  on(event: 'data' | 'open' | 'close' | 'error', handler: (value?: unknown) => void) {
    if (event === 'data') this.dataChannel.onmessage = (e) => handler(e.data)
    else if (event === 'open' && this.open) queueMicrotask(() => handler())
    else this.dataChannel.addEventListener(event, () => handler())
  }
  send(bytes: ArrayBuffer) {
    this.dataChannel.send(bytes)
  }
  close() {
    this.dataChannel.close()
    this.peerConnection.close()
  }
}

// Batch candidates into one encrypted offer or answer. No raw IP addresses,
// WebRTC descriptions or voice-room credentials in relay events.
async function description(pc: RTCPeerConnection, type: 'offer' | 'answer') {
  await pc.setLocalDescription(await (type === 'offer' ? pc.createOffer() : pc.createAnswer()))
  if (pc.iceGatheringState !== 'complete') {
    await new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timeout)
        pc.onicegatheringstatechange = null
        resolve()
      }
      const timeout = window.setTimeout(finish, 2200)
      pc.onicegatheringstatechange = () => {
        if (pc.iceGatheringState === 'complete') finish()
      }
    })
  }
  return pc.localDescription!.sdp
}

interface Attempt {
  id: string
  target: string
  remote?: string
  entrance: boolean
  pipe?: RelayPipe
  retry?: number
  timeout?: number
  sent: Set<string>
  acknowledged?: boolean
  resolve?: (result: RelayPipe | ConnectFailure) => void
}

export class RelayPairing {
  private key = generateSecretKey()
  readonly publicKey = getPublicKey(this.key)
  readonly address = 'listener-' + this.publicKey
  private feed: Feed
  private scope: RelayScope
  private dialing = new Map<string, Attempt>()
  private answering = new Map<string, Attempt>()
  private stopped = false
  private probes = new Set<string>()
  private hosting = false
  canHost = false
  online = false

  static async listen(invite: string, callbacks: Callbacks) {
    const input = new TextEncoder().encode(`voice-pair/v${roomProtocol}/` + invite)
    const key = new Uint8Array(await crypto.subtle.digest('SHA-256', input))
    return new RelayPairing(key, callbacks)
  }

  private constructor(
    private roomKey: Uint8Array,
    private callbacks: Callbacks,
  ) {
    this.scope = { kind: 26235, topic: getPublicKey(roomKey), lifetime: 45000, maxContent: 24000 }
    this.feed = new Feed(this.scope, {
      connected: () => undefined,
      status: (status) => {
        this.online = status === 'live'
        if (!this.online) {
          this.canHost = false
          this.probes.clear()
        } else if (this.hosting) this.verifyHosting()
        callbacks.status(this.online)
        if (this.online)
          for (const attempt of this.dialing.values()) if (!attempt.sent.size) this.knock(attempt)
      },
      published: (id) => {
        if (this.probes.has(id)) {
          this.probes.clear()
          this.canHost = true
          this.callbacks.status(true)
        }
        for (const attempt of this.dialing.values()) if (attempt.sent.has(id)) attempt.acknowledged = true
      },
      incoming: (from, packet) => this.receive(from, packet),
    })
  }

  // A relay may allow subscriptions but refuse writes. Don't announce a
  // fallback-only room until at least one relay has accepted a test message.
  verifyHosting() {
    this.hosting = true
    if (!this.online || this.canHost || this.stopped) return
    if (this.probes.size >= 8) this.probes.clear()
    this.probes.add(this.send(this.publicKey, { id: makeSecret(), type: 'probe' }))
  }

  // Only the first knock uses the room secret. The receiver must return
  // the encrypted random challenge before receiving a connection offer.
  // SDP uses a pairwise NIP-44 key, even for publicly listed rooms.
  private send(to: string, data: object, knock = false) {
    const shared = knock
      ? nip44.utils.getConversationKey(this.roomKey, this.publicKey)
      : nip44.utils.getConversationKey(this.key, to)
    const box = nip44.encrypt(JSON.stringify(data), shared)
    const message = relayEvent(this.scope, this.key, { to, knock, box })
    this.feed.send(message)
    return message.id
  }

  dial(address?: string): Promise<RelayPipe | ConnectFailure> {
    const target = address ? address.slice('listener-'.length) : 'host'
    if (this.stopped || this.dialing.has(target)) return Promise.resolve('offline')
    return new Promise((resolve) => {
      const a: Attempt = { target, id: makeSecret(), entrance: !address, sent: new Set(), resolve }
      this.dialing.set(target, a)
      a.timeout = window.setTimeout(
        () => this.finish(a, this.online && a.acknowledged ? 'missing' : 'offline'),
        8500,
      )
      a.retry = window.setInterval(() => this.knock(a), 2600)
      this.knock(a)
    })
  }

  private knock(a: Attempt) {
    if (!this.online || a.pipe || this.stopped) return
    a.sent.add(this.send(a.target, { id: a.id, target: a.target }, true))
  }

  private receive(from: string, { to, knock, box }: Record<string, unknown>) {
    if (this.stopped || from === this.publicKey || typeof box !== 'string') return
    const entrance = to === 'host'
    if (!entrance && to !== this.publicKey) return
    if (entrance && !knock) return
    const shared = knock
      ? nip44.utils.getConversationKey(this.roomKey, from)
      : nip44.utils.getConversationKey(this.key, from)
    const data = JSON.parse(nip44.decrypt(box, shared))
    if (typeof data?.id !== 'string' || !validSecret(data.id)) return
    const { id, type, sdp } = data
    if (knock) {
      if (data.target !== to || !this.callbacks.accept('listener-' + from, entrance)) return
      let a = this.answering.get(from)
      if (!a) {
        if (this.answering.size >= 32) return
        a = { id, target: from, remote: from, entrance, sent: new Set() }
        this.answering.set(from, a)
        a.timeout = window.setTimeout(() => this.finish(a!, 'direct'), 12000)
      }
      if (a.id === id && !a.pipe) this.send(from, { id, type: 'ready' })
      return
    }
    const a =
      type === 'offer' ? this.answering.get(from) : (this.dialing.get(from) ?? this.dialing.get('host'))
    if (!a || a.id !== id || (a.remote && a.remote !== from)) return
    if (type === 'ready' && !a.pipe) {
      a.remote = from
      void this.establish(a).catch(() => this.finish(a, 'direct'))
    } else if (
      typeof sdp === 'string' &&
      sdp.length <= 14000 &&
      !sdp.includes('m=audio') &&
      !sdp.includes('m=video')
    ) {
      if (type === 'offer' && !a.pipe) void this.establish(a, sdp).catch(() => this.finish(a, 'direct'))
      if (type === 'answer' && a.pipe && !a.pipe.peerConnection.remoteDescription)
        void a.pipe.peerConnection
          .setRemoteDescription({ type, sdp })
          .catch(() => this.finish(a, 'direct'))
    }
  }

  private async establish(a: Attempt, offer?: string) {
    clearInterval(a.retry)
    clearTimeout(a.timeout)
    a.timeout = window.setTimeout(() => this.finish(a, 'direct'), 18000)
    const remote = a.remote!
    const pipe = (a.pipe = new RelayPipe('listener-' + remote))
    pipe.on('open', () => this.finish(a, pipe))
    pipe.on('close', () => this.finish(a, 'direct'))
    pipe.on('error', () => this.finish(a, 'direct'))
    if (offer !== undefined) await pipe.peerConnection.setRemoteDescription({ type: 'offer', sdp: offer })
    const type = offer === undefined ? 'offer' : 'answer'
    const sdp = await description(pipe.peerConnection, type)
    if (!this.stopped && pipe.peerConnection.signalingState !== 'closed')
      this.send(remote, { id: a.id, type, sdp })
  }

  private finish(a: Attempt, result: RelayPipe | ConnectFailure) {
    const pending = a.resolve ? this.dialing : this.answering
    if (pending.get(a.target) !== a) return
    pending.delete(a.target)
    clearInterval(a.retry)
    clearTimeout(a.timeout)
    if (typeof result === 'string') a.pipe?.close()
    if (a.resolve) a.resolve(result)
    else if (typeof result !== 'string') this.callbacks.incoming(result, a.entrance)
  }

  close() {
    this.stopped = true
    this.feed.close()
    for (const a of this.dialing.values()) this.finish(a, 'offline')
    for (const a of this.answering.values()) this.finish(a, 'offline')
  }
}

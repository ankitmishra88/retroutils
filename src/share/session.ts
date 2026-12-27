import type { Peer, DataConnection } from 'peerjs'
import { challenge, makeSecret, openChannel, roomId } from './channel'
import { Inbox, blockSize, isMedia, packetSize, totalSize } from './media'

export type ShareState =
  | { step: 'connecting' }
  | { step: 'waiting'; link: string; expires: number }
  | { step: 'verify'; code: string }
  | { step: 'offered'; count: number; total: number }
  | { step: 'transfer'; loaded: number; total: number }
  | { step: 'sent' }
  | { step: 'received'; files: File[] }
  | { step: 'error'; message: string }

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })
const expired = 'This link has expired. Create a new link to share again.'
const unavailable = 'This link is unavailable. It may be expired, in use, or the sender may have left.'
const interrupted = 'The connection closed. Ask your peer to stay online and try a new link.'
const network = 'Could not connect to the pairing service. Check your connection or try another network.'
const noRoute =
  'Could not connect directly. Try a different network or open a new link in another browser, such as Chrome or Firefox.'
const invalid = 'Could not verify this transfer. Ask your peer to use a fresh private link.'
const lifetime = 10 * 60_000

export class ShareSession {
  private state: ShareState = { step: 'connecting' }
  private peer?: Peer
  private connection?: DataConnection
  private channel?: Awaited<ReturnType<typeof openChannel>>
  private nonce = challenge()
  private ended = false
  private paired = false
  private timer?: number
  private expires = 0
  private inbox?: Inbox
  private index = 0
  private offset = 0
  private sent = 0
  private readonly total: number

  constructor(
    private files: File[] | undefined,
    private secret: string,
    private publish: (s: ShareState) => void,
  ) {
    this.total = files ? totalSize(files) : 0
  }

  private show(state: ShareState) {
    if (this.ended) return
    this.state = state
    this.publish(state)
  }

  stop = () => {
    if (this.ended) return
    this.ended = true
    clearTimeout(this.timer)
    this.connection?.close()
    this.peer?.destroy()
    this.inbox = undefined
    this.files = undefined
    this.channel = undefined
    this.secret = ''
  }

  private fail(message: string) {
    if (this.state.step !== 'received') this.show({ step: 'error', message })
    this.stop()
  }

  private timeout(ms: number, message: string) {
    if (this.ended) return
    clearTimeout(this.timer)
    this.timer = window.setTimeout(() => this.fail(message), ms)
  }

  checkExpiry = () => {
    if (this.expires && Date.now() >= this.expires) {
      this.fail(expired)
      return true
    }
    return this.ended
  }

  async start() {
    this.timeout(18_000, network)
    try {
      const [room, { Peer }] = await Promise.all([roomId(this.secret), import('peerjs')])
      if (this.ended) return
      // An explicit STUN-only config replaces the library's default TURN relays.
      const peer = new Peer(this.files ? room : 'guest-' + makeSecret(), {
        host: '0.peerjs.com',
        secure: true,
        port: 443,
        debug: 0,
        config: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] },
      })
      this.peer = peer
      peer.on('error', (err) => {
        if (!this.paired) this.fail(err.type === 'peer-unavailable' ? unavailable : network)
      })
      peer.on('disconnected', () => {
        if (!this.paired) this.fail(network)
      })
      peer.on('call', (call) => call.close())
      peer.on('connection', (conn) => {
        if (
          !this.files ||
          this.connection ||
          conn.serialization !== 'raw' ||
          !conn.reliable ||
          this.checkExpiry()
        ) {
          conn.close()
          return
        }
        this.bind(conn)
      })
      peer.on('open', () => {
        if (this.ended) return
        if (this.files) {
          this.expires = Date.now() + lifetime
          this.timeout(lifetime, expired)
          const link = location.origin + location.pathname + '#share=' + this.secret
          this.show({ step: 'waiting', link, expires: this.expires })
        } else {
          this.timeout(30_000, noRoute)
          this.bind(peer.connect(room, { serialization: 'raw', reliable: true }))
        }
      })
    } catch {
      this.fail(network)
    }
  }

  private bind(conn: DataConnection) {
    this.connection = conn
    if (this.files) this.timeout(Math.min(30_000, this.expires - Date.now()), noRoute)
    const disconnected = () => this.fail(this.paired ? interrupted : noRoute)
    conn.on('error', disconnected)
    conn.on('close', disconnected)
    conn.on('open', () => {
      if (!this.checkExpiry()) conn.send(this.nonce.buffer)
    })
    // Decryption is asynchronous. Maintain the order of a reliable WebRTC channel.
    let queue = Promise.resolve()
    let queued = 0
    conn.on('data', (packet) => {
      if (!(packet instanceof ArrayBuffer) || packet.byteLength > 16384 || ++queued > 70) {
        this.fail(invalid)
        return
      }
      queue = queue
        .then(async () => {
          queued--
          if (!this.checkExpiry()) await this.handle(packet)
        })
        .catch(() => this.fail(invalid))
    })
  }

  private async send(message: object | ArrayBuffer) {
    const plain = message instanceof ArrayBuffer ? message : encoder.encode(JSON.stringify(message))
    const packet = await this.channel!.seal(plain)
    if (!this.connection?.open || this.ended) throw Error()
    this.connection.send(packet)
  }

  private async handle(packet: ArrayBuffer) {
    if (!this.channel) {
      const channel = await openChannel(this.secret, !!this.files, this.nonce, packet)
      if (this.checkExpiry()) return
      this.channel = channel
      this.secret = ''
      if (!this.files) await this.send({ type: 'request' })
      return
    }
    const data = await this.channel.unseal(packet)
    if (this.checkExpiry()) return
    const { step } = this.state
    if (step === 'transfer' && this.inbox && !this.inbox.needsHeader) {
      const inbox = this.inbox
      if (inbox.append(data)) {
        this.timeout(90_000, interrupted)
        this.show({ step: 'transfer', loaded: inbox.loaded, total: inbox.total })
        await this.send({ type: 'ack', loaded: inbox.loaded })
        if (inbox.done) {
          this.show({ step: 'received', files: inbox.files })
          // Keep the channel alive long enough for the sender to read the last acknowledgement.
          this.timeout(10_000, interrupted)
        }
      }
      return
    }
    const msg = JSON.parse(decoder.decode(data))
    if (!this.paired) {
      let code: string
      if (this.files && msg.type === 'request') {
        code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0')
        await this.send({ type: 'verify', code })
        this.timeout(this.expires - Date.now(), expired)
      } else if (
        !this.files &&
        msg.type === 'verify' &&
        typeof msg.code === 'string' &&
        /^\d{6}$/.test(msg.code)
      ) {
        code = msg.code
        this.timeout(lifetime, unavailable)
      } else throw Error()
      this.paired = true
      // No new peer can enter once the link has been authenticated.
      this.peer?.disconnect()
      this.show({ step: 'verify', code })
      return
    }
    if (!this.files && step === 'verify' && msg.type === 'offer') {
      this.inbox = new Inbox(msg.count, msg.total)
      this.show({ step: 'offered', count: msg.count, total: msg.total })
      this.timeout(2 * 60_000, 'This offer timed out. Ask for a new link.')
    } else if (step === 'transfer' && this.inbox?.needsHeader && msg.type === 'file') {
      this.inbox.start(msg.name, msg.size)
    } else if (step === 'offered' && this.files && msg.type === 'accept') {
      await this.sendBlock()
    } else if (
      this.state.step === 'transfer' &&
      this.files &&
      msg.type === 'ack' &&
      msg.loaded === this.sent
    ) {
      if (this.sent === this.state.total) {
        this.show({ step: 'sent' })
        this.stop()
      } else await this.sendBlock()
    } else throw Error()
  }

  approve() {
    if (this.state.step !== 'verify' || !this.files || this.checkExpiry()) return
    this.expires = 0
    this.timeout(2 * 60_000, 'Your peer did not accept in time. Create a new link.')
    const offer = { count: this.files.length, total: this.total }
    this.show({ step: 'offered', ...offer })
    void this.send({ type: 'offer', ...offer }).catch(() => this.fail(interrupted))
  }

  accept() {
    if (this.state.step !== 'offered' || !this.inbox || this.ended) return
    this.timeout(90_000, interrupted)
    this.show({ step: 'transfer', loaded: 0, total: this.inbox.total })
    void this.send({ type: 'accept' }).catch(() => this.fail(interrupted))
  }

  private async sendBlock() {
    const file = this.files?.[this.index]
    if (!file || !isMedia(file)) throw Error()
    this.timeout(90_000, interrupted)
    this.show({ step: 'transfer', loaded: this.sent, total: this.total })
    if (!this.offset) await this.send({ type: 'file', name: file.name, size: file.size })
    const block = await file.slice(this.offset, this.offset + blockSize).arrayBuffer()
    for (let i = 0; i < block.byteLength; i += packetSize) {
      await this.send(block.slice(i, i + packetSize))
    }
    this.sent += block.byteLength
    this.offset += block.byteLength
    if (this.offset === file.size) {
      this.index++
      this.offset = 0
    }
  }
}

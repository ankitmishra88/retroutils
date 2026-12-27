// Each browser mixes received voices for local playback. Only its own
// microphone can be attached to outgoing WebRTC senders.
interface Input {
  playback?: HTMLAudioElement
  source: MediaStreamAudioSourceNode
  meter: AnalyserNode
  gate: GainNode
  activeUntil: number
}

export class AudioRoom {
  readonly context = new AudioContext({ latencyHint: 'interactive' })
  private monitor = this.context.createGain()
  private silent = this.context.createGain()
  private inputs = new Map<number, Input>()
  private samples = new Float32Array(512)

  constructor() {
    // Keep the local analyser in the active audio graph without playing
    // the microphone back to its owner.
    this.silent.gain.value = 0
    this.silent.connect(this.monitor)
    this.monitor.connect(this.context.destination)
  }

  input(id: number, track: MediaStreamTrack, enabled: boolean, local = false) {
    this.remove(id)
    const stream = new MediaStream([track])
    // Chromium needs a playing media element to pull incoming WebRTC samples
    // into Web Audio. Keep it muted so only the controlled mix is audible.
    let playback: HTMLAudioElement | undefined
    if (!local) {
      playback = new Audio()
      playback.muted = true
      playback.autoplay = true
      playback.srcObject = stream
      void playback.play().catch(() => {})
    }
    const source = this.context.createMediaStreamSource(stream)
    const meter = this.context.createAnalyser()
    meter.fftSize = this.samples.length
    meter.smoothingTimeConstant = 0
    const gate = this.context.createGain()
    gate.gain.value = enabled ? 1 : 0
    source.connect(meter).connect(gate)
    gate.connect(local ? this.silent : this.monitor)
    this.inputs.set(id, { playback, source, meter, gate, activeUntil: 0 })
  }

  allow(id: number, on: boolean) {
    const input = this.inputs.get(id)
    if (!input) return
    input.gate.gain.value = on ? 1 : 0
    if (!on) input.activeUntil = 0
  }

  listen(on: boolean) {
    this.monitor.gain.value = on ? 1 : 0
  }

  speaking() {
    const now = performance.now()
    const active: number[] = []
    for (const [id, input] of this.inputs) {
      if (!input.gate.gain.value) continue
      input.meter.getFloatTimeDomainData(this.samples)
      let sum = 0
      for (const sample of this.samples) sum += sample * sample
      if (sum / this.samples.length > 0.00015) input.activeUntil = now + 350
      if (input.activeUntil > now) active.push(id)
    }
    return active
  }

  remove(id: number) {
    const input = this.inputs.get(id)
    if (!input) return
    if (input.playback) {
      input.playback.pause()
      input.playback.srcObject = null
    }
    input.source.disconnect()
    input.meter.disconnect()
    input.gate.disconnect()
    this.inputs.delete(id)
  }

  close() {
    for (const id of this.inputs.keys()) this.remove(id)
    this.context.onstatechange = null
    void this.context.close().catch(() => {})
  }
}

// Each guest receives a separate mix that excludes their own microphone.
// Only the host needs to mix. A guest plays just one incoming stream.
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
  private inputs = new Map<number, Input>()
  private outputs = new Map<number, MediaStreamAudioDestinationNode>()
  private admitted = new Set<number>()
  private samples = new Float32Array(512)

  constructor(private localId?: number) {
    this.monitor.connect(this.context.destination)
  }

  output(id: number) {
    const bus = this.context.createMediaStreamDestination()
    bus.channelCount = 1
    this.outputs.set(id, bus)
    return bus.stream.getAudioTracks()[0]
  }

  admit(id: number) {
    const bus = this.outputs.get(id)
    if (!bus || this.admitted.has(id)) return
    this.admitted.add(id)
    for (const [source, input] of this.inputs) if (source !== id) input.gate.connect(bus)
  }

  input(id: number, track: MediaStreamTrack, enabled: boolean) {
    this.removeInput(id)
    const stream = new MediaStream([track])
    // Chromium needs a playing media element to pull incoming WebRTC samples
    // into Web Audio. Keep it muted so only the controlled mix is audible.
    let playback: HTMLAudioElement | undefined
    if (id !== this.localId) {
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
    if (id !== this.localId) gate.connect(this.monitor)
    for (const [target, bus] of this.outputs)
      if (target !== id && this.admitted.has(target)) gate.connect(bus)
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

  removeInput(id: number) {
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

  remove(id: number) {
    this.removeInput(id)
    const bus = this.outputs.get(id)
    if (!bus) return
    if (this.admitted.delete(id)) {
      for (const [other, input] of this.inputs) if (other !== id) input.gate.disconnect(bus)
    }
    bus.stream.getTracks().forEach((track) => track.stop())
    this.outputs.delete(id)
  }

  close() {
    for (const id of this.inputs.keys()) this.removeInput(id)
    for (const id of this.outputs.keys()) this.remove(id)
    this.context.onstatechange = null
    void this.context.close().catch(() => {})
  }
}

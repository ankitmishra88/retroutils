import { PianoSound, type Keys } from './piano'

// Only the host creates outputs. Each guest gets a separate mix excluding
// their own voice. Muting local playback never mutes a forwarded stream.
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
  private outputs = new Map<number, MediaStreamAudioDestinationNode>()
  private samples = new Float32Array(512)
  private instrument?: PianoSound

  constructor() {
    // Keep the local analyser in the active audio graph without playing
    // the microphone back to its owner.
    this.silent.gain.value = 0
    this.silent.connect(this.monitor)
    this.monitor.connect(this.context.destination)
  }

  output(id: number) {
    let mix = this.outputs.get(id)
    if (!mix) {
      mix = this.context.createMediaStreamDestination()
      this.outputs.set(id, mix)
      for (const [source, input] of this.inputs) if (source !== id) input.gate.connect(mix)
    }
    return mix.stream.getAudioTracks()[0]
  }

  input(id: number, track: MediaStreamTrack, enabled: boolean, local = false) {
    this.removeInput(id)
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
    for (const [target, mix] of this.outputs) if (target !== id) gate.connect(mix)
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

  piano(host: Keys, board: Keys) {
    // The keyboard shares the local speaker control. Never re-send it
    // through the host's microphone mixes.
    this.instrument ??= new PianoSound(this.context, this.monitor)
    this.instrument.update(host, board)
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

  private removeInput(id: number) {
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
    const mix = this.outputs.get(id)
    if (!mix) return
    for (const input of this.inputs.values()) input.gate.disconnect(mix)
    for (const track of mix.stream.getTracks()) track.stop()
    this.outputs.delete(id)
  }

  close() {
    for (const id of this.inputs.keys()) this.remove(id)
    for (const id of this.outputs.keys()) this.remove(id)
    this.context.onstatechange = null
    void this.context.close().catch(() => {})
  }
}

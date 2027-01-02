// A standard 88-key piano. The computer keyboard covers C4 through C6.
const pitchClasses = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']
const shortcuts = 'zsxdcvgbhnjmq2w3er5t6y7ui'
export const keyboard = Array.from({ length: 88 }, (_, index) => {
  const midi = index + 21
  const pitch = pitchClasses[midi % 12]
  return {
    midi,
    index,
    shortcut: shortcuts[midi - 60] as string | undefined,
    name: pitch + (Math.floor(midi / 12) - 1),
    black: pitch.includes('♯'),
    frequency: 440 * 2 ** ((midi - 69) / 12),
  }
})

// The shared position is expressed in hundredths of a full-size white key.
// Phones magnify one octave within this window without moving other players.
export const whites = keyboard.filter((k) => !k.black)
export const windowKeys = 12
export const phoneKeys = 7
export const rightEdge = (whites.length - windowKeys) * 100
export const initialOffset = (whites.findIndex((k) => k.midi === 60) - 3) * 100
export function validOffset(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= rightEdge
}
export function clampOffset(value: number) {
  return Math.max(0, Math.min(rightEdge, Math.round(value)))
}

// Send the player's full, sorted set of held notes on every change. Limit
// simultaneous voices and reject duplicate or out-of-range notes at the link.
export type Keys = readonly number[]
export const silent: Keys = []

export function phoneWindow(offset: number, played: Keys) {
  const limit = whites.length - phoneKeys
  const start = Math.round((offset * limit) / rightEdge)
  // Always show whole white keys. Follow notes played on the wider desktop
  // keyboard, including both surrounding white keys for an accidental.
  const left = Math.floor(offset / 100)
  const right = Math.min(whites.length - 1, left + windowKeys - 1)
  let first = start
  for (const note of played) {
    if (note < whites[left].midi || note > whites[right].midi) continue
    const index = whites.findIndex((k) => k.midi >= note)
    first = Math.min(first, whites[index].midi === note ? index : index - 1)
    first = Math.max(first, index - phoneKeys + 1)
  }
  return first
}

export function phonePosition(first: number) {
  return clampOffset((first * rightEdge) / (whites.length - phoneKeys))
}
export function validKeys(notes: unknown): notes is Keys {
  return (
    Array.isArray(notes) &&
    notes.length <= 10 &&
    notes.every((n, i) => Number.isInteger(n) && n >= 21 && n <= 108 && (!i || notes[i - 1] < n))
  )
}
export function sameKeys(a: Keys, b: Keys) {
  return a === b || (a.length === b.length && a.every((note, i) => note === b[i]))
}
export function keyNames(notes: Keys) {
  return notes.map((n) => keyboard[n - 21].name).join(' ')
}

// All clients synthesize the same note locally. The two players have
// independent envelopes, including when both hold the same key.
export class PianoSound {
  private voices = new Map<number, () => void>()
  private bright: PeriodicWave
  private body: PeriodicWave
  private bus: GainNode

  constructor(
    private context: AudioContext,
    output: AudioNode,
  ) {
    const wave = (partials: number[]) =>
      context.createPeriodicWave(new Float32Array(partials.length), new Float32Array(partials))
    this.body = wave([0, 1, 0.39, 0.2, 0.08, 0.05, 0.02])
    this.bright = wave([0, 0.15, 0.27, 0.3, 0.25, 0.14, 0.1, 0.025, 0.05, 0.012, 0.026, 0.01])
    this.bus = context.createGain()
    this.bus.connect(output)
  }

  update(host: Keys, board: Keys) {
    for (const [player, held] of [host, board].entries()) {
      for (const key of keyboard) {
        const id = player * keyboard.length + key.index
        const release = this.voices.get(id)
        if (held.includes(key.midi)) {
          if (!release) this.voices.set(id, this.strike(key.frequency))
        } else if (release) {
          release()
          this.voices.delete(id)
        }
      }
    }
    const volume = 1 / Math.sqrt(Math.max(1, this.voices.size / 3))
    this.bus.gain.setTargetAtTime(volume, this.context.currentTime, 0.01)
  }

  private strike(frequency: number) {
    const ctx = this.context
    const start = ctx.currentTime
    const damper = ctx.createGain()
    damper.connect(this.bus)
    const decay = Math.pow(440 / frequency, 0.45)
    const string = (wave: PeriodicWave, detune: number, peak: number, time: number) => {
      const tone = ctx.createOscillator()
      const envelope = ctx.createGain()
      tone.setPeriodicWave(wave)
      tone.frequency.value = frequency
      tone.detune.value = detune
      const gain = envelope.gain
      gain.setValueAtTime(0, start)
      gain.linearRampToValueAtTime(peak, start + 0.004)
      gain.exponentialRampToValueAtTime(peak * 0.45, start + 0.13 * time)
      gain.exponentialRampToValueAtTime(0.0001, start + 5 * time)
      tone.connect(envelope).connect(damper)
      tone.start(start)
      tone.stop(start + 5 * time + 0.02)
      return tone
    }
    const tones = [
      string(this.body, 0, 0.115, decay),
      string(this.body, 3.2, 0.059, decay * 0.93),
      string(this.bright, 1.6, 0.069, decay * 0.12),
    ]
    return () => {
      const end = Math.max(ctx.currentTime, start + 0.055)
      damper.gain.setTargetAtTime(0, end, 0.024)
      for (const tone of tones) tone.stop(end + 0.15)
    }
  }
}

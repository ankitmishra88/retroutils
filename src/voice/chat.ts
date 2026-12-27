import type { Profile } from './profile'

export const messageLimit = 500
export interface ChatMessage {
  id: number
  sender: number
  profile?: Profile
  text: string
  received: number
}

export function chatText(value: unknown) {
  if (typeof value !== 'string' || value.length > messageLimit) return ''
  return value.replace(/[\p{Cc}\p{Bidi_Control}]/gu, ' ').trim()
}

// Short bursts are fine, but one participant shouldn't flood everyone's audio controls.
export class ChatLimit {
  private times: number[] = []
  allow(now = performance.now()) {
    this.times = this.times.filter((t) => t > now - 5000)
    if (this.times.length >= 6) return false
    this.times.push(now)
    return true
  }
}

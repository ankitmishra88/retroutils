import type { PeerOptions } from 'peerjs'

// Never fall back to a media relay. PeerJS defaults include TURN.
export const directRTC: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
}
export const peerOptions: PeerOptions = {
  host: '0.peerjs.com',
  secure: true,
  port: 443,
  debug: 0,
  config: directRTC,
}

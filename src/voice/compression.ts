// Rate of the encoded microphone audio on one outgoing connection. Packet
// headers, feedback and additional listeners all add to network usage.
export const speechBitrate = 16_000

// Opus receive preferences (RFC 7587) tell the opposite browser how to
// encode its speech. Advertise them in both directions, including on browsers
// that don't implement sender.setParameters for audio. VoiceLink negotiates
// a single audio track, with a browser-assigned Opus payload number.
export function speechDescription(sdp: string) {
  const opus = /^a=rtpmap:(\d+) opus\/48000\/2[ \t]*$/im.exec(sdp)
  if (!opus) return sdp
  const prefix = 'a=fmtp:' + opus[1] + ' '
  const line = new RegExp('^' + prefix + '([^\\r\\n]*)', 'im')
  const existing = line.exec(sdp)
  const params = (existing?.[1] ?? '')
    .split(';')
    .map((p) => p.trim())
    .filter(Boolean)
  const preferences = new Map([
    ['maxaveragebitrate', String(speechBitrate)],
    ['stereo', '0'],
    ['usedtx', '1'],
  ])
  const keep = params.filter((p) => !preferences.has(p.split('=')[0].trim().toLowerCase()))
  for (const [key, value] of preferences) keep.push(key + '=' + value)
  const fmtp = prefix + keep.join(';')
  if (existing) return sdp.replace(line, () => fmtp)
  const newline = sdp.includes('\r\n') ? '\r\n' : '\n'
  return sdp.replace(opus[0], () => opus[0] + newline + fmtp)
}

// Also cap the local sender, including when an older peer hasn't requested
// compressed speech. Some browsers reject changes to audio parameters.
export async function limitSpeech(sender: RTCRtpSender) {
  try {
    const parameters = sender.getParameters()
    const encoding = parameters.encodings[0]
    if (!encoding || (encoding.maxBitrate ?? Infinity) <= speechBitrate) return
    encoding.maxBitrate = speechBitrate
    await sender.setParameters(parameters)
  } catch {
    // Keep the negotiated audio stream alive with the browser's own settings.
  }
}

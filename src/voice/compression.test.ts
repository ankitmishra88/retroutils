import { expect, it, vi } from 'vitest'
import { limitSpeech, speechBitrate, speechDescription } from './compression'

it('requests mono Opus with silence handling without changing other codecs or error correction', () => {
  const sdp = [
    'm=audio 9 UDP/TLS/RTP/SAVPF 109 110',
    'a=rtpmap:109 opus/48000/2',
    'a=fmtp:109 minptime=10;stereo=1;useinbandfec=1;usedtx=0;maxaveragebitrate=64000',
    'a=rtpmap:110 telephone-event/8000',
    'a=fmtp:110 0-15',
    '',
  ].join('\r\n')
  const compressed = speechDescription(sdp)
  expect(compressed).toBe(
    sdp.replace(
      'stereo=1;useinbandfec=1;usedtx=0;maxaveragebitrate=64000',
      'useinbandfec=1;maxaveragebitrate=16000;stereo=0;usedtx=1',
    ),
  )
  expect(speechDescription(compressed)).toBe(compressed)
})

it('supports Opus without a parameter line and leaves non-Opus sessions alone', () => {
  const sdp = 'a=rtpmap:111 OPUS/48000/2\na=sendrecv\n'
  expect(speechDescription(sdp)).toBe(
    'a=rtpmap:111 OPUS/48000/2\na=fmtp:111 maxaveragebitrate=16000;stereo=0;usedtx=1\na=sendrecv\n',
  )
  const other = 'a=rtpmap:8 PCMA/8000\r\n'
  expect(speechDescription(other)).toBe(other)
})

it('limits a microphone sender without increasing an existing stricter limit', async () => {
  const parameters = { encodings: [{ active: true, maxBitrate: 36000 }], transactionId: 'test' }
  const setParameters = vi.fn()
  const sender = { getParameters: () => parameters, setParameters } as unknown as RTCRtpSender
  await limitSpeech(sender)
  expect(setParameters).toHaveBeenCalledWith({
    encodings: [{ active: true, maxBitrate: speechBitrate }],
    transactionId: 'test',
  })
  parameters.encodings[0].maxBitrate = 12000
  await limitSpeech(sender)
  expect(setParameters).toHaveBeenCalledTimes(1)
})

it('keeps speech connected if a browser has no writable audio parameters', async () => {
  const setParameters = vi.fn().mockRejectedValue(new Error('Unsupported'))
  for (const encodings of [[], [{}]]) {
    await expect(
      limitSpeech({ getParameters: () => ({ encodings }), setParameters } as unknown as RTCRtpSender),
    ).resolves.toBeUndefined()
  }
  expect(setParameters).toHaveBeenCalledTimes(1)
})

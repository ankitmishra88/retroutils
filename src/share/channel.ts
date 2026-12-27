// Only a digest of the invitation is advertised to the signaling service.
// Use the browser's native Web Crypto implementations throughout.
const encoder = new TextEncoder()
export const challenge = () => crypto.getRandomValues(new Uint8Array(16))
function hex(data: Uint8Array) {
  return Array.from(data, (v) => v.toString(16).padStart(2, '0')).join('')
}

export const makeSecret = () => hex(crypto.getRandomValues(new Uint8Array(32)))
export const validSecret = (secret: string) => /^[a-f0-9]{64}$/.test(secret)
export async function roomId(secret: string) {
  return 'ru-' + hex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(secret))))
}

// Independent traffic keys for the two directions. Each browser contributes
// fresh randomness before either side accepts any messages on a new connection.
export async function openChannel(
  secret: string,
  sender: boolean,
  local: Uint8Array,
  remote: ArrayBuffer,
  purpose: 'share' | 'voice' = 'share',
) {
  if (!validSecret(secret) || remote.byteLength !== 16 || local.length !== 16) throw Error()
  const salt = new Uint8Array(32)
  salt.set(local, sender ? 0 : 16)
  salt.set(new Uint8Array(remote), sender ? 16 : 0)
  const seed = await crypto.subtle.importKey('raw', encoder.encode(secret), 'HKDF', false, ['deriveKey'])
  function derive(fromSender: boolean) {
    return crypto.subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt,
        info: encoder.encode(
          (purpose === 'voice' ? 'RetroUtils/voice/v1/' : 'RetroUtils/v1/') +
            (fromSender ? 'send' : 'receive'),
        ),
      },
      seed,
      { name: 'AES-GCM', length: 256 },
      false,
      [fromSender === sender ? 'encrypt' : 'decrypt'],
    )
  }
  const [outgoing, incoming] = await Promise.all([derive(sender), derive(!sender)])
  // The channel is reliable and ordered. Implicit counters also reject replays.
  function params(sequence: number) {
    if (!Number.isSafeInteger(sequence)) throw Error()
    const iv = new Uint8Array(12)
    new DataView(iv.buffer).setBigUint64(4, BigInt(sequence))
    return { name: 'AES-GCM', iv }
  }
  let written = 0,
    read = 0
  return {
    seal: (data: BufferSource) => crypto.subtle.encrypt(params(written++), outgoing, data),
    unseal: (data: ArrayBuffer) => crypto.subtle.decrypt(params(read++), incoming, data),
  }
}

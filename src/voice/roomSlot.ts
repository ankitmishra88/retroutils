// A browser profile has one device ID for this site. Use the same local slot
// for every room, even if a second tab resets the profile during a call.
// No device ID or invitation is sent to the network or to other tabs.
const slot = 'retroutils.voice.active'
type Release = () => void

export async function reserveRoom(): Promise<Release | undefined> {
  try {
    if (navigator.locks) {
      return await new Promise<Release | undefined>((resolve, reject) => {
        void navigator.locks
          .request(slot, { ifAvailable: true }, (lock) => {
            if (!lock) return resolve(undefined)
            return new Promise<void>((release) => resolve(release))
          })
          .catch(reject)
      })
    }
  } catch {
    // Some private browsing configurations restrict the lock manager.
  }
  return checkOtherTabs()
}

// Fallback for browsers without Web Locks. Active sessions always win.
// If two tabs start together, the lower random ID wins the handshake.
function checkOtherTabs(): Promise<Release | undefined> {
  return new Promise((resolve) => {
    const channel = new BroadcastChannel(slot)
    const id = crypto.getRandomValues(new Uint32Array(4)).join('-')
    let active = false
    const release = () => channel.close()
    const timer = window.setTimeout(() => {
      active = true
      resolve(release)
    }, 300)
    channel.onmessage = ({ data }) => {
      if (typeof data?.request === 'string' && (active || id < data.request)) {
        channel.postMessage({ busy: data.request })
      } else if (!active && (data?.busy === id || typeof data?.request === 'string')) {
        clearTimeout(timer)
        release()
        resolve(undefined)
      }
    }
    channel.postMessage({ request: id })
  })
}

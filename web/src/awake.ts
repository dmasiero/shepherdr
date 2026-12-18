// #1553: Keep the screen on (Settings › General), for this device only and off until you turn it on. While it's on
// and the app is on screen, the screen doesn't dim or lock (the browser's Screen Wake Lock). The browser lets go
// when the app is hidden; it's asked again when the app comes back. A browser that can't do it shows no switch.
import { useSyncExternalStore } from 'react'

const KEY = 'shepherdr.awake'

interface Lock { released: boolean; release(): Promise<void> }
type WakeLock = { request(type: 'screen'): Promise<Lock> }
const wakeLock = (): WakeLock | undefined => (typeof navigator !== 'undefined' ? (navigator as { wakeLock?: WakeLock }).wakeLock : undefined)

/** this browser can keep the screen on (it needs the page on https) */
export const canKeepAwake = () => !!wakeLock() && typeof isSecureContext !== 'undefined' && isSecureContext

let on = false
try {
  on = typeof localStorage !== 'undefined' && localStorage.getItem(KEY) === '1'
} catch {}
let lock: Lock | null = null
let asking = false
const listeners = new Set<() => void>()

/** fork: (Alignment Call) parts that need the screen on for a while (a recording), whatever the setting says */
let needs = 0
const wanted = () => on || needs > 0
/** fork: (Shepherdr review, part two) a part needs it now: the person is talking to it, hands off */
export const needed = () => needs > 0
/** the screen stays on until the returned release is called */
export function keepAwake(): () => void {
  needs++
  void hold()
  let done = false
  return () => {
    if (done) return
    done = true
    needs--
    if (!wanted()) letGo()
  }
}

async function hold() {
  const wl = wakeLock()
  if (!wanted() || !wl || asking || (lock && !lock.released) || document.visibilityState !== 'visible') return
  asking = true
  try {
    lock = await wl.request('screen')
    // turned off while it was asked
    if (!wanted()) void lock.release()
  } catch {
    // refused (battery saver, a page not on screen): asked again when it comes back
  } finally {
    asking = false
  }
}

function letGo() {
  const l = lock
  lock = null
  if (l && !l.released) void l.release().catch(() => {})
}

export function setAwake(v: boolean) {
  on = v
  try {
    if (v) localStorage.setItem(KEY, '1')
    else localStorage.removeItem(KEY)
  } catch {
    /* a private window: until it closes */
  }
  if (wanted()) void hold()
  else letGo()
  for (const l of listeners) l()
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => void hold())
  addEventListener('storage', (e: StorageEvent) => e.key === KEY && setAwake(e.newValue === '1'))
  void hold()
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}
export const useAwake = () => useSyncExternalStore(subscribe, () => on)

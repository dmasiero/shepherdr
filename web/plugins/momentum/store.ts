// fork: (Momentum switch and runs) the page's copy of /api/momentum, asked for every few seconds while the page is
// visible, and the person's taps on it.
import { useSyncExternalStore } from 'react'
import { notice } from '@client/kernel.ts'
import type { MomentumShown } from '@shared/momentum-switch.ts'

export interface Align { focuses: { id: string; title: string; space: string | null }[]; lastCall: number | null }
interface Data { now: MomentumShown | null; align: Align | null; busy: string | null }
let data: Data = { now: null, align: null, busy: null }
const listeners = new Set<() => void>()
function put(p: Partial<Data>) {
  if ((Object.keys(p) as (keyof Data)[]).every((k) => JSON.stringify(p[k]) === JSON.stringify(data[k]))) return
  data = { ...data, ...p }
  listeners.forEach((l) => l())
}

const ask = (path: string) => fetch(path, { headers: { 'x-shepherdr': '1' } }).then((r) => (r.ok ? r.json() : null), () => null)
const EVERY = 5000
let timer: ReturnType<typeof setInterval> | null = null

export async function refresh() {
  // a page out of sight asks once, so it knows when it is looked at; then only while it is seen
  if (data.busy || (data.now && typeof document !== 'undefined' && document.visibilityState === 'hidden')) return
  const now = (await ask('api/momentum')) as MomentumShown | null
  if (now?.state && !data.busy) put({ now })
  return !!now?.state
}

/* ---------- fork: (Decide in Momentum's chat) the person's answers ---------- */
/** answers on their way, by askKey, and the ones that didn't go through, each with why */
export interface Answering { going: Record<string, { option: string; title: string }>; failed: Record<string, string> }
let answering: Answering = { going: {}, failed: {} }
/** gone through: hidden at once, even if an older answer of the service still names them */
const through = new Set<string>()
const set = (p: Partial<Answering>) => { answering = { ...answering, ...p }; listeners.forEach((l) => l()) }
export const useAnswering = () => useSyncExternalStore(subscribe, () => answering, () => answering)
export const isThrough = (key: string) => through.has(key)
const without = <T,>(o: Record<string, T>, k: string) => { const { [k]: _, ...rest } = o; return rest }

/** One answer. It never waits for another: the next ask comes up while this one is on its way. */
export async function answer(key: string, body: { ask: string; at: number; option: string; words?: string }, title: string): Promise<boolean> {
  if (answering.going[key]) return false
  set({ going: { ...answering.going, [key]: { option: body.option, title } }, failed: without(answering.failed, key) })
  let why = ''
  try {
    const r = await fetch('api/momentum', { method: 'POST', headers: { 'content-type': 'application/json', 'x-shepherdr': '1' }, body: JSON.stringify({ do: 'answer', ...body }) })
    const v = (await r.json().catch(() => null)) as (MomentumShown & { error?: string }) | null
    if (r.ok && v?.state) through.add(key)
    else why = v?.error || (r.status >= 500 ? 'Shepherdr can’t be reached. Try again.' : "That didn't work.")
    if (v?.state) { const { error: _, ...now } = v; put({ now }) }
  } catch {
    // cut off on the way: it may have gone through, which the next look shows (the ask is gone then)
    why = 'The connection was lost. If your answer got through, this goes away by itself; else tap again.'
  }
  set({ going: without(answering.going, key), ...(why ? { failed: { ...answering.failed, [key]: why } } : {}) })
  if (why) void refresh()
  return !why
}
/** the setting: whether asks come up in Momentum's chat */
export async function setDecide(on: boolean) {
  if (data.busy) return
  put({ busy: 'decide' })
  try {
    const r = await fetch('api/momentum', { method: 'POST', headers: { 'content-type': 'application/json', 'x-shepherdr': '1' }, body: JSON.stringify({ do: 'decide', on }) })
    const v = (await r.json()) as MomentumShown & { error?: string }
    if (!r.ok || v.error) return void notice(v.error || "That didn't work.", { tone: 'error' })
    put({ now: v })
  } catch { notice("Shepherdr can't be reached.", { tone: 'error' }) } finally { put({ busy: null }) }
}

/** the focuses and the last call, from the memory page's API; none while that plugin is off or not there */
export async function refreshAlign() {
  const m = await ask('api/momentum/memory')
  const open = (m?.memory?.focuses ?? []).filter((f: any) => f.status === 'open').sort((a: any, b: any) => a.rank - b.rank)
  put({ align: m?.memory ? { focuses: open.map((f: any) => ({ id: f.id, title: String(f.text).trim().split('\n')[0]!, space: f.space ?? null })), lastCall: Math.max(0, ...(m.calls ?? []).map((c: any) => Number(c.at) || 0)) || null } : null })
}

function subscribe(l: () => void) {
  listeners.add(l)
  if (!timer) {
    timer = setInterval(() => void refresh(), EVERY)
    document.addEventListener('visibilitychange', refresh)
    void refresh()
  }
  return () => {
    listeners.delete(l)
    if (listeners.size || !timer) return
    clearInterval(timer)
    timer = null
    document.removeEventListener('visibilitychange', refresh)
  }
}
/** the same outside a component */
export const current = () => data
export const useMomentum = () => useSyncExternalStore(subscribe, () => data, () => data)

/** One tap: sent, then what the service says it is now. A no comes back as a notice, and nothing changes here. */
export async function tap(action: string, more: Record<string, unknown> = {}, done?: string | ((v: MomentumShown) => string)) {
  if (data.busy) return
  put({ busy: action })
  try {
    const r = await fetch('api/momentum', { method: 'POST', headers: { 'content-type': 'application/json', 'x-shepherdr': '1' }, body: JSON.stringify({ action, ...more }) })
    const v = (await r.json()) as MomentumShown & { error?: string }
    if (!r.ok || v.error) return void notice(v.error || "That didn't work.", { tone: 'error' })
    const { failed, ...now } = v
    put({ now })
    if (failed?.length) notice(`Not reached: ${failed.map((f) => `“${f.title}”`).join(', ')}. ${failed[0]!.why}`, { tone: 'error' })
    else if (done) notice(typeof done === 'string' ? done : done(now))
  } catch {
    notice("Shepherdr can't be reached.", { tone: 'error' })
  } finally {
    put({ busy: null })
    void refresh()
  }
}

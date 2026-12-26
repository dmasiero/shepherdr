// The Alignment Call, step by step: talk (or type) for as long as you like, the recap, a short wrap-up, saved to
// Momentum's memory. It lives beside the page, not in a view, so leaving the screen and coming back finds it as it was.
// Until "I'm done" the call is on this device (sound.ts); from then on the service holds it (service/momentum/call.ts).
import { useSyncExternalStore } from 'react'
import { getDraft, getState, holdReload, notice, setDraft, setUI, subscribe as onApp } from '@client/kernel.ts'
import { stayAwake } from '@client/awake.ts'
import { isDictating } from '@client/dictate.tsx'
import { keyOf, place, type Placed } from '@shared/momentum.ts'
import { everything } from '@shared/view.ts'
import { sayTyped, startCall } from '../voice/call.ts'
import { endCall } from '../voice/client.tsx'
import { stepOf, type Change, type Draft, type Step } from './steps.ts'
import { deviceStore, Recorder, type Kept, type MicState, type SoundStore } from './sound.ts'

export interface Flow {
  step: Step
  kept: Kept | null
  mic: MicState
  trouble: string | null
  /** what went wrong, said beside Try again; the recording or the draft is kept */
  error: string | null
  draft: Draft | null
  busy: 'sending' | 'reply' | 'saving' | null
  /** the recap is written, every call; "Hear it instead" has it read out and the wrap-up as a voice call, for this call only */
  mode: 'spoken' | 'written'
  saved: { focuses: { id: string; space: string | null; text: string }[]; changes: Change[] } | null
}
/** the box's words (client.tsx) */
export const BOX = 'momentum-call'
const OPEN = 'shepherdr.mcall.open'
const keepIn = (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v) } catch { /* a private window */ } }
const readIn = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }
const fresh = (): Flow => ({ step: 'before', kept: null, mic: 'off', trouble: null, error: null, draft: null, busy: null, saved: null, mode: 'written' })

let flow: Flow = fresh()
const listeners = new Set<() => void>()
const set = (p: Partial<Flow>) => { flow = { ...flow, ...p }; for (const l of listeners) l(); holds() }
export const useFlow = () => useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), () => flow, () => flow)
export const flowNow = () => flow

let store: SoundStore | null = null
const device = () => (store ??= deviceStore())
/** tests give their own */
export const keepOn = (s: SoundStore) => void (store = s)
let recorder: Recorder | null = null
export const micSample = () => recorder?.sample() ?? { level: 0, who: null }
export const secsNow = () => recorder?.secs() ?? flow.kept?.secs ?? 0

/** the screen stays on while it records; the page never reloads itself while anything is on its way */
let awake: (() => void) | null = null
let noReload: (() => void) | null = null
function holds() {
  const rec = flow.mic === 'on' || flow.mic === 'asking'
  if (rec && !awake) awake = stayAwake()
  if (!rec && awake) { awake(); awake = null }
  const any = rec || !!flow.busy
  if (any && !noReload) noReload = holdReload()
  if (!any && noReload) { noReload(); noReload = null }
}

/* ---------- the service ---------- */

class Answer extends Error {}
const at = (id = '') => `api/momentum/call${id ? `/${id}` : ''}`
async function ask<T>(path: string, init?: RequestInit): Promise<T> {
  let r: Response
  try { r = await fetch(path, init && { ...init, headers: { 'x-shepherdr': '1', ...init.headers } }) } catch { throw new Error("Can't reach Shepherdr.") }
  const body = (await r.json().catch(() => null)) as ({ error?: string } & T) | null
  // the service's own no, and not a proxy's 502 page
  if (!r.ok) throw body?.error ? new Answer(body.error) : new Error("Can't reach Shepherdr.")
  if (!body) throw new Error("Can't reach Shepherdr.")
  return body
}
const post = <T = { call: Draft }>(id: string, body: object) => ask<T>(at(id), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const words = (e: unknown) => (e instanceof Error && e.message ? e.message : 'That did not work.')
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** your moves on their way to the service, done again on whatever comes back meanwhile; how many there were */
let moves: Placed[] = []
let made = 0
let sent: Promise<unknown> = Promise.resolve()
const withMoves = (d: Draft): Draft => (moves.length ? { ...d, focuses: moves.reduce((l, m) => place(l, m), d.focuses) } : d)
function got(d: Draft, step: Step = stepOf(d)) { set({ draft: withMoves(d), step, error: d.error, kept: null }); landed(d) }

/** fork: (Shepherdr review, part two) an answer typed in the wrap-up, until the service has it; `n`: how many you had said before it */
let unsent: { call: string; text: string; n: number } | null = null
const yours = (d: Draft) => d.wrapup.filter((w) => w.who === 'you' && !w.hand)
const has = (d: Draft, u: { text: string; n: number }) => yours(d).slice(u.n).some((w) => w.text === u.text.slice(0, 8000).trim())
/** it never got there (the connection dropped): back in the box, not gone with the line it showed as */
function landed(d: Draft) {
  const u = unsent
  if (!u || u.call !== d.id) return
  if (has(d, u)) return void (unsent = null)
  if (flow.busy || d.busy) return
  unsent = null
  setDraft(BOX, [u.text, getDraft(BOX)].filter((x) => x.trim()).join('\n'))
  notice("Your answer didn't get there. It's back in the box.", { tone: 'error' })
}

/** looks again until the service is done with what it does */
let looking = false
async function look() {
  if (looking) return
  looking = true
  try {
    for (;;) {
      const id = flow.draft?.id
      if (!id || flow.step === 'saved') return
      let r: { call: Draft | null; saved?: boolean }
      await sent
      const was = made
      try { r = await ask(at(id)) } catch { await wait(2000); if (!getState().ui.mcall) return; continue }
      if (flow.draft?.id !== id || flow.busy === 'saving') return
      // you moved one since it was asked: what it says is older
      if (was !== made) continue
      if (!r.call) return r.saved ? set({ ...fresh(), step: 'saved', saved: { focuses: flow.draft.focuses.map((f) => ({ ...f })), changes: flow.draft.changes } }) : set(fresh())
      // a wrap-up already on screen stays there
      got(r.call, flow.step === 'wrap' ? 'wrap' : stepOf(r.call))
      if (!r.call.busy) return
      await wait(1000)
    }
  } finally { looking = false }
}

/** hands the recording over; its sound goes from this device only once the service says it has the words */
async function deliver() {
  const k = flow.kept
  if (!k || flow.busy) return
  // fork: (Shepherdr review, part two) thrown away meanwhile: nothing of it comes back, and a new call is left alone
  const mine = () => flow.kept?.id === k.id || flow.draft?.id === k.id
  set({ busy: 'sending', error: null, step: 'reading' })
  try {
    for (;;) {
      // sent before, and only the answer was lost: never sent or written down twice
      const r = await ask<{ call: Draft | null; busy?: string | null; saved?: boolean }>(at(k.id))
      if (!mine()) return
      if (r.busy === 'words') { await wait(1000); continue }
      let d = r.call
      if (!d && !r.saved) {
        const form = new FormData()
        form.set('meta', JSON.stringify({ at: k.at, secs: Math.round(k.secs), notes: k.notes }))
        for (const p of await device().sound(k.id)) form.append('sound', p, 'sound')
        if (!mine()) return
        d = (await ask<{ call: Draft }>(`${at(k.id)}/present`, { method: 'POST', body: form })).call
      }
      await device().drop(k.id).catch(() => undefined)
      if (!mine()) return
      recorder = null
      if (d) got(d)
      else set(fresh())
      return void look()
    }
  } catch (e) {
    if (mine()) set({ error: `${words(e)}${e instanceof Answer ? '' : ' Your recording is kept on this device.'}` })
  } finally { if (mine()) set({ busy: null }) }
}

/* ---------- talking ---------- */

const newId = () => `${new Date().toISOString().slice(0, 10)}-${crypto.randomUUID().slice(0, 8)}`
function ensure(): Recorder {
  if (recorder && recorder.call === flow.kept) return recorder
  const call = flow.kept ?? { id: newId(), at: Date.now(), secs: 0, pieces: 0, notes: [], done: false }
  recorder = new Recorder(device(), call, {
    state: (mic) => set({ mic }),
    trouble: (trouble) => {
      const was = flow.trouble
      set({ trouble })
      // the screen may be off or in a pocket: felt and seen at once
      if (trouble && trouble !== was) { navigator.vibrate?.([200, 100, 200]); if (document.visibilityState !== 'visible' || !getState().ui.mcall) notice(trouble, { tone: 'error' }) }
    },
    tick: () => { for (const l of ticks) l() },
  })
  set({ kept: call })
  return recorder
}
const ticks = new Set<() => void>()
/** the recording's time, told as it goes by */
export const useSecs = () => useSyncExternalStore((l) => (ticks.add(l), listeners.add(l), () => { ticks.delete(l); listeners.delete(l) }), () => Math.floor(secsNow()), () => 0)

export function record() {
  if (getState().ui.call || isDictating()) return void notice('The microphone is in use. Finish that first.')
  const r = ensure()
  set({ step: 'present', error: null })
  void r.start()
}
export const pause = () => recorder?.pause()
export function addNote(text: string) {
  const t = text.trim()
  if (!t) return
  const r = ensure()
  r.call.notes = [...r.call.notes, { s: Math.floor(r.secs()), text: t }]
  void r.keep().then((ok) => { if (!ok) notice("That note couldn't be saved on this device. Keep this page open until you're done.", { tone: 'error' }) })
  set({ step: 'present' })
}
export async function done() {
  const r = ensure()
  set({ step: 'reading', error: null })
  await r.stop()
  r.call.done = true
  await r.keep()
  await deliver()
}
/** back from a recording that couldn't be written down, to say more */
export function more() {
  if (!flow.kept) return
  ensure().call.done = false
  void recorder!.keep()
  set({ step: 'present', error: null })
}

/* ---------- the recap and the wrap-up ---------- */

export function setMode(mode: Flow['mode']) { set({ mode }) }
export function again() {
  if (flow.kept) return void deliver()
  const d = flow.draft
  if (!d) return
  if (d.ending) return void end()
  if (!d.recap.length) return act({ action: 'recap' }, 'reading')
  if (unsent?.call === d.id) return void resend(unsent)
  act({ action: 'reply', text: '' }, 'wrap')
}
/** fork: (Shepherdr review, part two) the answer that didn't get there, sent again, unless only the service's answer to it was lost */
async function resend(u: NonNullable<typeof unsent>) {
  if (flow.busy) return
  set({ busy: 'reply', error: null })
  let r: { call: Draft | null }
  try { r = await ask(at(u.call)) } catch (e) { if (flow.draft?.id === u.call) set({ busy: null, error: words(e) }); return }
  if (flow.draft?.id !== u.call) return
  set({ busy: null })
  if (r.call && !r.call.busy && !has(r.call, u)) return act({ action: 'reply', text: u.text }, 'wrap')
  if (r.call) got(r.call, 'wrap')
  void look()
}
/** asked of the service; its progress is looked at meanwhile (the answer itself can take a minute) */
function act(body: object, step: Step) {
  const d = flow.draft
  if (!d || flow.busy) return
  set({ busy: 'reply', error: null, step })
  const was = made
  void post(d.id, body).then((r) => { if (flow.draft?.id === d.id) got(r.call, step === 'wrap' ? 'wrap' : undefined) }, (e) => { if (flow.draft?.id === d.id) set({ error: words(e) }) })
    .finally(() => { if (flow.draft?.id !== d.id) return; set({ busy: null }); if (flow.error || was !== made) void look() })
}
export function reply(text: string) {
  const t = text.trim(), d = flow.draft
  if (!t || !d || flow.busy) return false
  // on the voice call: the voice answers it
  if (getState().ui.call) return sayTyped(t)
  unsent = { call: d.id, text: t, n: yours(d).length }
  set({ draft: { ...d, wrapup: [...d.wrapup, { who: 'you', text: t }], suggest: [] } })
  act({ action: 'reply', text: t }, 'wrap')
  return true
}
/** a focus has another place (`order`: the list as you see it now): so at once, also while an answer is on its way */
export function move(key: string, order: string[]) {
  const d = flow.draft, i = order.indexOf(key)
  if (!d || i < 0 || flow.busy === 'saving') return
  if (!d.focuses.some((f) => keyOf(f) === key)) return void notice('That one just came off the list.')
  const m: Placed = { key, after: order[i - 1] ?? null, before: order[i + 1] ?? null }
  made++
  moves = [...moves, m]
  set({ draft: withMoves(d) })
  sent = sent.then(() => post(d.id, { action: 'move', ...m })).then(() => null, (e) => words(e))
    .then((bad) => { moves = moves.filter((x) => x !== m); if (bad) { notice(bad, { tone: 'error' }); void look() } })
}
/** a row is under your finger: a call that ends meanwhile (its voice hung up) waits for where you put it */
let held = false
let after: (() => void) | null = null
export function hold(on: boolean) {
  held = on
  if (on || !after) return
  setTimeout(after)
  after = null
}
export function wrapUp(voice: boolean) {
  set({ step: 'wrap', error: null })
  if (voice) talk()
}
/** the wrap-up by voice: the same call as Talk to Shepherdr's, about this list only */
export function talk() {
  const d = flow.draft
  if (!d || flow.busy || getState().ui.call) return
  if (isDictating()) return void notice('The microphone is in use. Finish that first.')
  setUI({ call: true, callMuted: false })
  if (getState().snap?.demo) return
  const off = (why: string | null) => { endCall(); if (why) set({ error: why }); void look() }
  void startCall(null, (m) => off(m), () => ({ ok: false, why: 'not on this call' }), () => undefined,
    // its own hang-up, after your yes: the call is done; anything else leaves the wrap-up open, to go on by typing
    (why) => { endCall(); if (why) { set({ error: null }); notice(`Voice ended: ${why}.`); void look() } else void end() },
    { title: 'Alignment Call', hangUp: () => { endCall(); void look() }, mute: () => undefined }, () => endCall(), null,
    { id: d.id, said: () => void look() }).catch(() => off('Audio could not start on this device.'))
}
export async function end(asIs = false) {
  const d = flow.draft
  if (!d || flow.busy) return
  if (getState().ui.call) endCall()
  if (held) { after = () => void end(asIs); return }
  set({ busy: 'saving', error: null, step: 'wrap' })
  try {
    await sent
    const r = await post<{ focuses: NonNullable<Flow['saved']>['focuses']; changes: Change[] }>(d.id, { action: 'end', asIs })
    set({ ...fresh(), step: 'saved', saved: { focuses: r.focuses, changes: r.changes } })
  } catch (e) {
    set({ busy: null, error: words(e), draft: { ...(flow.draft ?? d), ending: true } })
    if (!(e instanceof Answer)) void look()
  }
}
/** the whole call thrown away, here and on the service */
export async function throwAway() {
  const d = flow.draft, k = flow.kept
  try {
    await recorder?.stop()
    // fork: (Shepherdr review, part two) the service first, also when the recording is only on its way there; one that can't be
    // reached matters only while it may have it
    if (d) await post(d.id, { action: 'drop' })
    else if (k?.done) await post(k.id, { action: 'drop' }).catch((e) => { if (flow.busy || e instanceof Answer) throw e })
    if (k) await device().drop(k.id)
  } catch (e) { return void notice(words(e), { tone: 'error' }) }
  recorder = null
  unsent = null
  setDraft(BOX, '')
  set(fresh())
  setUI({ mcall: false })
  notice('The call is thrown away')
}

/* ---------- on and off the screen ---------- */

/** a call is kept, here or on the service: the button says Continue */
export const going = () => !!(flow.kept || flow.draft) && flow.step !== 'saved'

let placed = { at: '', pane: null as string | null, task: null as string | null }
export function open() {
  const { ui, snap } = getState()
  if (ui.mcall || !snap) return
  if (ui.call) return void notice('End your voice call first.')
  if (flow.step === 'saved') flow = fresh()
  // it takes Everything's chat's place; a phone's screen it covers whole
  const home = everything(snap)?.id ?? ui.at
  setUI({ mcall: true, at: home, max: null, artWide: false, drawer: false, search: false, settings: null, momentum: null })
  const now = getState().ui
  placed = { at: now.at, pane: now.pane, task: now.task }
  keepIn(OPEN, '1')
  if (going()) { if (flow.draft) void look(); return }
  void find()
}
/** the call that was going: this device's recording first, else the one the service holds (from any device) */
export async function find() {
  const k = await device().newest().catch(() => null)
  if (going()) return
  if (k) {
    set({ kept: k, step: 'present', mic: 'paused' })
    if (k.done) void deliver()
    return
  }
  const r = await ask<{ call: Draft | null }>(at()).catch(() => null)
  if (r?.call && !going() && flow.step === 'before') { got(r.call); void look() }
}
export const leave = () => setUI({ mcall: false })

function left() {
  keepIn(OPEN, null)
  if (getState().ui.call && flow.step === 'wrap') endCall()
  if (flow.step === 'saved') return void set(fresh())
  if (recorder && (flow.mic === 'on' || flow.mic === 'asking' || flow.mic === 'paused')) void recorder.stop()
  if (going()) notice(flow.step === 'present' ? 'Your call is paused and kept' : 'Your call is kept')
}

/** once, as the app starts: follows the screen, finds a kept call, and puts an open one back after a reload */
export function watch() {
  let was = getState().ui.mcall
  let found = false
  onApp(() => {
    const { ui, snap } = getState()
    if (snap && !found) {
      found = true
      if (readIn(OPEN)) open()
      else void find()
    }
    const on = getState().ui.mcall
    if (was && !on) { was = false; return left() }
    was = on
    // another space, a task or an artifact took its place: the call steps aside, paused and kept
    if (on && ui.mcall && placed.at && (ui.at !== placed.at || ui.max || ui.artWide || (ui.phone && (ui.pane !== placed.pane || ui.task !== placed.task)))) leave()
  })
  addEventListener('online', () => { if (flow.kept?.done && flow.error) void deliver() })
}

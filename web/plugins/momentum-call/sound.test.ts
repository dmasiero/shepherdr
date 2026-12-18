// The Alignment Call's recording: every second in the store as it comes, going on after a reload, and a microphone that
// stops is said at once. The browser's parts are stand-ins; the store outlives the recorder as a device's does.
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { joined, Recorder, SAY, STALL_MS, type Kept, type MicState, type Piece, type SoundStore } from './sound.ts'

class Track { readyState = 'live'; enabled = true; onended: (() => void) | null = null; onmute: (() => void) | null = null; onunmute: (() => void) | null = null; stop() { this.readyState = 'ended' } }
class Rec {
  static all: Rec[] = []
  static isTypeSupported = (t: string) => t.includes('webm')
  state = 'inactive'; mimeType = 'audio/webm'
  ondataavailable: ((e: { data: Blob }) => void) | null = null; onstop: (() => void) | null = null; onerror: (() => void) | null = null
  constructor(public stream: unknown, public opts: unknown) { Rec.all.push(this) }
  start() { this.state = 'recording' }
  say(t: string) { this.ondataavailable?.({ data: new Blob([t], { type: 'audio/webm' }) }) }
  pause() { this.state = 'paused' }
  resume() { this.state = 'recording' }
  requestData() { /* nothing more */ }
  stop() { if (this.state === 'inactive') return; this.state = 'inactive'; this.say('|'); this.onstop?.() }
}
const g = globalThis as any
const was = { rec: g.MediaRecorder, md: Object.getOwnPropertyDescriptor(g.navigator, 'mediaDevices') }
let tracks: Track[] = []
let refuse = false
beforeEach(() => {
  Rec.all = []; tracks = []; refuse = false
  g.MediaRecorder = Rec
  Object.defineProperty(g.navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => { if (refuse) throw new Error('denied'); const t = new Track(); tracks.push(t); return { getTracks: () => [t], getAudioTracks: () => [t] } } } })
})
afterEach(() => { g.MediaRecorder = was.rec; if (was.md) Object.defineProperty(g.navigator, 'mediaDevices', was.md); else delete g.navigator.mediaDevices })

function memory() {
  const calls = new Map<string, Kept>(), pieces: Piece[] = []
  const s: SoundStore = {
    async save(c) { calls.set(c.id, structuredClone(c)) },
    async add(p, c) { pieces.push(p); calls.set(c.id, structuredClone(c)) },
    async newest() { return structuredClone([...calls.values()].sort((a, b) => b.at - a.at)[0] ?? null) },
    async sound(id) { return joined(pieces.filter((p) => p.call === id)) },
    async drop(id) { calls.delete(id); for (let i = pieces.length - 1; i >= 0; i--) if (pieces[i]!.call === id) pieces.splice(i, 1) },
  }
  return { s, pieces }
}
const call = (): Kept => ({ id: 'c1', at: 1, secs: 0, pieces: 0, notes: [], done: false })
function rig(store: SoundStore, c: Kept) {
  const told = { state: [] as MicState[], trouble: [] as (string | null)[] }
  const t = { now: 0 }
  const r = new Recorder(store, c, { state: (s) => told.state.push(s), trouble: (w) => told.trouble.push(w), tick() {} }, () => t.now)
  return { r, told, t }
}
const texts = async (s: SoundStore) => Promise.all((await s.sound('c1')).map((b) => b.text()))
const settle = () => Bun.sleep(5)

test('pause and resume stay in one recording, and its time leaves the pause out', async () => {
  const { s } = memory()
  const { r, t } = rig(s, call())
  await r.start()
  t.now = 1000; Rec.all[0]!.say('a')
  t.now = 2000; r.pause()
  expect(tracks[0]!.enabled).toBe(false)
  t.now = 60_000; await r.start()
  t.now = 61_000; Rec.all[0]!.say('b')
  await r.stop()
  expect(Rec.all.length).toBe(1)
  expect(await texts(s)).toEqual(['ab|'])
  expect((await s.newest())!.secs).toBe(3)
  expect(tracks[0]!.readyState).toBe('ended')
})

test('a reload mid-sentence: what came before is there, and the call goes on from its time', async () => {
  const { s } = memory()
  const one = rig(s, call())
  await one.r.start()
  one.t.now = 1000; Rec.all[0]!.say('a')
  one.t.now = 2000; Rec.all[0]!.say('b')
  await settle()
  // the page is gone: no stop, no goodbye
  const kept = (await s.newest())!
  expect(kept).toMatchObject({ secs: 2, pieces: 1 })
  const two = rig(s, kept)
  await two.r.start()
  two.t.now = 1000; Rec.all[1]!.say('c')
  await two.r.stop()
  expect(await texts(s)).toEqual(['ab', 'c|'])
  expect((await s.newest())!.secs).toBe(3)
  await s.drop('c1')
  expect(await s.newest()).toBeNull()
  expect(await s.sound('c1')).toEqual([])
})

test('the microphone taken (a phone call) is said at once and taken back when it returns; ended, the call is paused', async () => {
  const { s } = memory()
  const { r, told, t } = rig(s, call())
  await r.start()
  t.now = 1000; Rec.all[0]!.say('a')
  tracks[0]!.onmute!()
  expect(told.trouble.at(-1)).toBe(SAY.quiet)
  tracks[0]!.onunmute!()
  expect(told.trouble.at(-1)).toBeNull()
  tracks[0]!.onended!()
  expect(told.trouble.at(-1)).toBe(SAY.gone)
  expect(r.state).toBe('paused')
  await settle()
  expect(await texts(s)).toEqual(['a|'])
  // Resume takes a fresh microphone
  await r.start()
  expect(r.state).toBe('on')
  expect(told.trouble.at(-1)).toBeNull()
  await r.stop()
})

test('no more sound without a word from the phone (the lock screen) is noticed by itself', async () => {
  const { s } = memory()
  const { r, told, t } = rig(s, call())
  await r.start()
  t.now = 1000; Rec.all[0]!.say('a')
  t.now = 1000 + STALL_MS + 1
  await Bun.sleep(300)
  expect(told.trouble.at(-1)).toBe(SAY.gone)
  // the silent stretch isn't counted as recorded
  expect(r.call.secs).toBe(1)
  await r.stop()
})

test('a full device stops it and says so; a blocked microphone too', async () => {
  const { s } = memory()
  const full = rig({ ...s, add: async () => { throw new DOMException('full', 'QuotaExceededError') } }, call())
  await full.r.start()
  Rec.all[0]!.say('a')
  await settle()
  expect(full.told.trouble.at(-1)).toBe(SAY.full)
  expect(full.r.state).toBe('paused')
  await full.r.stop()
  refuse = true
  const no = rig(s, call())
  await no.r.start()
  expect(no.told.trouble.at(-1)).toBe(SAY.no)
  expect(no.r.state).toBe('off')
})

test('left while the phone still asks for the microphone: it is let go, nothing records', async () => {
  const { s } = memory()
  const { r } = rig(s, call())
  const started = r.start()
  await r.stop()
  await started
  expect(Rec.all.length).toBe(0)
  expect(tracks.every((t) => t.readyState === 'ended')).toBe(true)
})

test('a typed note is on the device at once, not behind the sound still being saved', async () => {
  const { s } = memory()
  const { r } = rig({ ...s, add: () => new Promise(() => undefined) }, call())
  await r.start()
  Rec.all[0]!.say('a')
  r.call.notes = [{ s: 1, text: 'Phone first' }]
  expect(await r.keep()).toBe(true)
  expect((await s.newest())!.notes).toEqual([{ s: 1, text: 'Phone first' }])
  expect(await rig({ ...s, save: async () => { throw new Error('full') } }, call()).r.keep()).toBe(false)
  r.pause()
})

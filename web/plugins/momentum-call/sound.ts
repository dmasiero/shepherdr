// The Alignment Call's recording: kept on this device second by second as you talk (IndexedDB), so a reload, a crash or a
// lost connection loses at most the last second. One recording for the whole call: Pause and Resume go on in the same
// one; only a reload or a lost microphone starts a second piece, and the service joins them end to end before it is
// written down. Deleted once the words are saved.
import { levelOf, meter } from '@client/meter.ts'

export interface Note { s: number; text: string }
/** a call on this device, not handed to the service yet */
export interface Kept { id: string; at: number; secs: number; pieces: number; notes: Note[]; /** "I'm done" was tapped */ done: boolean }
export interface Piece { call: string; piece: number; n: number; type: string; data: ArrayBuffer }

export interface SoundStore {
  save(call: Kept): Promise<void>
  /** a second of sound, and how long the call is with it, in one step */
  add(p: Piece, call: Kept): Promise<void>
  newest(): Promise<Kept | null>
  sound(id: string): Promise<Blob[]>
  drop(id: string): Promise<void>
}

const ask = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) })
const settled = (t: IDBTransaction) => new Promise<void>((ok, no) => { t.oncomplete = () => ok(); t.onerror = t.onabort = () => no(t.error ?? new Error('The recording could not be saved.')) })

/** one Blob per piece, its seconds in order */
export function joined(list: Piece[]): Blob[] {
  const by = new Map<number, Piece[]>()
  for (const p of list) by.set(p.piece, [...(by.get(p.piece) ?? []), p])
  return [...by.entries()].sort((a, b) => a[0] - b[0]).map(([, ps]) => { const s = ps.sort((a, b) => a.n - b.n); return new Blob(s.map((p) => p.data), { type: s[0]!.type }) })
}

export function deviceStore(): SoundStore {
  let db: Promise<IDBDatabase> | null = null
  const open = () => (db ??= new Promise<IDBDatabase>((ok, no) => {
    const r = indexedDB.open('shepherdr-momentum', 1)
    r.onupgradeneeded = () => {
      r.result.createObjectStore('calls', { keyPath: 'id' })
      r.result.createObjectStore('sound', { keyPath: ['call', 'piece', 'n'] })
    }
    r.onsuccess = () => ok(r.result)
    r.onerror = () => { db = null; no(r.error) }
  }))
  const of = (id: string) => IDBKeyRange.bound([id], [id, []])
  return {
    async save(call) { const t = (await open()).transaction('calls', 'readwrite'); t.objectStore('calls').put(call); await settled(t) },
    async add(p, call) { const t = (await open()).transaction(['calls', 'sound'], 'readwrite'); t.objectStore('sound').put(p); t.objectStore('calls').put(call); await settled(t) },
    async newest() { const all = await ask<Kept[]>((await open()).transaction('calls').objectStore('calls').getAll()); return all.sort((a, b) => b.at - a.at)[0] ?? null },
    async sound(id) { return joined(await ask<Piece[]>((await open()).transaction('sound').objectStore('sound').getAll(of(id)))) },
    async drop(id) { const t = (await open()).transaction(['calls', 'sound'], 'readwrite'); t.objectStore('sound').delete(of(id)); t.objectStore('calls').delete(id); await settled(t) },
  }
}

/** small enough for a phone's connection (about 15 MB an hour), plenty for speech */
const BITS = 32_000
const TYPES = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus']
/** no new second of sound for this long while recording: the phone stopped the microphone without a word */
export const STALL_MS = 5000

export type MicState = 'off' | 'asking' | 'on' | 'paused'
/** what a recording tells: its state, a problem to say at once (null: over), and time going by */
export interface Tell { state(s: MicState): void; trouble(words: string | null): void; tick(): void }

export const SAY = {
  none: "This browser can't record. Type instead, or open Shepherdr in Chrome or Safari.",
  no: 'The microphone is blocked for this page. Allow it in the browser, then tap Resume.',
  gone: 'The microphone stopped. Everything until then is saved. Tap Resume to go on.',
  quiet: "Your phone has taken the microphone: it hears nothing right now.",
  full: "This device has no room for more sound. Everything until now is saved.",
}

/** The microphone into the store. `call` is the caller's own record of the call: its time and pieces grow here. */
export class Recorder {
  state: MicState = 'off'
  private rec: MediaRecorder | null = null
  private stream: MediaStream | null = null
  private ctx: AudioContext | null = null
  private level: AnalyserNode | null = null
  private writes: Promise<void> = Promise.resolve()
  private watch: ReturnType<typeof setInterval> | null = null
  private from = 0
  private base = 0
  private heard = 0
  private asked = 0

  constructor(private store: SoundStore, public call: Kept, private tell: Tell, private now = () => performance.now()) {}

  /** how long is recorded, to now */
  secs() { return this.state === 'on' ? this.base + (this.now() - this.from) / 1000 : this.call.secs }
  sample = () => ({ level: this.state === 'on' ? levelOf(this.level) : 0, who: 'you' as const })
  private set(s: MicState) { this.state = s; this.tell.state(s) }

  async start() {
    if (this.state === 'on' || this.state === 'asking') return
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) return this.tell.trouble(SAY.none)
    this.tell.trouble(null)
    if (this.rec?.state === 'paused' && this.stream?.getAudioTracks().some((t) => t.readyState === 'live')) {
      this.stream.getAudioTracks().forEach((t) => (t.enabled = true))
      this.rec.resume()
      void this.ctx?.resume().catch(() => undefined)
      return this.going()
    }
    this.letGo()
    const mine = ++this.asked
    this.set('asking')
    // made in the tap itself: Android keeps one made later silent
    let ctx: AudioContext | null = null
    try { ctx = new AudioContext(); void ctx.resume().catch(() => undefined) } catch { /* no wave, the recording goes on */ }
    let stream: MediaStream
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } }) } catch {
      void ctx?.close().catch(() => undefined)
      if (mine !== this.asked) return
      this.set(this.call.pieces ? 'paused' : 'off')
      return this.tell.trouble(SAY.no)
    }
    // left, or done, while the phone asked
    if (mine !== this.asked) { stream.getTracks().forEach((t) => t.stop()); void ctx?.close().catch(() => undefined); return }
    const type = TYPES.find((t) => MediaRecorder.isTypeSupported(t))
    const rec = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: BITS })
    const piece = this.call.pieces
    let n = 0
    this.rec = rec
    this.stream = stream
    rec.ondataavailable = (e) => {
      if (!e.data.size) return
      this.heard = this.now()
      const at = n++, secs = this.secs()
      this.writes = this.writes.then(async () => {
        const data = await e.data.arrayBuffer()
        Object.assign(this.call, { secs: Math.max(this.call.secs, secs), pieces: Math.max(this.call.pieces, piece + 1) })
        await this.store.add({ call: this.call.id, piece, n: at, type: e.data.type || rec.mimeType || type || 'audio/webm', data }, { ...this.call })
      }).catch(() => { if (this.rec === rec && this.state === 'on') { this.pause(); this.tell.trouble(SAY.full) } })
    }
    rec.onerror = () => this.lost(rec)
    for (const t of stream.getAudioTracks()) {
      t.onended = () => this.lost(rec)
      t.onmute = () => { if (this.rec === rec && this.state === 'on') this.tell.trouble(SAY.quiet) }
      t.onunmute = () => { if (this.rec === rec && this.state === 'on') this.tell.trouble(null) }
    }
    if (ctx) {
      this.ctx = ctx
      try {
        this.level = meter(ctx)
        const hush = ctx.createGain()
        hush.gain.value = 0
        ctx.createMediaStreamSource(stream).connect(this.level).connect(hush).connect(ctx.destination)
      } catch { this.level = null }
    }
    rec.start(1000)
    this.going()
  }
  private going() {
    this.base = this.call.secs
    this.from = this.heard = this.now()
    this.set('on')
    if (this.watch) clearInterval(this.watch)
    this.watch = setInterval(() => {
      this.tell.tick()
      if (this.now() - this.heard > STALL_MS) this.lost(this.rec)
    }, 250)
  }
  private hold() {
    this.call.secs = Math.max(this.call.secs, this.secs())
    if (this.watch) clearInterval(this.watch)
    this.watch = null
  }
  /** the microphone went by itself (a phone call, the lock screen): said at once, what came before it is kept */
  private lost(rec: MediaRecorder | null) {
    if (!rec || this.rec !== rec || this.state === 'off') return
    const talking = this.state === 'on'
    if (talking) this.call.secs = Math.max(this.call.secs, this.base + Math.max(0, this.heard - this.from) / 1000)
    if (this.watch) clearInterval(this.watch)
    this.watch = null
    // before the last of the sound comes: the silent stretch is not time recorded
    this.state = 'paused'
    this.letGo()
    this.set('paused')
    if (talking) this.tell.trouble(SAY.gone)
  }
  pause() {
    if (this.state !== 'on') return
    this.hold()
    try { this.rec?.requestData(); this.rec?.pause() } catch { /* ended */ }
    this.stream?.getAudioTracks().forEach((t) => (t.enabled = false))
    this.set('paused')
    void this.keep()
  }
  /** the recording stops and the microphone is let go; resolves once every second is in the store */
  async stop() {
    this.asked++
    if (this.state === 'on') this.hold()
    const rec = this.rec
    if (rec && rec.state !== 'inactive') await new Promise<void>((ok) => { const t = setTimeout(ok, 2000); rec.onstop = () => { clearTimeout(t); ok() }; try { rec.stop() } catch { ok() } })
    this.letGo()
    this.set(this.call.pieces || this.call.notes.length ? 'paused' : 'off')
    await this.writes
    await this.keep()
  }
  /** the call as it is now (a note typed), at once: never behind the sound still being saved. False: it wasn't kept */
  keep(): Promise<boolean> { return this.store.save({ ...this.call }).then(() => true, () => false) }
  private letGo() {
    const rec = this.rec
    this.rec = null
    if (rec && rec.state !== 'inactive') try { rec.stop() } catch { /* ended */ }
    this.stream?.getTracks().forEach((t) => { t.onended = t.onmute = t.onunmute = null; t.stop() })
    this.stream = null
    void this.ctx?.close().catch(() => undefined)
    this.ctx = null
    this.level = null
  }
}

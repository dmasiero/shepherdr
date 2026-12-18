// fork: (Shepherdr review, part two) the call's steps against the service's own (service/momentum/call.ts), over a link that can drop:
// a call thrown away stays away.
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AlignmentCalls, type CallDeps } from '../../../service/momentum/call.ts'
import { getDraft, setDraft, setUI } from '@client/kernel.ts'
import { addNote, BOX, done, flowNow, keepOn, throwAway } from './flow.ts'
import type { Kept, SoundStore } from './sound.ts'

const real = globalThis.fetch
let dir = '', calls: AlignmentCalls, link: 'up' | 'down' = 'up', posts: string[] = []
const here = new Map<string, Kept>()
const device: SoundStore = { async save(c) { here.set(c.id, structuredClone(c)) }, async add() {}, async newest() { return null }, async sound() { return [] }, async drop(id) { here.delete(id) } }
const until = async (f: () => unknown, ms = 4000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('never came'); await Bun.sleep(5) } }
const ONE = { recap: ['What I heard.'], say: 'Anything else?', suggest: [], bigPicture: [], over: [], focuses: [{ id: '', space: '', text: 'Checks first' }], changes: [] }
function service(over: Partial<CallDeps> = {}) {
  calls = new AlignmentCalls({ dir: () => dir, memory: { read: () => ({ bigPicture: [], focuses: [] }), apply() {}, remove() {} }, spaces: () => [], words: async () => '', distil: async () => structuredClone(ONE), speak: async () => new Blob(), ...over })
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'shep-flow-')); link = 'up'; posts = []; here.clear()
  keepOn(device)
  globalThis.fetch = (async (path: string, init?: RequestInit) => {
    if (link === 'down') throw new TypeError('Failed to fetch')
    if (init?.method === 'POST') posts.push(typeof init.body === 'string' ? init.body : 'the recording')
    return calls.route(new Request(`http://x/${path}`, init), `/${path}`)
  }) as any
  setUI({ mcall: true })
})
afterEach(async () => { link = 'up'; if (flowNow().kept || flowNow().draft) await throwAway(); globalThis.fetch = real; setUI({ mcall: false }); rmSync(dir, { recursive: true, force: true }) })
test('thrown away while it is written down: it does not come back, here or on another device', async () => {
  let go = () => {}
  service({ distil: async () => { await new Promise<void>((r) => { go = r }); return structuredClone(ONE) } })
  const sound = device.sound
  let up: (() => void) | null = null
  device.sound = async () => { await new Promise<void>((r) => { up = r }); return [] }
  try {
    addNote('Not for keeping')
    const sent = done()
    await until(() => up)
    expect([flowNow().busy, here.size]).toEqual(['sending', 1])
    setDraft(BOX, 'half a thought')
    await throwAway()
    up!()
    await sent
    expect(flowNow()).toMatchObject({ step: 'before', kept: null, draft: null, busy: null, error: null })
    expect([calls.open(), here.size, getDraft(BOX)]).toEqual([null, 0, ''])
  } finally { device.sound = sound }
  // and while the recap is made
  setUI({ mcall: true })
  addNote('Nor this')
  await done()
  expect(flowNow().draft?.busy).toBe('recap')
  await throwAway()
  go()
  await Bun.sleep(10)
  expect([flowNow().step, flowNow().draft, calls.open()]).toEqual(['before', null, null])
})

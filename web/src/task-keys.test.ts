// fork: Task keys work while typing: Next waiting task, Open beside and the two tile keys each have a chord beside the
// plain key, free in the app, that runs while the cursor is in a message box, and the cursor goes along.
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { getState, registry, setUI, type Command, type Registry } from './kernel.ts'
import { bound, handleKey, keysOf, resetPending, withCursor } from './commands.ts'
import { browserOwns, clashes, held } from './keys.ts'
import next from '@plugins/next/client.tsx'
import shortcuts from '@plugins/shortcuts/client.tsx'
import tiles from '@plugins/tiles/client.tsx'

const IDS = { 'next.waiting': ['N', 'KeyN'], 'tiles.beside': ['B', 'KeyB'], 'tiles.left': ['[', 'BracketLeft'], 'tiles.right': [']', 'BracketRight'] } as const
const ids = Object.keys(IDS) as (keyof typeof IDS)[]
const was = [...registry.commands]
const frame = globalThis.requestAnimationFrame
const ran: string[] = []
let all: Command[] = []

const el = (tagName: string, inside: string[]) => ({ tagName, isContentEditable: false, closest: (s: string) => (inside.includes(s) ? {} : null), blur() {}, getAttribute: () => null })
const body = el('BODY', [])
const box = el('TEXTAREA', ['.shell'])
const term = el('TEXTAREA', ['.shell', '[data-keys="own"]'])
let at = 0
const press = (code: string, alt: boolean, target: object) =>
  handleKey({ key: 'x', code, metaKey: false, ctrlKey: false, shiftKey: false, altKey: alt, target, timeStamp: (at += 100), defaultPrevented: false, isComposing: false, keyCode: 0 } as unknown as KeyboardEvent, false)
const config = (keys: Record<string, string[]> = {}, letters = true) =>
  Object.assign(getState(), { snap: { places: [], tasks: [{ id: 'A' }, { id: 'B' }], machines: [], config: { shortcuts: { keys, letters } } } })

beforeEach(() => {
  all = []
  const list = () => ({ push: () => 0 })
  const reg = { commands: all, header: list(), taskHeader: list(), taskMenu: list(), keys: list(), settings: list(), views: {} } as unknown as Registry
  for (const p of [next, tiles, shortcuts]) p.setup(reg)
  // what each runs is the browser's to show; here: which one a key runs
  registry.commands.splice(0, registry.commands.length, ...all.map((c) => ({ ...c, when: undefined, run: () => void ran.push(c.id) })))
  ran.length = 0
  resetPending()
  config()
  setUI({ search: false, settings: null })
})
afterEach(() => {
  registry.commands.splice(0, registry.commands.length, ...was)
  delete (globalThis as { document?: unknown }).document
  globalThis.requestAnimationFrame = frame
})

test('each task key has a plain key and a chord, free in the app and the browser', () => {
  const clash = clashes(bound(undefined, false))
  for (const id of ids) {
    const [plain, chord] = keysOf(id, undefined, false)
    expect(plain).toBe(IDS[id][0])
    expect(held(chord)).toBe(true)
    expect(clash.has(chord)).toBe(false)
    for (const mac of [true, false]) expect(browserOwns(chord, mac)).toBeNull()
  }
})

test('in a message box the chord runs and the plain key types; elsewhere both run; a terminal keeps both', () => {
  for (const id of ids) {
    const code = IDS[id][1]
    expect(press(code, false, box)).toBe(false)
    expect(press(code, true, box)).toBe(true)
    expect(press(code, false, body)).toBe(true)
    expect(press(code, true, term)).toBe(false)
    expect(press(code, false, term)).toBe(false)
  }
  expect(ran).toEqual(ids.flatMap((id) => [id, id]))
})

test("single letters off leaves the chords; a person's own keys replace both, and keep a key a default now has", () => {
  config({}, false)
  expect(press('KeyN', false, body)).toBe(false)
  expect(press('KeyN', true, body)).toBe(true)
  config({ 'next.waiting': ['Mod+J'], 'go.chat': ['Alt+B'] })
  expect(keysOf('next.waiting', undefined, false)).toEqual(['Mod+J'])
  expect(keysOf('tiles.beside', undefined, false)).toEqual(['B'])
  ran.length = 0
  press('KeyB', true, box)
  expect(ran).toEqual(['go.chat'])
})

test('the cursor goes along to the box of the task now in focus, and only from a box in the app itself', () => {
  const log: string[] = []
  const on = (name: string, inside: string[], chat?: string) => ({ ...el('TEXTAREA', inside), value: '', dataset: { box: chat }, focus: () => log.push(`focus ${name}`), blur: () => log.push(`blur ${name}`), setSelectionRange() {} })
  const a = on('a', ['.shell'], 'A/worker')
  const b = on('b', ['.shell'], 'B/worker')
  const dialog = on('dialog', ['[role="dialog"]'])
  const doc = { activeElement: a as object, querySelectorAll: () => [a, b] }
  Object.assign(globalThis, { document: doc })
  globalThis.requestAnimationFrame = ((f: FrameRequestCallback) => (f(0), 0)) as typeof requestAnimationFrame
  const go = (task: string | null) => { log.length = 0; withCursor(() => setUI({ pane: 'tasks', task })); return [...log] }
  setUI({ pane: 'tasks', task: 'A', max: null })
  expect(go('B')).toEqual(['focus b'])
  // the same task still (nothing else waits): the cursor stays where it is
  expect(go('B')).toEqual([])
  // the task list, to pick one from: no box, so it only leaves the old one
  expect(go(null)).toEqual(['blur a'])
  doc.activeElement = dialog
  expect(go('A')).toEqual([])
  doc.activeElement = body
  expect(go('B')).toEqual([])
  // the palette's own box: the command closes it
  doc.activeElement = on('palette', [])
  setUI({ search: true })
  expect(go('A')).toEqual(['focus a'])
})

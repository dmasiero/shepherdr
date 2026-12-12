import { afterEach, beforeEach, expect, test } from 'bun:test'
import { beside, follow, fromUrl, keep, MOST, next, roomFor, shown, step, TILE_MIN, toUrl, without, type Tile } from './tiles.ts'
import { limit } from './resize.ts'
import { closeTask, getState, go, installPlugins, maximize, minimize, openLink, openTask, setUI, togglePane, visibleChats } from './kernel.ts'
import type { Snapshot } from '@shared/types.ts'

const ui = (task: Tile, tiles: Tile[] = [], o: { max?: string | null; pane?: string | null } = {}) => ({ pane: 'tasks', task, tiles, max: null, ...o })

/* ---------- the rules ---------- */

test('open beside adds at the right end and takes the focus, up to three', () => {
  expect(beside(ui('A'), 'B', 3)).toEqual({ task: 'B', tiles: ['A', 'B'] })
  expect(beside(ui('A', ['A', 'B']), 'C', 3)).toEqual({ task: 'C', tiles: ['A', 'B', 'C'] })
  expect(beside(ui('A', ['A', 'B', 'C']), 'D', 3)).toBe('full')
  expect(MOST).toBe(3)
})

test('a task already shown only takes the focus, never twice', () => {
  expect(beside(ui('A', ['A', 'B']), 'A', 3)).toEqual({ task: 'A', tiles: ['A', 'B'] })
  expect(beside(ui('A'), 'A', 3)).toEqual({ task: 'A', tiles: [] })
  expect(follow(ui('A', ['A', 'B']), ui('B', ['A', 'B']))).toEqual({ task: 'B', tiles: ['A', 'B'] })
})

test('the task list is a tile too, one at most, and gives its place when there is no room for another', () => {
  expect(beside(ui('A'), null, 3)).toEqual({ task: null, tiles: ['A', null] })
  expect(beside(ui('A', ['A', null]), null, 3)).toEqual({ task: null, tiles: ['A', null] })
  expect(beside(ui(null), 'A', 3)).toEqual({ task: 'A', tiles: [null, 'A'] })
  expect(beside(ui(null, [null, 'A', 'B']), 'C', 3)).toEqual({ task: 'C', tiles: ['C', 'A', 'B'] })
  expect(beside(ui(null, [null, 'A']), 'B', 2)).toEqual({ task: 'B', tiles: ['B', 'A'] })
})

test('too narrow says so', () => {
  expect(beside(ui('A'), 'B', 1)).toBe('narrow')
  expect(beside(ui('A', ['A', 'B']), 'C', 2)).toBe('narrow')
  // the list alone never gives way to what was asked beside it
  expect(beside(ui(null), 'A', 1)).toBe('narrow')
})

test('room: a tile is never under its least, the chat and the 80% limit hold', () => {
  expect([1280, 1440, 1920, 2560, 5120].map((w) => roomFor(w, 240))).toEqual([1, 2, 3, 3, 3])
  // the list hidden makes room
  expect(roomFor(1280, 0)).toBe(2)
  // what roomFor says fits, the pane's own edge allows
  for (const w of [1280, 1440, 1700, 1920, 2560]) {
    const n = roomFor(w, 240)
    if (n > 1) expect(limit('tiles', 0, w, 0, 240, n * TILE_MIN)).toBeLessThanOrEqual(Math.min(w * 0.8, w - 240 - 360))
  }
})

test('a window made narrower shows as many as fit, the one in focus among them', () => {
  const t = ['A', 'B', 'C']
  expect(shown(ui('C', t), 3)).toEqual(t)
  expect(shown(ui('C', t), 2)).toEqual(['B', 'C'])
  expect(shown(ui('A', t), 2)).toEqual(['A', 'B'])
  expect(shown(ui('B', t), 1)).toEqual(['B'])
})

test('close: the next tile takes the focus; out of focus, the focus stays; one left is no tiles', () => {
  const t = ['A', 'B', 'C']
  expect(without(ui('B', t), 'B')).toEqual({ task: 'C', tiles: ['A', 'C'] })
  expect(without(ui('C', t), 'C')).toEqual({ task: 'B', tiles: ['A', 'B'] })
  expect(without(ui('A', t), 'C')).toEqual({ task: 'A', tiles: ['A', 'B'] })
  expect(without(ui('B', ['A', 'B']), 'B')).toEqual({ task: 'A', tiles: [] })
  expect(without(ui('A'), 'A')).toBeNull()
  expect(next(ui('A', ['A', null]), 'A')).toBeNull()
})

test('left and right stop at the ends and skip the maximized one', () => {
  const t = ['A', 'B', 'C']
  expect(step(ui('A', t), -1)).toBe('A')
  expect(step(ui('A', t), 1)).toBe('B')
  expect(step(ui('C', t), 1)).toBe('C')
  expect(step(ui('A', t, { max: 'B' }), 1)).toBe('C')
})

test('a deleted task leaves its tile', () => {
  const same = ui('A', ['A', 'B'])
  expect(keep(same, () => false).tiles).toBe(same.tiles)
  expect(keep(ui('A', ['A', 'B', 'C']), (id) => id === 'A')).toEqual({ task: 'B', tiles: ['B', 'C'] })
  expect(keep(ui('A', ['A', 'B']), (id) => id === 'A')).toEqual({ task: 'B', tiles: [] })
  expect(keep(ui('A', ['A', 'B']), () => true)).toEqual({ task: null, tiles: [] })
  expect(keep(ui('A'), () => true)).toEqual({ task: null, tiles: [] })
})

test('the address keeps them; a broken one is none', () => {
  expect(fromUrl(toUrl(['vm:A-1', null, 'B-2']), null)).toEqual(['vm:A-1', null, 'B-2'])
  expect(fromUrl('A,B', 'C')).toEqual([])
  expect(fromUrl('A,A', 'A')).toEqual([])
  expect(fromUrl(null, 'A')).toEqual([])
})

/* ---------- the kernel keeps them ---------- */

const start = (task: Tile, tiles: Tile[], o = {}) => setUI({ phone: false, at: 'shop', pane: 'tasks', max: null, art: null, artBack: null, task, tiles, ...o })
const now = () => { const { task, tiles, pane, max } = getState().ui; return { task, tiles, pane, max } }
// openLink reads the page's address, which a test has none of
const had = Object.getOwnPropertyDescriptor(globalThis, 'location')
beforeEach(() => void Object.defineProperty(globalThis, 'location', { value: { href: 'http://x/', pathname: '/' }, configurable: true }))
afterEach(() => {
  if (had) Object.defineProperty(globalThis, 'location', had)
  else delete (globalThis as { location?: unknown }).location
})
afterEach(() => setUI({ pane: null, task: null, tiles: [], max: null, art: null, artBack: null }))

test('a plain click opens in the tile in focus; one already shown is focused', () => {
  start('B', ['A', 'B'])
  openTask('C')
  expect(now()).toEqual({ task: 'C', tiles: ['A', 'C'], pane: 'tasks', max: null })
  openTask('A')
  expect(now()).toEqual({ task: 'A', tiles: ['A', 'C'], pane: 'tasks', max: null })
  // Back to tasks: the list in that tile
  setUI({ task: null })
  expect(now().tiles).toEqual([null, 'C'])
})

test('with one task open nothing else is kept', () => {
  start('A', [])
  openTask('B')
  expect(now()).toEqual({ task: 'B', tiles: [], pane: 'tasks', max: null })
  go('blog')
  expect(now().task).toBeNull()
  openTask('B')
  closeTask('B')
  expect(now()).toEqual({ task: null, tiles: [], pane: null, max: null })
})

test('Next waiting and links open in the tile in focus; another space leaves the tiles', () => {
  start('B', ['A', 'B'])
  openLink('http://x/?place=blog&task=C&focus=q1', true)
  expect(now().tiles).toEqual(['A', 'C'])
  go('shop')
  openLink('http://x/?place=blog')
  expect(now()).toEqual({ task: 'C', tiles: ['A', 'C'], pane: 'tasks', max: null })
})

test('maximize and minimize: the others stay, and it comes back in its place', () => {
  start('A', ['A', 'B', 'C'])
  maximize('A')
  expect(now()).toEqual({ task: 'B', tiles: ['A', 'B', 'C'], pane: 'tasks', max: 'A' })
  // the middle moves on to another task: that one takes A's place
  openLink('http://x/?place=shop&max=D')
  expect(now()).toEqual({ task: 'B', tiles: ['D', 'B', 'C'], pane: 'tasks', max: 'D' })
  minimize()
  expect(now()).toEqual({ task: 'D', tiles: ['D', 'B', 'C'], pane: 'tasks', max: null })
})

test('the pane closed or showing something else lets them go', () => {
  start('A', ['A', 'B'])
  togglePane('artifacts')
  expect(now()).toEqual({ task: null, tiles: [], pane: 'artifacts', max: null })
  start('A', ['A', 'B'])
  togglePane('tasks')
  expect(now()).toEqual({ task: null, tiles: [], pane: null, max: null })
})

test('every tile is a chat the server keeps fresh', () => {
  const snap = { places: [{ id: 'shop', chat: 'shop/assistant' }], tasks: ['A', 'B', 'C'].map((id) => ({ id, place: 'shop' })) } as unknown as Snapshot
  start('A', ['A', 'B', null])
  expect(visibleChats(getState().ui, snap)).toEqual(['shop/assistant', 'A/worker', 'B/worker'])
})

test('switched off, tiles left in the address are forgotten', () => {
  start('A', ['A', 'B'])
  installPlugins([], ['tiles'])
  expect(now().tiles).toEqual(['A', 'B'])
  installPlugins([], [])
  expect(now()).toEqual({ task: 'A', tiles: [], pane: 'tasks', max: null })
  closeTask('A')
  expect(now().pane).toBeNull()
})

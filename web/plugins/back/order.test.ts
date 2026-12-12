import { expect, test } from 'bun:test'
import type { Snapshot } from '@shared/types.ts'
import { hrefOf, recent, restore, settle, SHOWN, spaceOf, spotOf, STAY, visit, type Spot, type Trail } from './order.ts'

const snap = {
  everything: 'ev',
  places: [{ id: 'ev', name: 'Everything' }, { id: 'shop', name: 'shop' }, { id: 'blog', name: 'blog' }],
  tasks: [...'ABCDEFGHIJ'].map((id) => ({ id, name: id, place: id === 'B' ? 'blog' : 'shop' })),
} as unknown as Snapshot
const A: Spot = { place: 'shop', task: 'A' }
const B: Spot = { place: 'blog', task: 'B' }
const shop: Spot = { place: 'shop' }
const blog: Spot = { place: 'blog' }
const empty: Trail = { now: null, past: [] }
/** each place looked at for `for` ms, in order */
const walk = (steps: [Spot, number][], from = empty, t = 1_000_000) => steps.reduce(([trail, at], [s, stay]) => [visit(trail, s, at), at + stay] as const, [from, t] as const)[0]
const ids = (t: Trail, s = snap) => recent(t, s).map((x) => x.task ?? `#${x.place}`)
/** what the key does: the one on screen counts, then the last one opens */
const flip = (t: Trail, at = 9_000_000) => visit(settle(t), recent(t, snap)[0], at)

test('back flips between the last two, across spaces, again and again', () => {
  let t = walk([[A, 1], [B, 1]])
  expect(t.now).toMatchObject(B)
  t = flip(t)
  expect(t.now).toMatchObject(A)
  t = flip(t)
  expect(t.now).toMatchObject(B)
  t = flip(t)
  expect(t.now).toMatchObject(A)
})

test("a space's chat passed through on the way doesn't count; one you stayed in does", () => {
  expect(ids(walk([[A, 1], [blog, STAY - 1], [B, 1]]))).toEqual(['A'])
  expect(ids(walk([[A, 1], [blog, STAY], [B, 1]]))).toEqual(['#blog', 'A'])
  // passed through again: it keeps its older place
  expect(ids(walk([[shop, STAY], [A, 1], [shop, 10], [B, 1]]))).toEqual(['A', '#shop'])
})

test('back from a space you only just opened returns to it', () => {
  const t = flip(walk([[A, 1], [blog, 10]]))
  expect(t.now).toMatchObject(A)
  expect(flip(t).now).toMatchObject(blog)
})

test('the list: newest first, each once, never the one on screen, eight at most', () => {
  const t = walk([...'ABCDEFGHIJ', 'C'].map((task): [Spot, number] => [{ place: 'shop', task }, 1]))
  expect(ids(t)).toEqual([...'JIHGFEDB'])
  expect(recent(t, snap)).toHaveLength(SHOWN)
})

test('a task or space that is gone is skipped, and kept in case it comes back', () => {
  const t = walk([[A, 1], [B, 1], [{ place: 'shop', task: 'C' }, 1]])
  expect(ids(t, { ...snap, tasks: snap.tasks.filter((x) => x.id !== 'B') })).toEqual(['A'])
  expect(ids(t)).toEqual(['B', 'A'])
  expect(recent(empty, snap)).toEqual([])
  expect(ids(walk([[{ place: 'gone' }, STAY], [A, 1]]))).toEqual([])
})

test('what is looked at: the open task, else the maximized one, else the space', () => {
  const ui = { at: 'shop', pane: 'tasks', task: 'A', max: 'C' }
  expect(spotOf(ui)).toEqual(A)
  expect(spotOf({ ...ui, pane: 'artifacts', task: null })).toEqual({ place: 'shop', task: 'C', max: true })
  expect(spotOf({ ...ui, task: null, max: null })).toEqual(shop)
  expect(spotOf({ ...ui, at: '' })).toBeNull()
})

test('the same place redrawn changes nothing; maximizing it only notes how it was', () => {
  const t = walk([[A, 1]])
  expect(visit(t, A, 5)).toBe(t)
  expect(visit(t, { ...A, max: true }, 5)).toMatchObject({ now: { max: true, since: t.now!.since }, past: [] })
})

test("the app's own link: pane or maximized as it was, the pane on a phone, the space it was in", () => {
  const ui = { phone: false, max: null }
  expect(hrefOf(A, snap, ui)).toBe('?place=shop&task=A')
  expect(hrefOf({ ...A, max: true }, snap, ui)).toBe('?place=shop&max=A')
  expect(hrefOf({ ...A, max: true }, snap, { ...ui, phone: true })).toBe('?place=shop&task=A')
  // in the middle now: it stays there
  expect(hrefOf(A, snap, { ...ui, max: 'A' })).toBe('?place=shop&max=A')
  expect(hrefOf(blog, snap, ui)).toBe('?place=blog')
  // looked at from Everything: there again; its space removed since: the task's own
  expect(hrefOf({ place: 'ev', task: 'B' }, snap, ui)).toBe('?place=ev&task=B')
  expect(hrefOf({ place: 'gone', task: 'B' }, snap, ui)).toBe('?place=blog&task=B')
  expect(spaceOf({ place: 'ev', task: 'B' }, snap)).toBe('blog')
})

test('kept on this device: what was on screen is the newest of the past; anything odd is left out', () => {
  const t = walk([[A, 1], [{ ...B, max: true }, 1]])
  expect(restore(JSON.parse(JSON.stringify(t)))).toEqual({ now: null, past: [{ ...B, max: true }, A] })
  for (const odd of [null, 3, 'x', [], { past: 3 }, { now: 1, past: [null, { task: 'A' }, { place: 'shop', task: 4 }] }]) expect(restore(odd)).toEqual(empty)
})

test('with tasks side by side, the task list as a tile is not a place looked at', () => {
  const ui = { at: 'shop', pane: 'tasks', task: null, max: null }
  expect(spotOf({ ...ui, tiles: ['A', null] })).toBeNull()
  expect(spotOf({ ...ui, task: 'A', tiles: ['A', null] })).toEqual({ place: 'shop', task: 'A' })
  expect(spotOf({ ...ui, tiles: [] })).toEqual({ place: 'shop' })
})

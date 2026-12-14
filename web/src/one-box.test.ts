// fork: One box for the tiles: who the one box writes to, and that nothing but the person changes it
import { expect, test } from 'bun:test'
import { OFF, settle, stepTo, type Hands, type One, type Seen } from './one-box.ts'

const seen = (tiles: string[], task: string | null = tiles[0] ?? null, o: Partial<Seen> = {}): Seen => ({ ok: true, at: 'shop', task, tiles, ...o })
const to = (t: string | null): One => ({ on: true, to: t })
const EMPTY: Hands = { draft: false, cursor: false }
const DRAFT: Hands = { draft: true, cursor: false }
const CURSOR: Hands = { draft: false, cursor: true }

test('one task open, none, or where it cannot be: every chat its own box', () => {
  expect(settle(seen(['A']), seen(['A']), OFF, EMPTY)).toEqual(OFF)
  expect(settle(seen([]), seen([], null), OFF, DRAFT)).toEqual(OFF)
  // a phone, a fold, a maximized task: off, whatever the box held (the draft stays its chat's own)
  expect(settle(seen(['A', 'B']), seen(['A', 'B'], 'A', { ok: false }), to('A'), DRAFT)).toEqual(OFF)
})

test('a second task opened: the box writes to it, unless the space’s box holds something', () => {
  expect(settle(seen(['A']), seen(['A', 'B'], 'B'), OFF, EMPTY)).toEqual(to('B'))
  expect(settle(seen(['A']), seen(['A', 'B'], 'B'), OFF, CURSOR)).toEqual(to('B'))
  expect(settle(seen(['A']), seen(['A', 'B'], 'B'), OFF, DRAFT)).toEqual(to(null))
  // the page loaded with both, or a maximized task given back: nobody just opened one
  expect(settle(seen([], null, { ok: false }), seen(['A', 'B']), OFF, EMPTY)).toEqual(to(null))
})

test('an empty box follows the person to the tile they go to', () => {
  const t = ['A', 'B']
  expect(settle(seen(t, 'A'), seen(t, 'B'), to('A'), EMPTY)).toEqual(to('B'))
  expect(settle(seen(t, 'A'), seen(t, 'B'), to(null), EMPTY)).toEqual(to('B'))
  // Next waiting opens C in A's place, the cursor in the box: what is typed next is for C, never the one just left
  expect(settle(seen(t, 'A'), seen(['C', 'B'], 'C'), to('A'), CURSOR)).toEqual(to('C'))
})

test('a box that holds something never changes who it writes to by itself', () => {
  const t = ['A', 'B']
  const after: [string, Seen][] = [
    ['the focus moves', seen(t, 'B')],
    ['Next waiting puts another in its place', seen(['C', 'B'], 'C')],
    ['its tile closes, others left', seen(['B', 'C'], 'B')],
    ['its tile closes, one left', seen(['B'], 'B')],
    ['the pane shows something else', seen([], null)],
    ['another space', seen(t, 'A', { at: 'blog' })],
  ]
  for (const [why, now] of after)
    for (const cursor of [true, false]) expect([why, settle(seen(t, 'A'), now, to('A'), { draft: true, cursor })]).toEqual([why, to('A')])
  // words for the space's chat stay the space's too
  expect(settle(seen(t, 'A'), seen(['A', 'C'], 'C'), to(null), DRAFT)).toEqual(to(null))
})

test('its tile closed, the box empty but the cursor in it: no change under the fingers; once it leaves, the space’s chat', () => {
  const was = seen(['A', 'B', 'C'], 'A'), now = seen(['B', 'C'], 'B')
  expect(settle(was, now, to('A'), CURSOR)).toEqual(to('A'))
  expect(settle(was, now, to('A'), EMPTY)).toEqual(to(null))
  expect(settle(now, now, to('A'), EMPTY)).toEqual(to(null))
  // another tile closing is none of its business, nor does the space's box follow the focus a closing tile gives away
  expect(settle(was, seen(['A', 'C'], 'A'), to('A'), EMPTY)).toEqual(to('A'))
  expect(settle(was, now, to(null), EMPTY)).toEqual(to(null))
})

test('down to one task: its own box comes back, but never out of the person’s hands', () => {
  const was = seen(['A', 'B'], 'A')
  for (const left of ['A', 'B']) {
    expect(settle(was, seen([left]), to('A'), EMPTY)).toEqual(OFF)
    expect(settle(was, seen([left]), to('A'), CURSOR)).toEqual(to('A'))
    expect(settle(was, seen([left]), to('A'), DRAFT)).toEqual(to('A'))
    // the space's chat: its own box is that same box
    expect(settle(was, seen([left]), to(null), DRAFT)).toEqual(OFF)
  }
})

test('another space picked: an empty box is that space’s', () => {
  const t = ['A', 'B']
  expect(settle(seen(t), seen(t, 'A', { at: 'blog' }), to('A'), EMPTY)).toEqual(to(null))
  expect(settle(seen(t), seen(t, 'B', { at: 'blog' }), to('A'), EMPTY)).toEqual(to('B'))
})

test('words for a space’s chat stay with that space when Next waiting goes to another; a space picked is a pick', () => {
  const was = seen(['A', 'B'], 'A'), next = seen(['C', 'B'], 'C', { at: 'blog' })
  const held = { on: true, to: null, from: 'shop' }
  expect(settle(was, next, to(null), DRAFT)).toEqual(held)
  expect(settle(was, next, to(null), EMPTY)).toEqual(to('C'))
  // and on it goes: still the first space's, nothing else having been picked
  expect(settle(next, next, held, DRAFT)).toBe(held)
  expect(settle(next, seen(['D', 'B'], 'D', { at: 'docs' }), held, DRAFT)).toEqual(held)
  expect(settle(next, seen(['B'], 'B', { at: 'blog' }), held, DRAFT)).toEqual(held)
  // sent, or back in that space: nothing to hold
  expect(settle(next, next, held, EMPTY)).toEqual(to(null))
  expect(settle(next, seen(['A', 'B'], 'A'), held, DRAFT)).toEqual(to(null))
  expect(settle(was, seen(['A', 'B'], 'A', { at: 'blog' }), to(null), DRAFT)).toEqual(to(null))
})

test('nothing changed: the same one back, so nothing is drawn again', () => {
  const s = seen(['A', 'B']), one = to('B')
  expect(settle(s, s, one, EMPTY)).toBe(one)
  expect(settle(s, s, one, DRAFT)).toBe(one)
})

test('the keys step through the space’s chat and the tiles, as they sit on screen', () => {
  const t = ['A', 'B']
  expect(stepTo(to(null), t, 1)).toBe('A')
  expect(stepTo(to('A'), t, 1)).toBe('B')
  expect(stepTo(to('B'), t, 1)).toBe('B')
  expect(stepTo(to('A'), t, -1)).toBeNull()
  expect(stepTo(to(null), t, -1)).toBeNull()
  // the chat on the right of the pane
  expect(stepTo(to('B'), t, 1, 'right')).toBeNull()
  expect(stepTo(to(null), t, -1, 'right')).toBe('B')
  // it writes to one whose tile is gone
  expect(stepTo(to('Z'), t, 1)).toBe('A')
})

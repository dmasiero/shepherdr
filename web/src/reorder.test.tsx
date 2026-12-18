// fork: (Alignment Call) a list put in order by hand: what each row shows while one is dragged, and a move said by its
// neighbours on a list that changed meanwhile. The drag itself runs in a real page: web/demo/call-check.ts.
import { expect, test } from 'bun:test'
import { place, type Placed } from '@shared/momentum.ts'
import { moved, placeOf } from './reorder.tsx'

const list = (s: string) => [...s].map((id) => ({ id, text: `the ${id}` }))
const after = (s: string, m: Placed) => place(list(s), m).map((f) => f.id).join('')

test('the numbers follow the dragged row', () => {
  const shown = (from: number, to: number) => [0, 1, 2, 3].map((i) => placeOf(i, { from, to }))
  expect([shown(0, 2), shown(3, 1), shown(2, 2)]).toEqual([[2, 0, 1, 3], [0, 2, 3, 1], [0, 1, 2, 3]])
  for (let from = 0; from < 4; from++) for (let to = 0; to < 4; to++) {
    const ids = moved(['a', 'b', 'c', 'd'], from, to)
    expect(['a', 'b', 'c', 'd'].map((x) => ids.indexOf(x))).toEqual(shown(from, to))
  }
})

test('a move still means the same on a list that changed meanwhile', () => {
  const m: Placed = { key: 'd', after: 'a', before: 'b' }
  expect(after('abcd', m)).toBe('adbc')
  // twice is once; one before it gone, or moved, or a new one between them
  expect(after('adbc', m)).toBe('adbc')
  expect(after('bcd', m)).toBe('dbc')
  expect(after('cbad', m)).toBe('cbad')
  expect(after('axbcd', m)).toBe('adxbc')
  expect(after('cd', m)).toBe('cd')
  // the top stays the top, the end the end, and one that is gone moves nothing
  expect(after('xabd', { key: 'd', after: null, before: null })).toBe('dxab')
  expect(after('dxy', { key: 'd', after: 'gone', before: null })).toBe('xyd')
  expect(after('abc', m)).toBe('abc')
  // one with no id yet goes by its words
  expect(place([{ text: 'one' }, { text: 'two' }], { key: 'two', after: null, before: 'one' }).map((f) => f.text)).toEqual(['two', 'one'])
})

import { expect, test } from 'bun:test'
// only steps.ts: flow.ts loads the voice call, whose own test sets up its fake browser first (one process, one copy)
import { mmss, saying, stepOf, type Draft } from './steps.ts'

const d = (p: Partial<Draft> = {}): Draft => ({ id: 'x', at: 1, secs: 1, recap: ['a'], suggest: [], focuses: [], changes: [], wrapup: [{ who: 'momentum', text: 'q' }], busy: null, error: null, ...p })
test('a kept call opens where it was', () => {
  expect(stepOf(d({ recap: [] }))).toBe('reading')
  expect(stepOf(d())).toBe('recap')
  expect(stepOf(d({ wrapup: [{ who: 'momentum', text: 'q' }, { who: 'you', text: 'a' }] }))).toBe('wrap')
  expect(stepOf(d({ ending: true }))).toBe('wrap')
  // a focus moved in the recap is no answer yet
  expect(stepOf(d({ wrapup: [{ who: 'momentum', text: 'q' }, { who: 'you', text: 'I moved it', hand: 'f1' }] }))).toBe('recap')
})
test('the paragraph being said follows how far the sound is', () => {
  const r = ['x'.repeat(10), 'x'.repeat(30), 'x'.repeat(60)]
  expect([0, 0.09, 0.11, 0.39, 0.5, 1].map((p) => saying(r, p))).toEqual([0, 0, 1, 1, 2, 2])
})
test('its time', () => expect([0, 61, 1421, 3661].map(mmss)).toEqual(['0:00', '1:01', '23:41', '1:01:01']))

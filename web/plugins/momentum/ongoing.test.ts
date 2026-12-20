// fork: (Decide in Momentum's chat) which ask shows, what it says, and the picture it takes from a proof
import { expect, test } from 'bun:test'
import { about, adviceOf, askKey, didWords, doesWords, inOrder, meanwhile, picsOf, pickAsk, proofOf, readOngoing, waitingOf, type OngoingItem } from '@shared/momentum-ongoing.ts'

const options = [{ id: 'keep', label: 'Keep' }, { id: 'change', label: 'Change' }, { id: 'drop', label: 'Drop' }]
const raw = (id: string, at: number | null, x: Record<string, unknown> = {}) => ({ id, title: `Goal ${id}`, goal: 'g', space: 's', spaceName: '#s', folder: '/f', machine: null, state: at ? 'asks' : 'working', next: 'n', updated: 1, steps: [], ask: at ? { id: `ask-${id}`, task: 'm/S-1', question: 'Keep it?', why: 'It works.', options, recommended: 'keep', at } : null, ...x })
const items = (...l: unknown[]) => readOngoing({ version: 1, items: l })!

test('a file this app does not know, or none, shows nothing; half-written items are left out', () => {
  expect(readOngoing(null)).toBeNull()
  expect(readOngoing({ version: 2, items: [] })).toBeNull()
  expect(readOngoing({ version: 1 })).toBeNull()
  expect(items()).toEqual([])
  expect(items(null, 3, { id: 'x' }, raw('a', 1), raw('a', 2)).map((x) => x.id)).toEqual(['a'])
  const [odd] = items({ id: 'b', title: 'B', state: 'what', steps: 'no', ask: { id: '--words', question: 'q', options } })
  expect(odd).toMatchObject({ state: 'resting', ask: null, steps: [] })
})

test('the longest wait comes first, and the one on screen stays until it is answered', () => {
  const all = items(raw('a', 30), raw('b', 10), raw('c', null), raw('d', 20))
  const w = waitingOf(all)
  expect(w.map((x) => x.item.id)).toEqual(['b', 'd', 'a'])
  expect(pickAsk(w, null)?.item.id).toBe('b')
  expect(pickAsk(w, askKey({ id: 'ask-a', at: 30 }))?.item.id).toBe('a')
  // answered: the next one, by itself
  const left = waitingOf(all, (x) => x.item.id === 'b')
  expect(pickAsk(left, askKey({ id: 'ask-b', at: 10 }))?.item.id).toBe('d')
  expect(pickAsk([], 'x')).toBeUndefined()
  // put up again after its merge failed: the same id at a later time is a new one to answer
  expect(askKey({ id: 'ask-b', at: 10 })).not.toBe(askKey({ id: 'ask-b', at: 11 }))
})

test('forty items stay in order, what waits first', () => {
  const all = items(...Array.from({ length: 40 }, (_, i) => raw(`i${i}`, i % 4 ? null : 100 - i, { updated: i })))
  expect(waitingOf(all)).toHaveLength(10)
  expect(inOrder(all).slice(0, 10).every((x) => x.ask)).toBe(true)
  expect(inOrder(all)).toHaveLength(40)
})

test('its words', () => {
  const ask = (x = {}) => items(raw('a', 1, { ask: { ...raw('a', 1).ask, ...x } }))[0]!.ask!
  expect(adviceOf(ask())).toBe('I would keep it.')
  expect(adviceOf(ask({ options: [{ id: 'stripe', label: 'Stripe' }], recommended: 'stripe' }))).toBe('I would pick “Stripe”.')
  expect(adviceOf(ask({ recommended: 'gone' }))).toBe('')
  expect(doesWords(ask(), true)).toBe('Keep merges it. Drop closes it without merging; its branch stays.')
  expect(doesWords(ask(), false)).toBe('Keep marks it as done. Drop closes it.')
  expect(doesWords(ask({ task: null }), null)).toBe('')
  expect(didWords({ option: 'change', label: 'Change' })).toBe('Change asked')
  expect(didWords({ option: 'stripe', label: 'Stripe' })).toBe('Stripe')
  expect(about('Search', ' faster ')).toBe('About “Search”: faster')
})

test('with nothing waiting it says what goes on', () => {
  const w = (id: string, updated: number) => raw(id, null, { updated })
  expect(meanwhile([])).toBe('Momentum carries nothing on yet.')
  expect(meanwhile(items(w('a', 1), w('b', 2)))).toBe('Working on Goal b and 1 more.')
  expect(meanwhile(items(raw('a', null, { state: 'resting' })))).toBe('Nothing is being worked on right now.')
})

test('the proof is its own task’s newest', () => {
  const step = (task: string, at: number, proof: string | null) => ({ task, title: 't', run: null, at, note: '', proof, outcome: null, words: null })
  const x = (steps: unknown[]) => items(raw('a', 1, { steps }))[0] as OngoingItem
  expect(proofOf(x([step('m/S-1', 1, 'old'), step('m/S-1', 2, 'mine'), step('m/S-2', 3, 'other')]))).toBe('mine')
  expect(proofOf(x([step('m/S-2', 3, 'other')]))).toBe('other')
  expect(proofOf(x([]))).toBeNull()
})

test('a proof’s before and after, else its first picture, and never another site’s', () => {
  expect(picsOf('<img src="logo.png" alt="Logo"><figure><img alt="After: the card" src="b.png"></figure><img src=\'a.png\' alt=\'Before: the list\'>').map((p) => p.src)).toEqual(['a.png', 'b.png'])
  expect(picsOf('<img src="before.png"><img src="after.png">').map((p) => p.src)).toEqual(['before.png', 'after.png'])
  expect(picsOf('<img src="one.png" alt="Thereafter"><img src="two.png">').map((p) => p.src)).toEqual(['one.png'])
  expect(picsOf('<img src="https://x.example/a.png"><img src="//x.example/a.png"><img src="../../secret.png"><img src="/api/x.png"><!-- <img src="c.png"> -->')).toEqual([])
  expect(picsOf('<p>No pictures</p>')).toEqual([])
})

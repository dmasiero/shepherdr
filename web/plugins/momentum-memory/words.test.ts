// fork: (Momentum) the words and sums of the memory page and a run's report.
import { expect, test } from 'bun:test'
import type { Focus, Memory, Run } from '@shared/momentum.ts'
import type { Task } from '@shared/types.ts'
import { reorder } from '../../../service/momentum/memory.ts'
import { snapshot, tasks } from '../../demo/data.ts'
import { byFocus, dayOf, hours, leftWords, pieceState, runWhen, sourceOf, standing, ranked, stopWords, taskFor } from './words.ts'

const now = new Date(2026, 11, 17, 18).getTime()
const at = (m: number, d: number, h = 12, min = 0) => new Date(2026, m - 1, d, h, min).getTime()
const focus = (id: string, rank: number, x: Partial<Focus> = {}): Focus => ({ id, space: 'shop', text: id, rank, status: 'open', from: { call: 'c', at: 1 }, progress: [], ...x })
const run = (x: Partial<Run> = {}): Run => ({ id: 'r', started: at(12, 17, 13, 10), ended: at(12, 17, 17, 45), why: 'away', budget: 'normal', pieces: [], agentHours: 4.6, stoppedBy: null, ...x })

test('days and where something came from', () => {
  expect([dayOf(now, now), dayOf(at(12, 16), now), dayOf(at(12, 15), now), dayOf(new Date(2025, 11, 1).getTime(), now)]).toEqual(['today', 'yesterday', 'Tue 15 Dec', 'Mon 1 Dec 2025'])
  const c = (n: string, t: number) => ({ call: n, at: t })
  expect(sourceOf({ from: c('a', at(12, 15)) }, now)).toBe('From your call on Tue 15 Dec')
  expect(sourceOf({ from: c('b', at(12, 15)), before: [c('a', at(12, 9))] }, now)).toBe('From your call on Wed 9 Dec, confirmed on Tue 15 Dec')
  expect(sourceOf({ from: { edited: now }, before: [c('a', at(12, 9))] }, now)).toBe('From your call on Wed 9 Dec, edited by you today')
  expect(sourceOf({ from: { edited: now } }, now)).toBe('Edited by you today')
})

test('a piece finds its task by machine and ref, and stands as the task does now', () => {
  const snap = snapshot('normal')
  expect(taskFor(snap, 'mac-mini/SHOP-12')?.id).toBe('SHOP-12')
  expect(taskFor(snap, 'vm/GARDEN-4')?.id).toBe('vm:GARDEN-4')
  expect(taskFor(snap, 'SHOP-12')?.id).toBe('SHOP-12')
  expect(taskFor(snap, 'vm/SHOP-12')).toBeUndefined()
  const t = (id: string) => tasks.find((x) => x.id === id) as Task
  expect([t('SHOP-12'), t('SHOP-14'), t('SHOP-11'), t('BLOG-11')].map((x) => pieceState({ status: 'working' }, x))).toEqual(['ready', 'ask', 'done', 'stopped'])
  expect(['Ready', 'question', 'done', 'limit', 'working', 'queued'].map((status) => pieceState({ status }))).toEqual(['ready', 'ask', 'done', 'stopped', 'working', 'next'])
})

test('a new order shows as the service will keep it, one space alone too', () => {
  const [a, b, c] = [focus('a', 1), focus('b', 2), focus('c', 3)]
  const m = (): Memory => ({ version: 1, updated: 0, bigPicture: [], focuses: [{ ...a }, { ...b }, { ...c }] })
  for (const ids of [['b', 'a', 'c'], ['c', 'a', 'b'], ['c', 'a'], ['gone', 'c', 'b']]) {
    const want = reorder(m(), ids).focuses
    expect(ranked(m().focuses, ids).map((f) => [f.id, f.rank])).toEqual(want.map((f) => [f.id, f.rank]))
  }
  expect(ranked(m().focuses, ['c', 'a']).map((f) => f.id)).toEqual(['c', 'b', 'a'])
})

test('a run in words', () => {
  expect(runWhen(run(), now)).toBe('Today, 13:10 to 17:45')
  expect(runWhen(run({ ended: null }), now)).toBe('Today, since 13:10')
  expect(runWhen(run({ started: at(12, 16, 23), ended: at(12, 17, 1, 5) }), now)).toBe('Yesterday, 23:00 to today 1:05')
  expect(stopWords(run({ stoppedBy: 'budget' }))).toContain('Normal budget')
  expect(stopWords(run({ finishing: 1 }))).toBe('You turned Momentum off during this run: its tasks finished, and no more started.') // fork: (Off lets running work finish)
  expect([stopWords(run()), stopWords(run({ ended: null })), stopWords(run({ stoppedBy: 'back' }))]).toEqual(['The run stopped because it had nothing left to do.', 'The run is still going.', 'The run stopped because you came back.'])
  expect(leftWords(['ready', 'ready', 'ask', 'done'])).toBe('2 pieces are ready for you and 1 has a question.')
  expect([leftWords([]), leftWords(['done']), leftWords(['ready', 'working', 'stopped'])]).toEqual(['Nothing was started.', 'Everything in it is done.', '1 piece is ready for you, 1 is still running and 1 stopped.'])
  expect([hours(4.6), hours(0.42), hours(0)]).toEqual(['4.6 h', '25 min', '0 h'])
})

test('a report goes by focus: yours in order, empty ones too, then closed and lost ones', () => {
  const p = (task: string, f: string | null, kind: 'focus' | 'housekeeper' = 'focus') => ({ task, title: task, space: null, kind, focus: f, status: 'ready' })
  const m: Memory = { version: 1, updated: 0, bigPicture: [], focuses: [focus('b', 2), focus('a', 1), focus('old', 3, { status: 'done' }), focus('unused', 4, { status: 'dropped' })] }
  const g = byFocus(run({ pieces: [p('1', 'b'), p('2', 'old'), p('3', 'gone'), p('4', null, 'housekeeper')] }), m)
  expect(g.map((x) => [x.focus?.id ?? x.title, x.rank, x.pieces.map((y) => y.task)])).toEqual([['a', 1, []], ['b', 2, ['1']], ['old', null, ['2']], ['A focus no longer in the memory', null, ['3']]])
})

test('progress counts a task once, by its newest run', () => {
  const progress = [{ run: 'r1', task: 'x/A-1', note: '', at: 1 }, { run: 'r2', task: 'x/A-1', note: '', at: 2 }, { run: 'r0', task: 'x/A-2', note: '', at: 0 }]
  const r2 = run({ id: 'r2', pieces: [{ task: 'x/A-1', title: '', space: null, kind: 'focus', focus: 'a', status: 'ready' }] })
  expect(standing(focus('a', 1, { progress }), [r2], null)).toMatchObject({ ready: 1, done: 1, working: 0 })
})

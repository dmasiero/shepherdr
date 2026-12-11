import { expect, test } from 'bun:test'
import { nextWaiter, waiters } from './order.ts'
import type { Need, Snapshot, Task } from '@shared/types.ts'

const T0 = 1_000_000_000
const task = (id: string, o: Partial<Task> = {}) => ({ id, name: id, place: 'shop', status: 'work', ...o }) as Task
const need = (task: string, at: number, o: Partial<Need> = {}) => ({ id: `q-${task}`, chat: `${task}/worker`, place: 'shop', task, at, ...o }) as Need
const snapOf = (tasks: Task[], needs: Need[] = [], alerts: unknown[] = []) => ({ places: [{ id: 'shop', name: 'shop' }, { id: 'blog', name: 'blog' }], tasks, needs, alerts }) as unknown as Snapshot

test('every kind of wait, across spaces, oldest first, each task once', () => {
  const s = snapOf(
    [
      task('SHOP-1', { status: 'need', needsAt: T0 + 30 }),
      task('BLOG-1', { place: 'blog', status: 'ready', needsAt: T0 + 10 }),
      task('SHOP-2', { status: 'need', at: T0 + 20 }),
      task('SHOP-3', { status: 'work' }),
      task('SHOP-4', { status: 'done', needsAt: T0 }),
      task('BLOG-2', { place: 'blog', status: 'ready', archived: 1, needsAt: T0 } as Partial<Task>),
      task('SHOP-5', { status: 'need', at: T0 + 40, stopped: { by: 'error', why: 'gone' } }),
    ],
    [need('SHOP-1', T0 + 5), need('SHOP-1', T0 + 50, { id: 'q2' })],
  )
  const list = waiters(s, T0 + 100)
  expect(list.map((w) => w.task)).toEqual(['SHOP-1', 'BLOG-1', 'SHOP-2', 'SHOP-5'])
  // the card it opens on: its oldest question, the Ready card, none, the Stopped card
  expect(list.map((w) => w.card)).toEqual(['q-SHOP-1', 'review:BLOG-1', undefined, 'stopped:SHOP-5'])
  expect(list[1].place).toBe('blog')
})

test("a working task's standing alert waits on you, with its card", () => {
  const s = snapOf([task('SHOP-1')], [], [{ id: 'a1', at: T0, title: 'x', what: 'Need a code', chat: 'SHOP-1/worker', task: 'SHOP-1', place: 'shop', notify: true }])
  expect(waiters(s, T0 + 1)).toEqual([{ task: 'SHOP-1', place: 'shop', at: T0, card: 'alert:a1' }])
  // a merge on its way is not a wait
  expect(waiters(snapOf([task('SHOP-2', { status: 'ready', accepting: true } as Partial<Task>)]))).toEqual([])
})

test('ties go by task id, so the order never flips between renders', () => {
  const s = snapOf([task('B', { status: 'need', at: T0 }), task('A', { status: 'need', at: T0 })])
  expect(waiters(s).map((w) => w.task)).toEqual(['A', 'B'])
})

const list = [{ task: 'A', place: 'p', at: 1 }, { task: 'B', place: 'p', at: 2 }, { task: 'C', place: 'q', at: 3 }]

test('Next from a waiting task goes to the one after it, and wraps at the end', () => {
  expect(nextWaiter(list, 'A')?.task).toBe('B')
  expect(nextWaiter(list, 'B')?.task).toBe('C')
  expect(nextWaiter(list, 'C')?.task).toBe('A')
  // one alone: itself again
  expect(nextWaiter([list[0]], 'A')?.task).toBe('A')
})

test('Next from elsewhere: the oldest; from one just answered, the one after where you were', () => {
  expect(nextWaiter(list)?.task).toBe('A')
  expect(nextWaiter(list, 'SOMETHING-ELSE')?.task).toBe('A')
  // B was answered and left the list: on to C, not back to A
  const left = list.filter((w) => w.task !== 'B')
  expect(nextWaiter(left, 'B', { task: 'B', at: 2 })?.task).toBe('C')
  // C answered, the last: wraps to A
  expect(nextWaiter(list.slice(0, 2), 'C', { task: 'C', at: 3 })?.task).toBe('A')
})

test('nothing waits: none', () => {
  expect(nextWaiter([], 'A')).toBeUndefined()
})

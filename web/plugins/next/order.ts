// fork: Next waiting (an experiment): the tasks that wait on you, across every space, the one that has waited longest
// first, and which one "Next" opens from where you are. "Waits on you" is the app's own Needs you (shared/needs-you.ts
// needsYou: a card or wait of its agent, a task stopped asking, its agent's standing alert) plus a task handed in for
// review (a Ready card), as Tasks › Needs you lists them (shared/view.ts nowGroups): never a second rule.
import { needsYou, type NeedsSnap } from '@shared/needs-you.ts'
import { tstate } from '@shared/view.ts'
import type { Task } from '@shared/types.ts'

export type Waiter = {
  task: string
  place: string
  /** since when it waits (ms): the list goes oldest first */
  at: number
  /** the card to bring into view in its chat (its data-card), when it has one */
  card?: string
}

/** every task that waits on you, once each (its oldest wait), oldest first, ties by task id */
export function waiters(snap: NeedsSnap, now = Date.now()): Waiter[] {
  const tasks = new Map<string, Task>(snap.tasks.map((t) => [t.id, t]))
  const by = new Map<string, Waiter>()
  const add = (w: Waiter) => { const had = by.get(w.task); if (!had || w.at < had.at) by.set(w.task, w) }
  for (const w of needsYou(snap, now)) {
    const t = tasks.get(w.task)
    if (!t) continue
    const card = w.need && w.need.id !== 'attention' ? w.need.id : w.alert ? `alert:${w.alert.id}` : t.stopped && t.stopped.by !== 'you' ? `stopped:${t.id}` : undefined
    add({ task: t.id, place: t.place, at: w.at, ...(card ? { card } : {}) })
  }
  // a Ready card: Needs you in the Tasks pane, not in needsYou (the glance feed keeps those apart)
  for (const t of snap.tasks) {
    if (tstate(t) !== 'ready' || t.accepting) continue
    add({ task: t.id, place: t.place, at: t.needsAt ?? t.at ?? 0, card: `review:${t.id}` })
  }
  return [...by.values()].sort((a, b) => a.at - b.at || (a.task < b.task ? -1 : a.task > b.task ? 1 : 0))
}

/** where Next goes: from a task in the list, the one after it (the last wraps to the first); from one no longer in it
 *  (just answered), the first that began waiting after the last one Next opened; else the oldest. None: nothing waits. */
export function nextWaiter(list: Waiter[], current?: string | null, last?: Pick<Waiter, 'task' | 'at'> | null): Waiter | undefined {
  if (!list.length) return undefined
  const i = current ? list.findIndex((w) => w.task === current) : -1
  if (i >= 0) return list[(i + 1) % list.length]
  if (last) {
    const after = list.find((w) => w.at > last.at || (w.at === last.at && w.task > last.task))
    return after ?? list[0]
  }
  return list[0]
}

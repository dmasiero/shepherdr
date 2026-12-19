// fork: (Momentum) the memory page's and a run report's words and sums, apart from how they are drawn.
import type { Focus, From, Item, Memory, Piece, Run } from '@shared/momentum.ts'
import { openFocuses } from '@shared/momentum.ts'
import type { Snapshot, Task } from '@shared/types.ts'
import { machineLabel, taskRef, tstate } from '@shared/view.ts'

const two = (n: number) => String(n).padStart(2, '0')
export const clock = (ms: number) => `${new Date(ms).getHours()}:${two(new Date(ms).getMinutes())}`

/** "today", "yesterday", "Tue 15 Dec" (with its year once that isn't this one) */
export function dayOf(ms: number, now = Date.now()): string {
  const d = new Date(ms), n = new Date(now)
  const days = Math.round((new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86400000)
  if (days === 0) return 'today'
  if (days === 1) return 'yesterday'
  const part = (o: Intl.DateTimeFormatOptions) => d.toLocaleDateString('en', o)
  return `${part({ weekday: 'short' })} ${d.getDate()} ${part({ month: 'short' })}${d.getFullYear() === n.getFullYear() ? '' : ` ${d.getFullYear()}`}`
}
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
/** "on Tue 15 Dec", "today" */
const on = (ms: number, now: number) => { const d = dayOf(ms, now); return /^(today|yesterday)$/.test(d) ? d : `on ${d}` }

/** where it came from: "From your call on Wed 9 Dec, confirmed on Tue 15 Dec", "From your call today, edited by you today" */
export function sourceOf(i: Pick<Item, 'from' | 'before'>, now = Date.now()): string {
  const first = [...(i.before ?? []), i.from].find((f): f is Extract<From, { call: string }> => 'call' in f)
  const start = first ? `From your call ${on(first.at, now)}` : ''
  if ('edited' in i.from) return start ? `${start}, edited by you ${on(i.from.edited, now)}` : `Edited by you ${on(i.from.edited, now)}`
  return first && first.call !== i.from.call ? `${start}, confirmed ${on(i.from.at, now)}` : start
}

/* ---------- a piece's task ---------- */

/** the task a piece names ("<machine>/<ref>"; a ref alone is this machine's), if it is still on the list */
export function taskFor(snap: Snapshot | null, piece: string): Task | undefined {
  if (!snap) return undefined
  const cut = piece.lastIndexOf('/')
  const machine = cut < 0 ? snap.host : piece.slice(0, cut), ref = piece.slice(cut + 1)
  return snap.tasks.find((t) => taskRef(t) === ref && (t.on === machine || machineLabel(snap, t.on) === machine))
}

export type PieceState = 'ready' | 'ask' | 'working' | 'done' | 'stopped' | 'next'
export const STATE_WORD: Record<PieceState, string> = { ready: 'Ready', ask: 'Has a question', working: 'Running', done: 'Done', stopped: 'Stopped', next: 'Not started' }

/** how a piece stands: its task as it is now; one gone from the list, as the run last wrote it */
export function pieceState(p: Pick<Piece, 'status'>, t?: Task): PieceState {
  if (t) {
    if (t.stopped) return 'stopped'
    const s = tstate(t)
    return s === 'archived' ? 'done' : s
  }
  const w = (p.status ?? '').toLowerCase()
  if (/ready/.test(w)) return 'ready'
  if (/need|ask|question|blocked/.test(w)) return 'ask'
  if (/done|merg|finish|closed/.test(w)) return 'done'
  if (/stop|paus|limit|fail|error/.test(w)) return 'stopped'
  if (/work|run|start/.test(w)) return 'working'
  return 'next'
}

/** "1.2 h", "25 min" */
export const hours = (h: number) => (h > 0 && h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : `${Math.round(h * 10) / 10} h`)

/** a piece's second line: how it stands, its effort, its hours */
export function pieceLine(p: Piece, state: PieceState): string {
  return [STATE_WORD[state], p.effort && `${cap(p.effort)} effort`, typeof p.hours === 'number' && p.hours > 0 && hours(p.hours)].filter(Boolean).join(' · ')
}

/** these focuses in this order, in the places they hold between them, as the service puts them (memory.ts reorder) */
export function ranked(focuses: Focus[], ids: string[]): Focus[] {
  const places = focuses.filter((f) => ids.includes(f.id)).map((f) => f.rank).sort((a, b) => a - b)
  return focuses.map((f) => (ids.includes(f.id) ? { ...f, rank: places[ids.filter((id) => focuses.some((x) => x.id === id)).indexOf(f.id)]! } : f)).sort((a, b) => a.rank - b.rank)
}

/* ---------- a run ---------- */

const BUDGET = { light: 'Light', normal: 'Normal', heavy: 'Heavy' } as const
export const budgetName = (r: Run) => BUDGET[r.budget] ?? cap(String(r.budget ?? ''))

/** "Today, 13:10 to 17:45" */
export function runWhen(r: Run, now = Date.now()): string {
  if (!r.ended) return `${cap(dayOf(r.started, now))}, since ${clock(r.started)}`
  const other = dayOf(r.started, now) !== dayOf(r.ended, now) ? `${dayOf(r.ended, now)} ` : ''
  return `${cap(dayOf(r.started, now))}, ${clock(r.started)} to ${other}${clock(r.ended)}`
}

/** why it stopped */
export function stopWords(r: Run): string {
  if (r.stoppedBy === 'budget') return `The run stopped because its ${budgetName(r)} budget was used up.`
  if (r.stoppedBy === 'limit') return 'The run stopped because a task hit its plan limit. Nothing new starts until you tap Start again.'
  if (r.stoppedBy === 'paused') return 'The run stopped because you paused it. The tasks keep what they have.'
  if (r.stoppedBy === 'back') return 'The run stopped because you came back.'
  if (r.ended && r.finishing) return 'You turned Momentum off during this run: its tasks finished, and no more started.' // fork: (Off lets running work finish)
  return r.ended ? 'The run stopped because it had nothing left to do.' : 'The run is still going.'
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
/** what it left you: "3 pieces are ready for you and 1 has a question." */
export function leftWords(states: PieceState[]): string {
  if (!states.length) return 'Nothing was started.'
  const n = (s: PieceState) => states.filter((x) => x === s).length
  const bits = [
    n('ready') && `${count(n('ready'), 'piece is', 'pieces are')} ready for you`,
    n('ask') && `${count(n('ask'), 'has', 'have')} a question`,
    n('working') && `${count(n('working'), 'is', 'are')} still running`,
    n('stopped') && `${n('stopped')} stopped`,
  ].filter((x): x is string => !!x)
  if (!bits.length) return n('done') === states.length ? 'Everything in it is done.' : 'Nothing in it needs you.'
  return `${bits.length > 1 ? `${bits.slice(0, -1).join(', ')} and ${bits[bits.length - 1]}` : bits[0]}.`
}

export interface Group { focus: Focus | null; title: string | null; rank: number | null; pieces: Piece[] }
/** a run by focus: yours in their order now (one with nothing this run too), then those it worked on that are no longer
 *  open, then pieces whose focus is gone from the memory */
export function byFocus(r: Run, m: Memory | null): Group[] {
  const mine = r.pieces.filter((p) => p.kind === 'focus')
  const of = (id: string) => mine.filter((p) => p.focus === id)
  const open = m ? openFocuses(m) : []
  const closed = m ? m.focuses.filter((f) => f.status !== 'open' && of(f.id).length) : []
  const known = new Set([...open, ...closed].map((f) => f.id))
  const lost = mine.filter((p) => !p.focus || !known.has(p.focus))
  return [
    ...open.map((f): Group => ({ focus: f, title: null, rank: f.rank, pieces: of(f.id) })),
    ...closed.map((f): Group => ({ focus: f, title: null, rank: null, pieces: of(f.id) })),
    ...(lost.length ? [{ focus: null, title: 'A focus no longer in the memory', rank: null, pieces: lost }] : []),
  ]
}

/** what stands against a focus from every run: each task once, by its newest run */
export function standing(f: Focus, runs: Run[], snap: Snapshot | null): Record<PieceState, number> {
  const out: Record<PieceState, number> = { ready: 0, ask: 0, working: 0, done: 0, stopped: 0, next: 0 }
  const seen = new Set<string>()
  for (const p of [...f.progress].sort((a, b) => b.at - a.at)) {
    if (seen.has(p.task)) continue
    seen.add(p.task)
    const piece = runs.find((r) => r.id === p.run)?.pieces.find((x) => x.task === p.task)
    const t = taskFor(snap, p.task)
    // a task cleared off the list whose run is no longer kept is over
    out[t || piece ? pieceState(piece ?? { status: '' }, t) : 'done']++
  }
  return out
}

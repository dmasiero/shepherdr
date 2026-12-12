// fork: Back to the last task (an experiment): the places looked at, newest first, and where "back" goes. Plain rules,
// no page: a place is a task's chat (in the pane, or maximized in the middle) or a space's chat. A space's chat only
// passed through on the way to a task doesn't count, so after task, its space's list, another task, back is the first task.
import type { Snapshot, Task } from '@shared/types.ts'
import { placeOf, taskOf } from '@shared/view.ts'

export interface Spot {
  /** the space shown beside or behind it (Everything too) */
  place: string
  /** the task looked at; none: the space's own chat */
  task?: string
  /** the task was maximized in the middle */
  max?: boolean
}
export interface Trail {
  /** what is on screen, and since when (0: it counts however short the stay) */
  now: (Spot & { since: number }) | null
  /** what was before it, newest first, each once (what is on screen may be among them, at its older place) */
  past: Spot[]
}

/** a space's chat counts once you stayed this long in it (a task's chat always counts) */
export const STAY = 5000
/** how many the list shows, and how many are kept (some may be gone by then) */
export const SHOWN = 8
const KEPT = 24

export const keyOf = (s: Spot) => (s.task ? `task:${s.task}` : `space:${s.place}`)

/** what the person looks at: the pane's open task, else the maximized one, else the space's chat */
export function spotOf(ui: { at: string; pane: string | null; task: string | null; max: string | null; tiles?: unknown[] }): Spot | null {
  if (!ui.at) return null
  // the task list as a tile beside open tasks (Task tiles on desktop): picking the next one, not looking at the space
  if (ui.tiles?.length && !ui.task && !ui.max) return null
  if (ui.pane === 'tasks' && ui.task) return { place: ui.at, task: ui.task }
  return ui.max ? { place: ui.at, task: ui.max, max: true } : { place: ui.at }
}

const bare = ({ place, task, max }: Spot): Spot => ({ place, ...(task ? { task } : {}), ...(max ? { max } : {}) })

/** the trail once `spot` is on screen; the same trail when nothing changed */
export function visit(trail: Trail, spot: Spot, at: number): Trail {
  const { now, past } = trail
  if (now && keyOf(now) === keyOf(spot)) {
    return now.place === spot.place && !!now.max === !!spot.max ? trail : { now: { ...bare(spot), since: now.since }, past }
  }
  const counts = now && (now.task || at - now.since >= STAY)
  return {
    now: { ...bare(spot), since: at },
    past: counts ? [bare(now), ...past.filter((p) => keyOf(p) !== keyOf(now))].slice(0, KEPT) : past,
  }
}

/** what is on screen counts from now on, however short the stay: you go back from it, so back again returns to it */
export const settle = (trail: Trail): Trail => (trail.now?.since ? { ...trail, now: { ...trail.now, since: 0 } } : trail)

/** the places to go back to, the last one first: not the one on screen, and none whose task or space is gone */
export function recent(trail: Trail, snap: Pick<Snapshot, 'tasks' | 'places'>): Spot[] {
  const here = trail.now && keyOf(trail.now)
  return trail.past.filter((p) => keyOf(p) !== here && (p.task ? snap.tasks.some((t) => t.id === p.task) : snap.places.some((x) => x.id === p.place))).slice(0, SHOWN)
}

/** the app's own link to a place, as it was looked at: its space (Everything stays Everything; a space gone since: the
 *  task's own), the task in the pane or maximized. A task in the middle now stays there. */
export function hrefOf(s: Spot, snap: Snapshot, ui: { phone: boolean; max: string | null }): string {
  const t: Task | undefined = taskOf(snap, s.task)
  const place = placeOf(snap, s.place) || !t ? s.place : t.place
  return `?${new URLSearchParams({ place, ...(s.task ? { [!ui.phone && (s.max || ui.max === s.task) ? 'max' : 'task']: s.task } : {}) })}`
}

/** the space a row names: the task's own, not the one it was looked at from */
export const spaceOf = (s: Spot, snap: Snapshot) => taskOf(snap, s.task)?.place ?? s.place

/** a trail kept on this device, read back: what was on screen is the newest of the past; anything odd is left out */
export function restore(v: unknown): Trail {
  const raw = v && typeof v === 'object' ? (v as { now?: unknown; past?: unknown }) : {}
  const list = [raw.now, ...(Array.isArray(raw.past) ? raw.past : [])].filter((s): s is Spot => !!s && typeof s === 'object' && typeof (s as Spot).place === 'string' && ['string', 'undefined'].includes(typeof (s as Spot).task))
  const seen = new Set<string>()
  return { now: null, past: list.filter((s) => !seen.has(keyOf(s)) && seen.add(keyOf(s))).map(bare).slice(0, KEPT) }
}

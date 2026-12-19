// fork: (Momentum) the shapes the three Momentum plugins and the service share: the memory an Alignment Call fills and a
// run steers by, a call, a run. The files are in Shepherdr's data, momentum/ (service/paths.ts's momentumDir).

/** where an item or a focus came from: a call, or your own edit */
export type From = { call: string; at: number } | { edited: number }

/** one line of the big picture */
export interface Item {
  id: string
  /** a space's name; null: every space */
  space: string | null
  text: string
  from: From
  /** where it came from before that, oldest first */
  before?: From[]
  /** your own last change to it, of any kind: an older call never undoes it */
  touched?: number
  /** the titles it had before (their words): said again by one of them, it is still the same one */
  aka?: string[]
}

export interface Progress {
  run: string
  /** "<machine>/<ref>" */
  task: string
  note: string
  at: number
}

export interface Focus extends Item {
  /** 1 is first; the open ones come before the done and dropped ones */
  rank: number
  status: 'open' | 'done' | 'dropped'
  progress: Progress[]
}

export interface Memory {
  version: 1
  updated: number
  bigPicture: Item[]
  focuses: Focus[]
  /** your own last change of the order: an older call never undoes it */
  ranked?: number
  /** the calls it took, by what they said: the same one sent again changes nothing */
  applied?: string[]
}

/** what a call hands over: its own ids are optional, so is everything it doesn't say */
export type SaidItem = { text: string; id?: string; space?: string | null }
export type SaidFocus = SaidItem & { rank?: number; status?: Focus['status'] }
export interface SaidCall {
  id: string
  at: number
  bigPicture: SaidItem[]
  focuses: SaidFocus[]
}

/** a call, as the memory page lists it (calls/<id>.json is the Alignment Call's) */
export interface CallRow {
  id: string
  at: number
  minutes: number
  recap: string
}

export interface Piece {
  task: string
  title: string
  space: string | null
  kind: 'focus' | 'housekeeper'
  focus: string | null
  agent?: string
  model?: string
  effort?: string
  status: string
  hours?: number
  /** a few words on what came of it */
  note?: string
}

/** runs/<id>.json, the switch's */
export interface Run {
  id: string
  started: number
  ended: number | null
  why: 'away' | 'manual'
  budget: 'light' | 'normal' | 'heavy'
  pieces: Piece[]
  agentHours: number
  stoppedBy: null | 'budget' | 'limit' | 'paused' | 'back'
  /** fork: (Off lets running work finish) the switch went off while it was on */
  finishing?: number
  page?: string | null
}

/** one focus moved by hand: which, and what it now sits between (null: nothing, the top or the end). Said by its
 *  neighbours, not by a number, so it still means the same on a list that changed meanwhile. */
export interface Placed { key: string; after: string | null; before: string | null }
/** what a call's focus is named by: its id, or its words while it has none */
export const keyOf = (f: { id?: string; text: string }) => f.id || f.text
/** the list with that one moved; done twice, it is the same list. One that is gone moves nothing. */
export function place<T extends { id?: string; text: string }>(list: T[], m: Placed): T[] {
  const was = list.findIndex((f) => keyOf(f) === m.key)
  if (was < 0) return list
  const rest = list.filter((_, i) => i !== was)
  const at = (k: string | null) => (k === null ? -1 : rest.findIndex((f) => keyOf(f) === k))
  const a = at(m.after), b = at(m.before)
  const to = a >= 0 ? a + 1 : b >= 0 ? b : m.after === null ? 0 : m.before === null ? rest.length : Math.min(was, rest.length)
  return [...rest.slice(0, to), list[was]!, ...rest.slice(to)]
}

/** a focus's text is its title, then (from the second line on) why */
export const titleOf = (text: string) => text.trim().split('\n')[0]!.trim()
export const whyOf = (text: string) => text.trim().split('\n').slice(1).join('\n').trim()
export const textOf = (title: string, why: string) => [title.replace(/\s+/g, ' ').trim(), why.trim()].filter(Boolean).join('\n')

export const openFocuses = (m: Memory) => m.focuses.filter((f) => f.status === 'open').sort((a, b) => a.rank - b.rank)

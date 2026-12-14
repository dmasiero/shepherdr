// fork: One box for the tiles (an experiment, web/plugins/onebox): with two or more task chats side by side (tiles.ts),
// the one message box under the space's chat writes to the space's chat or to one of them. The worst that can happen is a
// message in the wrong chat, so who it writes to is kept here, apart from the tile in focus (`ui.task`), by plain rules
// (settle): the person picks it; nothing else moves it while the box holds anything. The plugin feeds it what is on
// screen. Switched off, nothing calls it: `on` stays false and each chat has its own box.
import { useSyncExternalStore } from 'react'
import type { Tile } from './tiles.ts'

/** what is on screen: the space shown, the tile in focus, the tasks drawn side by side (the task list is none).
 *  ok: one box is possible here (a desktop, the space's chat in the middle with its box) */
export interface Seen { ok: boolean; at: string; task: Tile; tiles: string[] }
/** to: the task the one box writes to; null: a space's chat, the one shown, or `from`: one left with words written for it */
export interface One { on: boolean; to: string | null; from?: string }
/** what is in the person's hands. draft: the box holds something not sent (words, files, a quote) for who it writes
 *  to, or is dictating; cursor: it has the keyboard */
export interface Hands { draft: boolean; cursor: boolean }

export const OFF: One = { on: false, to: null }

/** the focus went to another tile because the person went there (a click, a key, a task opened or Next in its place),
 *  not because the tile it was on closed */
const went = (was: Seen, now: Seen) =>
  now.task !== was.task && !!now.task && now.tiles.includes(now.task) && ((was.task !== null && now.tiles.includes(was.task)) || !was.tiles.includes(now.task))

/** who the box writes to after the screen changed. A draft stays with who it was written for, whatever closes, ends or
 *  opens, even when fewer than two are left; an empty box follows the person to the tile they go to; one whose tile is
 *  gone keeps it until the cursor leaves, then is the space's again. */
export function settle(was: Seen, now: Seen, one: One, { draft, cursor }: Hands): One {
  if (!now.ok) return OFF
  const several = now.tiles.length > 1
  const keep = (to: string | null, from?: string): One => (one.on && to === one.to && from === one.from ? one : { on: true, to, ...(from ? { from } : {}) })
  // the second one came: to the one just opened, unless the space's box holds something. Nobody opened one (the page
  // loaded with them, a maximized task given back): to the space's chat
  if (!one.on) return several ? keep(was.ok && !draft && now.task && now.tiles.includes(now.task) ? now.task : null) : OFF
  let { to, from } = one
  if (!draft) {
    from = undefined
    if (several && went(was, now)) to = now.task
    else if (to && !cursor && (!now.tiles.includes(to) || now.at !== was.at)) to = null
  } else if (to === null && now.at !== was.at) {
    // words for a space's chat: Next waiting (a task, in another space) leaves them there; a space picked in the list is
    // the person's pick, and the box is that one's, as always
    const gone = from ?? was.at
    from = now.task !== was.task && gone !== now.at ? gone : undefined
  }
  // one task open: each its own box, as always, once nothing is in the person's hands for a task
  if (!several && !from && (to === null || (!draft && !cursor))) return OFF
  return keep(to, from)
}

/** the next one to the left or right, the space's chat among them (at the end the chat is on); the ends stay */
export function stepTo(one: One, tiles: string[], by: 1 | -1, chat: 'left' | 'right' = 'left'): string | null {
  const all: (string | null)[] = chat === 'left' ? [null, ...tiles] : [...tiles, null]
  const i = all.indexOf(one.to)
  // it writes to one no longer shown: from the space's chat
  return all[Math.max(0, Math.min(all.length - 1, (i < 0 ? all.indexOf(null) : i) + by))] ?? null
}

/* ---------- the one it is now ---------- */

let one: One = OFF
const listeners = new Set<() => void>()
export const getOne = () => one
export function setOne(next: One) {
  if (next === one || (next.on === one.on && next.to === one.to && next.from === one.from)) return
  one = next
  listeners.forEach((l) => l())
}
const listen = (l: () => void) => (listeners.add(l), () => void listeners.delete(l))
export const useOne = () => useSyncExternalStore(listen, getOne, getOne)

/** what the plugin fills, for the few places that look for a chat's box by its key. Unset: every chat has its own */
export const shared: { chat?: () => string | undefined; to?: (chat: string) => void } = {}
/** the chat the one box writes to; undefined: no one box now */
export const boxChat = () => shared.chat?.()
/** the box is wanted for this chat (a reply, a card's "Chat about this", New task): the one box turns to it */
export const boxFor = (chat: string) => shared.to?.(chat)

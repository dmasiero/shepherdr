// fork: Task tiles on desktop (an experiment, web/plugins/tiles): the Tasks pane can hold up to three task chats side by
// side. `ui.task` stays what it always was, the one open task everything acts on (keys, Next waiting, voice, the menus):
// with tiles it is the tile in focus. `ui.tiles` only remembers the others, in order; null is the task list as a tile.
// Empty: one task at a time, exactly as without this. These are the plain rules, no React; the kernel keeps them.
import { CHAT_MIN } from './resize.ts'

/** a tile: a task by its id, or null, the task list (at most one) */
export type Tile = string | null
type Open = { pane: string | null; task: Tile; max: string | null; tiles: Tile[] }

export const MOST = 3
/** A tile's least width: what the Tasks pane itself starts at (ds.css --pane-w), so a tile is never narrower than a
 *  task's chat is today. */
export const TILE_MIN = 380

/** how many tiles fit beside a list `side` px wide (0: hidden): the pane's own limits (resize.ts: 80% of the window, and
 *  the space's chat keeps CHAT_MIN) */
export const roomFor = (width: number, side: number) =>
  Math.max(1, Math.min(MOST, Math.floor(Math.min(width * 0.8, width - side - CHAT_MIN) / TILE_MIN)))

/** the pane's tiles: a task maximized into the middle keeps its place among them, but isn't drawn twice */
const inPane = (ui: Open) => ui.tiles.filter((t) => t === null || t !== ui.max)

/** the tiles drawn: all of them, or on a window since made narrower as many as fit, the one in focus always among them */
export function shown(ui: Open, room: number): Tile[] {
  const all = inPane(ui)
  const i = all.indexOf(ui.task)
  if (i < 0) return [ui.task]
  const from = Math.max(0, Math.min(i - room + 1, all.length - room))
  return all.slice(from, from + room)
}

/** who takes the focus when `id` leaves: the tile to its right, else to its left; undefined: none is left */
export function next(ui: Open, id: Tile): Tile | undefined {
  const all = inPane(ui)
  const i = all.indexOf(id)
  return all[i + 1] !== undefined ? all[i + 1] : all[i - 1]
}

/** one tile is no tiles: the pane as it always was */
const many = (tiles: Tile[]) => (tiles.length > 1 ? tiles : [])

/** what any other change of the open task does to the tiles: one already shown only takes the focus, any other opens in
 *  the tile in focus, and the pane closed or showing something else lets them go */
export function follow(was: Open, now: Open): Pick<Open, 'task' | 'tiles'> {
  if (!was.tiles.length || now.pane !== 'tasks') return { task: now.task, tiles: [] }
  let tiles = was.tiles
  // the middle goes from one task to another (Next waiting): the new one takes the old one's place in the row
  if (was.max && now.max && now.max !== was.max && !tiles.includes(now.max)) tiles = tiles.map((t) => (t === was.max ? now.max : t))
  // the one in focus went to the middle: the focus stays in the pane
  if (now.max && now.task === now.max) {
    const to = next({ ...now, max: null, tiles }, now.max)
    return to === undefined ? { task: now.task, tiles: [] } : { task: to, tiles }
  }
  if (!tiles.includes(now.task)) tiles = tiles.map((t) => (t === was.task ? now.task : t))
  return { task: now.task, tiles: tiles.includes(now.task) ? tiles : [] }
}

/** Open beside: `id` (null: the task list, to pick from) as a new tile at the right end, in focus. Already shown: only
 *  the focus. No room for one more: the task list gives its place, else why not. */
export function beside(ui: Open, id: Tile, room: number): Pick<Open, 'task' | 'tiles'> | 'full' | 'narrow' {
  if (ui.pane !== 'tasks') return { task: id, tiles: [] }
  const tiles = ui.tiles.length ? ui.tiles : [ui.task]
  if (tiles.includes(id)) return { task: id, tiles: many(tiles) }
  const full = tiles.length >= MOST
  if (!full && inPane({ ...ui, tiles }).length < room) return { task: id, tiles: [...tiles, id] }
  if (tiles.length > 1 && tiles.includes(null)) return { task: id, tiles: tiles.map((t) => (t === null ? id : t)) }
  return full ? 'full' : 'narrow'
}

/** close one tile; null: it was the pane's last, so the pane closes */
export function without(ui: Open, id: Tile): Pick<Open, 'task' | 'tiles'> | null {
  const to = next(ui, id)
  if (!ui.tiles.includes(id) || to === undefined) return null
  return { task: ui.task === id ? to : ui.task, tiles: many(ui.tiles.filter((t) => t !== id)) }
}

/** the tile to the left or right of the one in focus (the end one stays) */
export function step(ui: Open, by: 1 | -1): Tile {
  const all = inPane(ui)
  return all[Math.max(0, Math.min(all.length - 1, all.indexOf(ui.task) + by))] ?? null
}

/** tasks gone from the list leave their tiles */
export function keep(ui: Open, gone: (id: string) => boolean): Pick<Open, 'task' | 'tiles'> {
  let at: Pick<Open, 'task' | 'tiles'> = { task: ui.task, tiles: ui.tiles }
  for (const id of ui.tiles) if (id && gone(id)) at = without({ ...ui, ...at }, id) ?? { task: null, tiles: [] }
  return at.task && gone(at.task) ? { task: null, tiles: at.tiles } : at
}

/** in the page's address ("a,-,b"; -: the task list), so a reload keeps them */
export const toUrl = (tiles: Tile[]) => tiles.map((t) => t ?? '-').join(',')
export function fromUrl(q: string | null, task: Tile): Tile[] {
  const tiles = [...new Set((q ?? '').split(',').filter(Boolean).map((t) => (t === '-' ? null : t)))].slice(0, MOST)
  return tiles.includes(task) ? many(tiles) : []
}

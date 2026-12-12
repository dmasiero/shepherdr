// fork: (Task tiles on desktop) the Tasks pane's tiles as drawn now: what is open (tiles.ts) against this window's room.
import { useSyncExternalStore } from 'react'
import { getState, has, sideHidden, subscribe, useUI } from './kernel.ts'
import { roomFor, shown, type Tile } from './tiles.ts'

/** how many tiles this window holds. The list's width is read from its variable, never measured: no layout is forced */
export function room(): number {
  if (typeof document === 'undefined') return 1
  const kept = parseFloat(document.documentElement.style.getPropertyValue('--side-w'))
  const own = matchMedia('(pointer:coarse)').matches ? 288 : 240
  return roomFor(innerWidth, sideHidden(getState().ui) ? 0 : kept || own)
}

const onRoom = (l: () => void) => {
  const off = subscribe(l)
  // app-resized: an edge was dragged (resize.ts)
  addEventListener('resize', l)
  addEventListener('app-resized', l)
  return () => {
    off()
    removeEventListener('resize', l)
    removeEventListener('app-resized', l)
  }
}

/** one, the open task (or null, the list), unless several are open on a desktop and fit */
export function useTiles(): Tile[] {
  const ui = useUI()
  const n = useSyncExternalStore(onRoom, room, () => 1)
  return has('tiles') && !ui.phone && ui.pane === 'tasks' && ui.tiles.length ? shown(ui, n) : [ui.task]
}

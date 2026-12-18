// fork: (Alignment Call) a list you put in order by hand: the wrap-up's focuses, and Momentum's memory page. The drag is
// drag.ts's own, as in the side list: from its grip a row moves at once, with a finger, a pencil or a mouse (a whole
// row: a mouse at once, a finger after a hold, so a swipe still scrolls). Without dragging: the grip takes the arrow
// keys, Home and End, and a tap on it (or a screen reader's) opens the same moves as a menu.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { press, pressing } from './drag.ts'
import { IOS, still } from './motion.ts'
import { openMenu } from './overlay.tsx'
import { I } from './ui.tsx'
import './reorder.css'

/** which place row `i` shows while one is dragged from its place to another */
export const placeOf = (i: number, d: { from: number; to: number } | null) =>
  !d ? i : i === d.from ? d.to : i > d.from && i <= d.to ? i - 1 : i < d.from && i >= d.to ? i + 1 : i

/** the ids with the one at `from` at `to` */
export function moved(ids: string[], from: number, to: number) {
  const out = ids.filter((_, i) => i !== from)
  out.splice(to, 0, ids[from]!)
  return out
}

/** what is shown, held as it was while a row is under a finger: what comes in meanwhile shows as it is let go */
export function useStill<T>(now: T): [T, (held: boolean) => void] {
  const [held, setHeld] = useState(false)
  const kept = useRef(now)
  if (!held) kept.current = now
  return [kept.current, setHeld]
}

/** ids: the rows, as they show. move: one of them has another place, and the ids in their new order. hold: a drag
 *  starts or ends (it ends just before its move). whole: the row itself can be dragged, not only its grip. */
export function useReorder({ ids, move, hold, whole }: { ids: string[]; move: (id: string, ids: string[]) => void; hold?: (on: boolean) => void; whole?: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null)
  const [said, setSaid] = useState('')
  const now = useRef({ ids, move, hold })
  now.current = { ids, move, hold }
  const up = useRef(false)
  /** until when a new order is the drop's own: its rows are in place already */
  const dropped = useRef(0)
  const focus = useRef<string | null>(null)
  useEffect(() => () => { if (up.current) { up.current = false; now.current.hold?.(false) } }, [])

  // an order that changed by itself (said, typed, a key) glides there; a drag has settled its rows already
  const last = useRef<Map<string, number> | null>(null)
  useLayoutEffect(() => {
    const rows = [...(box.current?.querySelectorAll<HTMLElement>(':scope > [data-row]') ?? [])]
    const at = new Map(rows.map((r) => [r.dataset.row!, r.offsetTop]))
    const was = last.current
    last.current = at
    if (focus.current) {
      const grip = rows.find((r) => r.dataset.row === focus.current)?.querySelector<HTMLElement>('.grip')
      focus.current = null
      grip?.focus({ preventScroll: true })
      grip?.scrollIntoView({ block: 'nearest' })
    }
    const same = !was || [...was.keys()].join('\n') === [...at.keys()].join('\n')
    if (drag || performance.now() < dropped.current || same || still()) return
    for (const r of rows) {
      const from = was.get(r.dataset.row!)
      if (from === undefined) r.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: 'ease-out' })
      else if (from !== r.offsetTop) r.animate([{ transform: `translateY(${from - r.offsetTop}px)` }, { transform: 'none' }], { duration: 260, easing: IOS })
    }
  })

  const go = (id: string, label: string, to: number, keys = false) => {
    const { ids, move } = now.current
    const from = ids.indexOf(id)
    if (from < 0 || to < 0 || to >= ids.length || to === from) return
    if (keys) focus.current = id
    setSaid(`${label}: now ${to + 1} of ${ids.length}`)
    move(id, moved(ids, from, to))
  }
  return {
    box,
    /** what a screen reader hears after a move */
    live: <span className="vh" role="status">{said}</span>,
    /** the place row `i` shows now, as the dragged one passes */
    at: (i: number) => placeOf(i, drag),
    row: (id: string) => ({
      'data-row': id,
      onPointerDown: (e: PointerEvent<HTMLElement>) => {
        const grip = !!(e.target as Element).closest('.grip')
        if (!grip && !whole) return
        press(e, {
          id,
          level: 'row',
          now: grip,
          get siblings() { return now.current.ids },
          lift: () => { up.current = true; now.current.hold?.(true) },
          slot: (from, to) => setDrag({ from, to }),
          release: () => { if (up.current) { up.current = false; dropped.current = performance.now() + 50; setDrag(null); now.current.hold?.(false) } },
          drop: (next) => now.current.move(id, next),
        })
      },
      onContextMenu: (e: { preventDefault: () => void }) => { if (pressing()) e.preventDefault() },
    }),
    grip: (id: string, label: string) => {
      const i = ids.indexOf(id), end = ids.length - 1
      return (
        <button type="button" className="grip" disabled={ids.length < 2} aria-haspopup="menu" aria-keyshortcuts="ArrowUp ArrowDown" aria-label={`Move: ${label}, ${i + 1} of ${ids.length}`}
          onKeyDown={(e: KeyboardEvent) => {
            const to = { ArrowUp: i - 1, ArrowDown: i + 1, Home: 0, End: end }[e.key]
            if (to === undefined || e.metaKey || e.ctrlKey || e.altKey) return
            e.preventDefault()
            e.stopPropagation()
            go(id, label, to, true)
          }}
          onClick={(e) => openMenu(e.currentTarget, [
            ...(i > 1 ? [{ icon: 'send' as const, label: 'Move to the top', run: () => go(id, label, 0) }] : []),
            ...(i > 0 ? [{ icon: 'up' as const, label: 'Move up', run: () => go(id, label, i - 1) }] : []),
            ...(i < end ? [{ icon: 'down' as const, label: 'Move down', run: () => go(id, label, i + 1) }] : []),
          ], { label: `Move: ${label}` })}>
          <I n="grip" />
        </button>
      )
    },
  }
}

// Every split can be dragged: the edge between the list and the chat, between the chat and the pane, and the top of
// the terminal. Double-click puts it back. Sizes are remembered on this device. A phone has no splits.
// SHEP-336: a double tap (a finger or a pen) on the edge beside the pane swaps the chat and the pane, as Android's split
// screen does; a mouse's double click still puts the size back. With the pane on the left its edge drags the other way.
import type { PointerEvent as RPE } from 'react'

// app: the edge of a wide pane (an MCP App's view beside the chat), kept apart from the other panes' width
// fork: tiles: the edge of the Tasks pane with several tasks side by side, its own width too (Task tiles on desktop)
type Edge = 'side' | 'pane' | 'app' | 'term' | 'tiles'
const VAR: Record<Edge, string> = { side: '--side-w', pane: '--pane-w', app: '--app-w', term: '--term-h', tiles: '--tiles-w' }
const KEY = 'shepherdr.sizes'
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))

function load(): Partial<Record<Edge, number>> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Record<Edge, number>>
  } catch {
    return {}
  }
}
function save(sizes: Partial<Record<Edge, number>>) {
  try {
    localStorage.setItem(KEY, JSON.stringify(sizes))
  } catch {
    /* a private window */
  }
}

/** The chat's least width beside the list and the pane, however wide those two are dragged. */
export const CHAT_MIN = 360

/** The limits: the list 180 px to 40% of the window, the pane 280 px to 80%, a wide pane 320 px to 70%, each also
 *  leaving the chat CHAT_MIN beside `others` (the width the other split takes), the terminal 80 px up to the chat's
 *  height less room for the message box.
 *  fork: (Wider tasks pane on big screens) no fixed caps on the list (was 440 px) and the pane (was 820 px): on a
 *  5120 px window those won long before 40% and 60%; the chat's least width keeps the two from squeezing it out.
 *  fork: (Tasks pane up to 80%) the pane's share is 80% of the window (upstream: 60%); on a smaller window the chat's
 *  least width stops it first. */
export function limit(edge: Edge, v: number, width: number, chatHeight: number, others = 0, least = 280): number {
  const room = width - others - CHAT_MIN
  if (edge === 'side') return clamp(v, 180, Math.max(180, Math.min(width * 0.4, room)))
  // fork: tiles as the pane, never under what they need together (`least`)
  if (edge === 'pane' || edge === 'tiles') return clamp(v, least, Math.max(least, Math.min(width * 0.8, room)))
  if (edge === 'app') return clamp(v, 320, Math.max(320, Math.min(width * 0.7, room)))
  return clamp(v, 80, Math.max(80, chatHeight - 260))
}

/** fork: (Tasks pane up to 80%) the remembered sizes fitted to a window `width` px wide: the list first (to 40%), then
 *  the pane and a wide pane in what is left beside it, so the chat keeps CHAT_MIN. `side` is the list's width when
 *  none is remembered. The terminal's height is left as remembered.
 *  fork: (Task pane broken on a fold) `hidden`: the list isn't on screen, so it takes no room from the panes. */
export function fit(sizes: Partial<Record<Edge, number>>, width: number, side: number, hidden = false): Partial<Record<Edge, number>> {
  const out: Partial<Record<Edge, number>> = { ...sizes }
  if (typeof sizes.side === 'number') out.side = limit('side', sizes.side, width, 0)
  const others = hidden ? 0 : out.side ?? side
  if (typeof sizes.pane === 'number') out.pane = limit('pane', sizes.pane, width, 0, others)
  if (typeof sizes.app === 'number') out.app = limit('app', sizes.app, width, 0, others)
  return out
}

let fitting = false
let listHidden = false

/** put the remembered sizes on the page, fitted to the window; again whenever its width changes (a resize, or the
 *  browser zoomed in: fewer CSS px). The remembered sizes stay as they are, so zooming back out brings them back.
 *  fork: (Tasks pane up to 80%) upstream set them once at load, so a wide pane zoomed in took the chat's whole room
 *  fork: (Task pane broken on a fold) and whenever the list hides or shows (`hidden`, from App): it hides beside an
 *  open pane under 1024 px, where counting it left an unfolded phone's pane its least 280 px. The list's own width is
 *  .app's --side (a finger's is wider), which the root doesn't have. */
export function applySizes(hidden = listHidden) {
  listHidden = hidden
  const root = document.documentElement
  const app = document.querySelector('.app') ?? root
  const s = fit(load(), root.clientWidth || innerWidth, parseFloat(getComputedStyle(app).getPropertyValue('--side')) || 240, hidden)
  for (const k of Object.keys(VAR) as Edge[]) if (typeof s[k] === 'number') root.style.setProperty(VAR[k], `${s[k]}px`)
  if (fitting) return
  fitting = true
  let w = innerWidth
  addEventListener('resize', () => {
    if (innerWidth === w) return
    w = innerWidth
    applySizes()
  })
}

/** two taps this close (ms) and this near (px) are a double tap */
const TAP2_MS = 350
const TAP_PX = 10
let lastTap: { at: number; x: number; y: number; edge: Edge } | null = null
let lastType = 'mouse'

/** Is a tap at (x, y) at `at` the second of a double tap on the same edge? */
export function secondTap(prev: typeof lastTap, at: number, x: number, y: number, which: Edge): boolean {
  return !!prev && prev.edge === which && at - prev.at < TAP2_MS && Math.hypot(x - prev.x, y - prev.y) < TAP_PX * 3
}

/** props for an edge's handle; `onDoubleTap`: what a double tap with a finger or pen does instead of resizing;
 *  fork: `least`: the tiles' least width */
export function edge(which: Edge, onDoubleTap?: () => void, least?: number) {
  return {
    'aria-hidden': true,
    onDoubleClick: () => {
      // a finger's double tap already did its own thing (Chrome sends a dblclick after it too)
      if (onDoubleTap && lastType !== 'mouse') return
      document.documentElement.style.removeProperty(VAR[which])
      const s = load()
      delete s[which]
      save(s)
    },
    onPointerDown: (e: RPE<HTMLElement>) => {
      e.preventDefault()
      lastType = e.pointerType
      const touch = e.pointerType !== 'mouse'
      if (onDoubleTap && touch && secondTap(lastTap, e.timeStamp, e.clientX, e.clientY, which)) {
        lastTap = null
        onDoubleTap()
        return
      }
      const el = e.currentTarget
      const shell = el.closest('.shell')?.getBoundingClientRect() ?? new DOMRect(0, 0, innerWidth, innerHeight)
      const col = el.closest('.col')
      const chatH = col?.getBoundingClientRect().height ?? innerHeight
      const term = col?.querySelector<HTMLElement>('.tdr .termbox')
      const t0 = term?.getBoundingClientRect().height ?? 170
      const y0 = e.clientY
      const x0 = e.clientX
      const down = e.timeStamp
      // the pane on the left (the chat swapped to the right): its width runs from its own left edge
      const pane = el.closest('.shell')?.querySelector<HTMLElement>(':scope > .pane')
      const paneLeft = el.closest('.shell')?.classList.contains('swap') ? pane?.getBoundingClientRect().left ?? null : null
      // fork: (Wider tasks pane on big screens) the other split's width, so the chat keeps CHAT_MIN between them
      const other = el.closest('.shell')?.querySelector<HTMLElement>(which === 'side' ? ':scope > .pane' : ':scope > .side')
      const others = which === 'term' ? 0 : other?.getBoundingClientRect().width ?? 0
      let last = 0
      let far = 0
      el.classList.add('on')
      try {
        el.setPointerCapture(e.pointerId)
      } catch {
        /* a pointer the page no longer has */
      }
      const move = (ev: PointerEvent) => {
        far = Math.max(far, Math.hypot(ev.clientX - x0, ev.clientY - y0))
        if (touch && far < TAP_PX) return
        const raw = which === 'side' ? ev.clientX - shell.left : which !== 'term' ? (paneLeft !== null ? ev.clientX - paneLeft : shell.right - ev.clientX) : t0 + (y0 - ev.clientY)
        last = limit(which, raw, shell.width, chatH, others, least)
        document.documentElement.style.setProperty(VAR[which], `${last}px`)
      }
      const end = () => {
        el.classList.remove('on')
        el.removeEventListener('pointermove', move)
        el.removeEventListener('pointerup', end)
        el.removeEventListener('pointercancel', end)
        lastTap = touch && far < TAP_PX ? { at: down, x: x0, y: y0, edge: which } : null
        if (last) save({ ...load(), [which]: last })
        dispatchEvent(new Event('app-resized'))
      }
      el.addEventListener('pointermove', move)
      el.addEventListener('pointerup', end)
      el.addEventListener('pointercancel', end)
    },
  }
}

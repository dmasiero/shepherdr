// fork: Task tiles on desktop (an experiment, Settings › Plugins can turn it off): up to three task chats side by side
// in the Tasks pane, like windows in a tiling window manager. Each is the whole task chat with its own box, draft, cards
// and scroll place; one has the focus, and it is the app's open task (`ui.task`), so a plain click, the keys and Next
// waiting act on it as they always did. The rules are web/src/tiles.ts', the pane's width web/src/resize.ts'.
import { useLayoutEffect, useRef, type FC } from 'react'
import { definePlugin, getState, notice, setUI, useSnap, useUI, type Command } from '@client/kernel.ts'
import { withCursor } from '@client/commands.ts'
import { useTiles, room } from '@client/use-tiles.ts'
import { beside, MOST, step, type Tile } from '@client/tiles.ts'
import { cx } from '@client/ui.tsx'
import { useOne } from '@client/one-box.ts'
import { open } from '@plugins/tasks/client.tsx'
import { tstate } from '@shared/view.ts'
import './tiles.css'

/** open a task beside the ones shown; null: the task list, to pick one from */
export function openBeside(id: Tile) {
  const t = id ? getState().snap?.tasks.find((x) => x.id === id) : undefined
  // one not started has no chat yet: its Start dialog, as a plain click
  if (t && tstate(t) === 'next' && !t.agent && !t.started) return open(t)
  const to = beside(getState().ui, id, room())
  if (to === 'full') return void notice(`${MOST} tasks are side by side: close one first`)
  if (to === 'narrow') return void notice('No room for another task here: make the window wider, or hide the list')
  setUI({ ...to, pane: 'tasks', art: null, artWide: false, search: false, jump: null, chatLink: null })
}

function Tiles({ Slot }: { Slot: FC<{ id: Tile; drawer?: boolean }> }) {
  const tiles = useTiles()
  const snap = useSnap()
  const at = useUI((u) => u.task)
  const term = useUI((u) => u.tterm)
  const several = tiles.length > 1
  // One box for the tiles (web/plugins/onebox): the one the shared box writes to is marked
  const one = useOne()
  // the terminal stays under the task it was opened on: one jumping along with the focus would move what is clicked
  const termAt = useRef<Tile>(null)
  if (!term) termAt.current = null
  else if (!termAt.current || !tiles.includes(termAt.current)) termAt.current = at
  // the focus moved while the cursor was in another tile's box (Alt+` works there, a voice call too): the cursor goes
  // along, so what is typed next never lands in the task just left
  useLayoutEffect(() => {
    const was = document.activeElement
    const from = several && was instanceof HTMLElement && was.matches('input, textarea') ? was.closest<HTMLElement>('.ttile') : null
    if (!from || from.dataset.tile === (at ?? '')) return
    const box = [...from.parentElement!.children].find((t) => (t as HTMLElement).dataset.tile === (at ?? ''))?.querySelector<HTMLTextAreaElement>('textarea[data-box]')
    if (!box) return (was as HTMLElement).blur()
    box.focus({ preventScroll: true })
    box.setSelectionRange(box.value.length, box.value.length)
  }, [at, several])
  const focus = (id: Tile, el: EventTarget) => {
    // Close on a tile out of focus leaves the focus where it is
    if (several && !(el as Element).closest?.('[data-tile-close]') && getState().ui.task !== id) setUI({ task: id })
  }
  return (
    <div className="tiles">
      {tiles.map((id) => (
        // by its task, so opening, closing or focusing another never starts this one's chat (its scroll, a half
        // answered card) over
        <section key={id ?? '-'} className={cx('col pane ttile', several && id === at && 'on', several && one.on && id && 'nobox', several && one.on && id && id === one.to && 'to')} data-tile={id ?? ''}
          aria-label={several ? (id ? snap?.tasks.find((t) => t.id === id)?.name : 'Tasks') : undefined}
          onPointerDownCapture={(e) => focus(id, e.target)} onFocusCapture={(e) => focus(id, e.target)}>
          <Slot id={id} drawer={id === termAt.current} />
        </section>
      ))}
    </div>
  )
}

const row = () => document.activeElement?.closest<HTMLElement>('[data-task-row]')?.dataset.taskRow
const several = () => { const { ui } = getState(); return !ui.phone && ui.pane === 'tasks' && ui.tiles.length > 1 }

/** B: beside, on the row the keyboard is on, else another beside the open task. [ and ]: the two keys that sit side by
 *  side, pointing left and right. A message box keeps these plain keys (keys.ts), so each has the same one with Alt for
 *  while you type (Task keys work while typing). All free: Chrome on Linux has Alt+D, E, F and Alt+←/→ (Back, Forward),
 *  a Mac has no dead key on them, sway has everything with its own Super key, the app has H, J and K. */
function commands(): Command[] {
  return [
    { id: 'tiles.beside', title: 'Open a task beside', area: 'Tasks', icon: 'panel', keys: ['B', 'Alt+B'], words: 'tile split side window column another', when: () => { const { ui } = getState(); return !ui.phone && ui.pane === 'tasks' && !!(row() || ui.task) }, run: () => withCursor(() => openBeside(row() ?? null)) },
    { id: 'tiles.left', title: 'Focus the task to the left', area: 'Tasks', keys: ['[', 'Alt+['], words: 'tile window column previous', when: several, run: () => withCursor(() => setUI((ui) => ({ task: step(ui, -1) }))) },
    { id: 'tiles.right', title: 'Focus the task to the right', area: 'Tasks', keys: [']', 'Alt+]'], words: 'tile window column next', when: several, run: () => withCursor(() => setUI((ui) => ({ task: step(ui, 1) }))) },
  ]
}

export default definePlugin({
  name: 'tiles',
  setup(reg) {
    reg.views.tiles = Tiles
    reg.taskMenu.push({ order: 4, rows: (t, where) => {
      const { ui } = getState()
      // maximized, it has the middle: nothing to sit beside. One not started has no chat yet
      if (ui.phone || ui.max === t.id || (tstate(t) === 'next' && !t.agent && !t.started)) return []
      return [where === 'row'
        ? { icon: 'panel', label: 'Open beside', cmd: 'tiles.beside', run: () => openBeside(t.id) }
        : { icon: 'panel', label: 'Open another beside', cmd: 'tiles.beside', run: () => openBeside(null) }]
    } })
    reg.commands.push(...commands())
    // Escape in a tile's message box, once nothing else wants it, leaves the box (its draft stays): the keys are back
    reg.keys.push({ order: 50, handle: (e) => {
      const box = document.activeElement
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || !several() || !(box instanceof HTMLTextAreaElement) || !box.dataset.box || !box.closest('.ttile')) return false
      box.blur()
      return true
    } })
  },
})

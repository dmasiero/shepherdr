// fork: Next waiting (an experiment, Settings › Plugins can turn it off): one key (N) and one small button that open
// the next task waiting on you, across every space, the one that has waited longest first, at its card, so going
// through them is one tap each. What waits is the app's own Needs you (order.ts); it opens as a link in the app does
// (openLink: its space, the task, the card brought into view).
import { definePlugin, getState, notice, openLink, useSnap, useUI, type Thread } from '@client/kernel.ts'
import { withCursor } from '@client/commands.ts'
import { isMac } from '@client/keys.ts'
import { I } from '@client/ui.tsx'
import './next.css'
import { isEverything } from '@shared/view.ts'
import { nextWaiter, waiters, type Waiter } from './order.ts'

/** the last one Next opened: once it is answered and gone from the list, Next carries on after it */
let last: Pick<Waiter, 'task' | 'at'> | null = null

/** the task on screen: maximized in the middle, else open in the pane */
const shownTask = () => { const ui = getState().ui; return ui.max ?? (ui.pane === 'tasks' ? ui.task : null) }

export function goNext() {
  const { snap, ui } = getState()
  if (!snap) return
  const list = waiters(snap)
  const here = shownTask()
  const w = nextWaiter(list, here, last)
  if (!w) return void notice('Nothing waits on you')
  if (w.task === here) return void notice('Nothing else waits on you')
  last = { task: w.task, at: w.at }
  // Everything shows every space's tasks: stay there; else its own space
  const place = isEverything(snap, ui.at) ? ui.at : w.place
  // a task maximized in the middle: the next one takes the middle too
  const q = new URLSearchParams({ place, [ui.max && !ui.phone ? 'max' : 'task']: w.task, ...(w.card ? { focus: w.card } : {}) })
  openLink(`?${q}`, true)
}

/** "Next 3": how many wait, and a tap opens the next one. None (or only the one on screen): no button */
function NextButton({ thread, compact }: { thread?: Thread; compact?: boolean }) {
  const snap = useSnap()
  const here = useUI((u) => u.max ?? (u.pane === 'tasks' ? u.task : null))
  if (!snap) return null
  const list = waiters(snap)
  const others = list.filter((w) => w.task !== (thread?.task?.id ?? here)).length
  if (!others) return null
  return (
    <button type="button" className={compact ? 'btn s nextw tight' : 'btn s nextw'} aria-label={`Next waiting task, ${list.length} ${list.length === 1 ? 'waits' : 'wait'} on you`} onClick={goNext}>
      {!compact && <span className="w">Next</span>}<span className="n">{list.length}</span><I n="right" />
    </button>
  )
}

function ChatNext({ thread }: { thread: Thread }) {
  const open = useUI((u) => !!u.max || (u.pane === 'tasks' && !!u.task))
  // a pane beside the chat leaves its header little room: the count and arrow only, so the space's name keeps its size
  const pane = useUI((u) => !u.phone && !!u.pane)
  return thread.task || open ? null : <NextButton compact={pane} />
}

/** one button, with several tasks side by side too (Task tiles on desktop): in the tile in focus, where the next one opens */
function TaskNext({ thread }: { thread: Thread }) {
  const other = useUI((u) => u.tiles.length > 0 && thread.where === 'pane' && u.task !== thread.task?.id)
  return other ? null : <NextButton thread={thread} />
}

export default definePlugin({
  name: 'next',
  setup(reg) {
    // a space's chat header, on a phone too, while no task is open (an open task's header has its own: never two)
    reg.header.push({ order: 5, phone: true, View: ChatNext })
    reg.taskHeader.push({ order: 5, View: TaskNext })
    // N: free, and the next of J/K (Tasks' next and previous), as Gmail's and Superhuman's N goes to the next one
    // and a chord for while you type (Task keys work while typing): a desktop puts the cursor in each chat's box it
    // opens, where N is a letter. Alt+N is free in Chrome and sway; on a Mac ⌥N is a dead key (the ~ of ñ), which the
    // page can't stop, so there it is ⌥⇧N
    reg.commands.push({ id: 'next.waiting', title: 'Next waiting task', area: 'Tasks', icon: 'right', keys: ['N', isMac() ? 'Alt+Shift+N' : 'Alt+N'], words: 'needs you waiting inbox queue jump review answer', run: () => withCursor(goNext) })
  },
})

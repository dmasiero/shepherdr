// fork: Back to the last task (an experiment, Settings › Plugins can turn it off): one key (Alt+`) flips between the last two
// things looked at, like Alt+Tab or sway's `workspace back_and_forth`, across spaces, and Alt+Shift+` lists the recent ones. What
// was looked at is read off the app's own state (order.ts), kept on this device only (localStorage); going there is a
// link in the app as any other (openLink), so drafts stay and Back undoes it. The app opens every chat at its newest
// message; a flip puts you back where you were reading instead.
import { useState } from 'react'
import { definePlugin, getState, notice, openLink, openTask, subscribe, useSnap } from '@client/kernel.ts'
import { keysOf } from '@client/commands.ts'
import { chordOf } from '@client/keys.ts'
import { Kbd } from '@client/kbd.tsx'
import { hasLayer, openForm } from '@client/overlay.tsx'
import { SpaceIcon } from '@client/space-icon.tsx'
import { IB, Row } from '@client/ui.tsx'
import { StatusIcon } from '@plugins/tasks/icon.tsx'
import type { Snapshot } from '@shared/types.ts'
import { headLine, placeOf, spaceLabel, taskChat, taskOf } from '@shared/view.ts'
import { hrefOf, keyOf, recent, restore, settle, spaceOf, spotOf, visit, type Spot, type Trail } from './order.ts'

/* ---------- what was looked at ---------- */

const STORE = 'shepherdr.back'
let trail: Trail = restore(null)

function look() {
  const spot = spotOf(getState().ui)
  if (!spot) return
  const next = visit(trail, spot, Date.now())
  if (next === trail) return
  // the page still shows the one being left: where it was read to
  if (trail.now && keyOf(trail.now) !== keyOf(spot)) keepReading(trail.now)
  trail = next
  try {
    localStorage.setItem(STORE, JSON.stringify(trail))
  } catch {
    /* a private window: gone with it */
  }
}

/* ---------- where it was read to ---------- */

/** by place: the message at the top of the view and how far above it it starts; none: at the newest message */
const reading = new Map<string, { msg: string; top: number }>()

function scroller(s: Spot): HTMLElement | null {
  const { snap } = getState()
  const t = snap && taskOf(snap, s.task)
  const chat = t ? taskChat(t) : s.task ? undefined : snap && placeOf(snap, s.place)?.chat
  return chat ? document.querySelector<HTMLElement>(`.scroll[data-scroll="${CSS.escape(chat)}"]`) : null
}

function keepReading(s: Spot) {
  const sc = scroller(s)
  reading.delete(keyOf(s))
  // at the newest message: it opens there anyway, with what came meanwhile
  if (!sc || sc.scrollHeight - sc.clientHeight - sc.scrollTop <= 2) return
  const top = sc.getBoundingClientRect().top
  const row = [...sc.querySelectorAll<HTMLElement>('[data-msg]')].find((r) => r.getBoundingClientRect().bottom > top)
  if (row) reading.set(keyOf(s), { msg: row.dataset.msg!, top: row.getBoundingClientRect().top - top })
}

/** once its chat is drawn (it opens at the newest message first), for at most a second and a half, until it holds */
function backToReading(s: Spot) {
  const at = reading.get(keyOf(s))
  if (!at) return
  const until = performance.now() + 1500
  let held = 0
  const step = () => {
    if (!trail.now || keyOf(trail.now) !== keyOf(s) || performance.now() > until) return
    const sc = scroller(s)
    const row = sc?.querySelector<HTMLElement>(`[data-msg="${CSS.escape(at.msg)}"]`)
    if (sc && row) {
      const off = row.getBoundingClientRect().top - sc.getBoundingClientRect().top - at.top
      if (Math.abs(off) < 2) held++
      else {
        held = 0
        sc.scrollBy({ top: off, behavior: 'instant' })
      }
    }
    if (held < 3) requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}

/* ---------- going back ---------- */

function open(s: Spot) {
  const { snap, ui } = getState()
  if (!snap) return
  trail = settle(trail)
  // a tile already on screen (Task tiles on desktop) only takes the focus: a link would open its chat at the newest again
  if (s.task && s.task !== ui.max && ui.pane === 'tasks' && ui.tiles.includes(s.task)) return openTask(s.task)
  openLink(hrefOf(s, snap, ui), true)
  backToReading(s)
}

const list = () => {
  const { snap } = getState()
  return snap ? recent(trail, snap) : []
}

export function flip() {
  const last = list()[0]
  if (last) open(last)
  else notice('Nothing to go back to yet')
}

function showRecent() {
  if (!list().length) return void notice('Nothing to go back to yet')
  openForm(Recent, { bare: true, label: 'Recent' })
}

/** the recent ones, the last one picked: Enter goes there, ↑ ↓ (and the list's own key again) walk, Esc closes. The
 *  flip's key goes to the first, as it would without the list */
function Recent({ close }: { close: () => void }) {
  const snap = useSnap()
  const [at, setAt] = useState(0)
  if (!snap) return null
  const spots = recent(trail, snap)
  const on = Math.min(at, spots.length - 1)
  const pick = (s: Spot | undefined) => {
    close()
    if (s) open(s)
  }
  const key = (e: React.KeyboardEvent) => {
    const chord = chordOf(e.nativeEvent)
    const down = e.key === 'ArrowDown' || (!!chord && keysOf('back.recent').includes(chord))
    if (down || e.key === 'ArrowUp') setAt((on + (down ? 1 : -1) + spots.length) % Math.max(1, spots.length))
    else if (e.key === 'Enter') pick(spots[on])
    else if (chord && keysOf('back.flip').includes(chord)) pick(spots[0])
    else return
    e.preventDefault()
  }
  const chord = keysOf('back.flip')[0]
  return (
    <div className="pk pal" tabIndex={-1} data-autofocus style={{ outline: 'none' }} onKeyDown={key}>
      <div className="hd">
        <h2 style={{ flex: 1 }}>Recent</h2>
        <IB icon="x" label="Close" onClick={close} />
      </div>
      <div className="list" role="listbox" aria-label="Recent" aria-activedescendant={spots.length ? `back-${on}` : undefined} style={{ minHeight: 0 }}>
        {spots.map((s, i) => (
          <SpotRow key={keyOf(s)} snap={snap} s={s} i={i} on={i === on} chord={i === 0 ? chord : undefined} over={() => i !== on && setAt(i)} pick={() => pick(s)} />
        ))}
      </div>
    </div>
  )
}

function SpotRow({ snap, s, i, on, chord, over, pick }: { snap: Snapshot; s: Spot; i: number; on: boolean; chord?: string; over: () => void; pick: () => void }) {
  const t = taskOf(snap, s.task)
  const space = spaceLabel(snap, spaceOf(s, snap))
  return (
    <Row
      id={`back-${i}`}
      role="option"
      aria-selected={on}
      tabIndex={-1}
      lead={t ? <StatusIcon t={t} time="none" /> : <SpaceIcon snap={snap} id={s.place} />}
      label={t ? t.name : space}
      sub={t ? `${space} · ${headLine(t)}` : 'Chat'}
      end={chord ? <Kbd chord={chord} /> : undefined}
      onMouseMove={over}
      onClick={pick}
    />
  )
}

export default definePlugin({
  name: 'back',
  setup(reg) {
    try {
      trail = restore(JSON.parse(localStorage.getItem(STORE) ?? 'null'))
    } catch {
      /* nothing kept, or not ours: a new trail */
    }
    subscribe(look)
    // Alt+` sits by Alt+Tab and is free in the app, in Chrome on Linux and in sway (its keys hold the logo key). A chord,
    // not a letter: on a desktop every chat opened puts the cursor in its message box (#1550), where a letter is typing,
    // so a letter could never flip back. It types nothing, and a draft stays as it is. Not on a phone, nor over a dialog
    const when = () => { const { snap, ui } = getState(); return !!snap && !ui.phone && !ui.settings && !hasLayer() }
    reg.commands.push(
      { id: 'back.flip', title: 'Back to the last task', area: 'Go to', icon: 'back', keys: ['Alt+`'], words: 'previous flip switch toggle alt tab return recent', when, run: flip },
      { id: 'back.recent', title: 'Recent tasks', area: 'Go to', icon: 'clock', keys: ['Alt+Shift+`'], words: 'last switch switcher alt tab history back', when, run: showRecent },
    )
  },
})

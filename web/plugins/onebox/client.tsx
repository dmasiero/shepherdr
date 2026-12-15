// fork: One box for the tiles (an experiment, Settings › Plugins can turn it off): on a desktop with two or more task
// chats side by side (Task tiles, web/plugins/tiles), the message box under the space's chat writes to the space's chat or
// to one of them, and the tiles have none: they are for reading, for their cards and for their suggested replies. A line over the box says who it
// writes to, Send says it again, that tile is marked. It is the chat plugin's own Box, shown for that chat, so files,
// dictation, the model, answers to questions, Stop and the draft are that chat's as in its own box. Who it writes to, and
// why it never changes by itself with words in it, is web/src/one-box.ts'. Switched off, none of this runs.
import { createContext, useContext, type FC } from 'react'
import { flushSync } from 'react-dom'
import { placeholderOf } from '@client/App.tsx'
import { focusBox } from '@client/commands.ts'
import { isDictating } from '@client/dictate.tsx'
import { definePlugin, getDraft, getState, go, registry, setDraft, setUI, subscribe, useDraft, useSnap, useUI, type Thread } from '@client/kernel.ts'
import { getOne, OFF, setOne, settle, shared, stepTo, useOne, type One, type Seen } from '@client/one-box.ts'
import { chatSide, layoutNow } from '@client/sides.ts'
import { SpaceIcon } from '@client/space-icon.tsx'
import { shown } from '@client/tiles.ts'
import { room, useTiles } from '@client/use-tiles.ts'
import { Btn, cx, I } from '@client/ui.tsx'
import { ChatReplies } from '@plugins/chat/client.tsx' // fork: (Suggested replies in tiles)
import { getPastes } from '@plugins/chat/fold.ts'
import { StatusIcon } from '@plugins/tasks/icon.tsx'
import { openBeside } from '@plugins/tiles/client.tsx'
import type { Snapshot, Task } from '@shared/types.ts'
import { isEverything, placeDown, placeOf, spaceName, taskChat, taskOf } from '@shared/view.ts'
import './onebox.css'

type BoxView = FC<{ thread: Thread; placeholder: string; replies?: boolean }>

/* ---------- what is on screen, and in the person's hands ---------- */

const coarse = typeof matchMedia === 'function' ? matchMedia('(pointer:coarse)') : null

function see(): Seen {
  const { snap, ui } = getState()
  const at = ui.at
  const p = snap ? placeOf(snap, at) : undefined
  // only where the space's chat is in the middle with its box: not a phone or a fold (a finger), not a maximized task
  const ok = !!snap && !!p && !ui.phone && !ui.max && !coarse?.matches && !placeDown(snap, p.id)
    && !registry.middle.some((m) => m.when(ui)) && !registry.chatBody.some((b) => b.when(ui, { chat: p.chat, place: p.id, where: 'chat' }))
  if (!ok) return { ok, at, task: ui.task, tiles: [] }
  const tiles = ui.pane !== 'tasks' ? [] : ui.tiles.length ? shown(ui, room()) : [ui.task]
  return { ok, at, task: ui.task, tiles: tiles.filter((t): t is string => !!taskOf(snap, t)) }
}

/** the task it writes to, kept for when that leaves the list with words still written for it */
let last: Task | undefined
const taskTo = (snap: Snapshot, to: string) => taskOf(snap, to) ?? (last?.id === to ? last : undefined)

/** the chat it writes to */
function chatOf(to: string | null, at = getState().ui.at): string | undefined {
  const { snap } = getState()
  if (!snap) return undefined
  if (!to) return placeOf(snap, at)?.chat
  const t = taskTo(snap, to)
  return t && taskChat(t)
}

function holds(chat: string | undefined): boolean {
  if (!chat) return false
  const { ui } = getState()
  return !!getDraft(chat) || !!ui.files[chat]?.length || !!ui.reply[chat] || !!getPastes(chat).length
}

const FOOT = '.col.chat>.foot'
const boxEl = () => document.querySelector<HTMLTextAreaElement>(`${FOOT} textarea[data-box]`)
const inBox = () => !!document.activeElement?.closest(FOOT)

let was: Seen = { ok: false, at: '', task: null, tiles: [] }
function look() {
  const one = getOne()
  const ui = getState().ui
  // one task at a time, the usual day: nothing to work out
  if (!one.on && ui.tiles.length < 2) return void (was = { ...was, at: ui.at, ok: !!getState().snap && !ui.phone && !ui.max })
  const now = see()
  setOne(settle(was, now, one, { draft: isDictating() || holds(chatOf(one.to, one.from ?? (was.at || ui.at))), cursor: inBox() }))
  const { to: next } = getOne()
  const t = next && getState().snap ? taskOf(getState().snap!, next) : undefined
  if (t) last = t
  // the one task left has its own box again, which takes the keyboard as it opens: back to the one with words in it, or
  // what is typed next would land there
  if (getOne().on && was.tiles.length > 1 && now.tiles.length < 2)
    setTimeout(() => void ((document.activeElement === document.body || document.activeElement?.closest('.ttile [data-box]')) && boxEl()?.focus()))
  was = now
}

/** the person picks who it writes to; a tile takes the focus too, so the keys and the box agree */
function pick(to: string | null) {
  const { snap, ui } = getState()
  if (!getOne().on || !snap) return
  const t = to ? taskOf(snap, to) : undefined
  if (t) last = t
  // drawn at once: what is typed next must find the right box
  flushSync(() => setOne({ on: true, to }))
  if (to && ui.task !== to && was.tiles.includes(to)) setUI({ task: to })
}

/** pick and write: the cursor goes in the box */
function write(to: string | null) {
  pick(to)
  focusBox()
}

/* ---------- the box, in the middle and in a tile ---------- */

/** in a chat's messages: an MCP App's own full screen has a box too, and it keeps it */
const InMessages = createContext(false)

const nameOf = (snap: Snapshot, at: string, t: Task | null | undefined) => (t ? t.name : isEverything(snap, at) ? 'Everything' : spaceName(snap, placeOf(snap, at)!))

function wrapBox(Own: BoxView): BoxView {
  function OneBox({ thread, placeholder }: { thread: Thread; placeholder: string }) {
    const one = useOne()
    const inside = useContext(InMessages)
    const tiles = useTiles().filter(Boolean).length
    if (inside) return <Own thread={thread} placeholder={placeholder} />
    // a tile's: none, and with one task left only while the middle still holds what was written for that one. Its
    // suggested replies stay at its foot (fork: Suggested replies in tiles)
    if (thread.where === 'pane') return one.on && (tiles > 1 || one.to === thread.task?.id) ? <TileReplies thread={thread} /> : <Own thread={thread} placeholder={placeholder} />
    return <Middle Own={Own} one={thread.task ? OFF : one} thread={thread} placeholder={placeholder} />
  }
  return OneBox
}

/** fork: (Suggested replies in tiles) a tile's suggested replies, at its foot where its box was: a tap sends that one to
 *  this tile's task at once, by its own chat's key, whoever the one box writes to; a hold picks this task and puts the
 *  text in the one box to edit, as a hold does in a task's own box */
function TileReplies({ thread }: { thread: Thread }) {
  const id = thread.task?.id
  const edit = (text: string) => {
    if (!id) return
    setDraft(thread.chat, text)
    write(id)
    requestAnimationFrame(() => boxEl()?.setSelectionRange(text.length, text.length))
  }
  return id ? <ChatReplies chat={thread.chat} onEdit={edit} /> : null
}

/** The middle's box. One element in one place whoever it writes to, as when you switch spaces: the cursor stays in it */
function Middle({ Own, one, thread, placeholder }: { Own: BoxView; one: One; thread: Thread; placeholder: string }) {
  const snap = useSnap()!
  const ui = useUI()
  const t = one.to ? taskTo(snap, one.to) : undefined
  const left = one.from ? placeOf(snap, one.from) : undefined
  const at: Thread = t ? { chat: taskChat(t), place: t.place, task: t, where: 'chat' } : left ? { chat: left.chat, place: left.id, where: 'chat' } : thread
  const down = placeDown(snap, at.place)
  // a task drawn in a tile has its suggested replies there, not here too (fork: Suggested replies in tiles)
  const tiled = useTiles()
  const inTile = !!t && ui.pane === 'tasks' && tiled.includes(t.id)
  const why = !t && !left ? null : t && !taskOf(snap, t.id) ? <Gone t={t} thread={thread} />
    : down ? <p className="ob-note">Can't reach {down.name}, so nothing can be sent there now.</p>
    : t && registry.chatBody.some((b) => b.when(ui, { ...at, where: 'pane' })) ? <p className="ob-note">This task shows its terminal: type in it there.</p> : null
  return (
    <>
      {one.on && <Who one={one} />}
      {why ?? <Own key="box" thread={at} replies={!inTile} placeholder={t ? `Reply to ${t.name}` : at === thread ? placeholder : placeholderOf(snap, at)} />}
    </>
  )
}

/** the line over the box: everyone it can write to, the one it does marked; a pen on one with words waiting */
function Who({ one }: { one: One }) {
  const snap = useSnap()!
  const at = useUI((u) => u.at)
  const ids = useTiles().filter((id): id is string => !!taskOf(snap, id))
  const t = one.to ? taskTo(snap, one.to) : undefined
  const hidden = !!t && !ids.includes(t.id)
  const left = one.from && placeOf(snap, one.from)
  const space = <Chip key="space" on={!one.to && !left} chat={placeOf(snap, at)?.chat ?? ''} name={nameOf(snap, at, null)} icon={<SpaceIcon snap={snap} id={at} c="s16" />} run={() => write(null)} />
  const tasks = [...ids.map((id) => taskOf(snap, id)!), ...(hidden ? [t] : [])].map((x) => (
    <Chip key={x.id} on={x.id === one.to} chat={taskChat(x)} name={x.name} icon={<StatusIcon t={x} time="none" />} run={() => write(x.id)} />
  ))
  if (left) tasks.push(<Chip key="left" on chat={left.chat} name={nameOf(snap, left.id, null)} icon={<SpaceIcon snap={snap} id={left.id} c="s16" />} run={() => focusBox()} />)
  return (
    <div className="ob">
      <div className="ob-who" role="group" aria-label="Who this box writes to">
        <span className="ob-w">Write to</span>
        {chatSide(layoutNow()) === 'right' ? [...tasks, space] : [space, ...tasks]}
      </div>
      {hidden && taskOf(snap, t.id) && (
        <div className="ob-note" role="status">
          <span>This task's chat is closed. The box still writes to it.</span>
          <Btn small onClick={() => { openBeside(t.id); focusBox() }}>Show it</Btn>
        </div>
      )}
      {left && (
        <div className="ob-note" role="status">
          <span>You left this space. The box still writes to it.</span>
          <Btn small onClick={() => { go(left.id); focusBox() }}>Go back</Btn>
        </div>
      )}
    </div>
  )
}

function Chip({ on, chat, name, icon, run }: { on: boolean; chat: string; name: string; icon: React.ReactNode; run: () => void }) {
  return (
    <button type="button" className={cx('ob-c', on && 'on')} aria-pressed={on} onClick={run}>
      {icon}
      <span className="ob-n">{name}</span>
      {!on && <Waiting chat={chat} />}
    </button>
  )
}

/** words wait in that chat's own draft (asked only of the others, so typing never redraws the line) */
function Waiting({ chat }: { chat: string }) {
  const [text] = useDraft(chat)
  return text.trim() ? <span className="ob-d" role="img" aria-label="has a draft"><I n="pen" c="s16" /></span> : null
}

/** the task left the list while words were written for it: nothing can be sent there, and they go nowhere by themselves */
function Gone({ t, thread }: { t: Task; thread: Thread }) {
  const key = taskChat(t)
  const [text, setText] = useDraft(key)
  const move = () => {
    setDraft(thread.chat, [getDraft(thread.chat), text].filter(Boolean).join('\n\n'))
    setText('')
    write(null)
  }
  return (
    <div className="cbox ob-gone">
      {/* it takes the keys as a box does, so what is still being typed is no shortcut */}
      <textarea className="cin" readOnly autoFocus aria-label={`Written for ${t.name}`} value={text} />
      <div className="ob-note">
        <span>This task is no longer in the list, so this can't be sent to it.</span>
        {text && <Btn small onClick={move}>Move it to {nameOf(getState().snap!, thread.place, null)}</Btn>}
      </div>
    </div>
  )
}

/** beside Send: who gets it */
function SendTo({ thread }: { thread: Thread }) {
  const one = useOne()
  const snap = useSnap()
  if (!one.on || thread.where !== 'chat' || !snap) return null
  return <span className="ob-to">to <span className="ob-n">{nameOf(snap, thread.place, thread.task)}</span></span>
}

/* ---------- picking it by a click in a chat, by [ and ], and leaving it ---------- */

const CONTROL = 'a,button,input,textarea,select,summary,label,video,audio,iframe,[role="button"],[contenteditable],.tw'
/** the chat a click is in: a task's id, null for the space's, undefined for neither */
function chatAt(el: Element | null): string | null | undefined {
  const tile = el?.closest<HTMLElement>('.ttile')
  if (tile) return was.tiles.includes(tile.dataset.tile ?? '') ? tile.dataset.tile! : undefined
  return el?.closest('.col.chat>.scroll') ? null : undefined
}

/** a press on a chat's scroll bar only scrolls */
const onBar = (e: MouseEvent, el: Element) => el.matches?.('.scroll') && e.offsetX > el.clientWidth

function watch() {
  subscribe(look)
  for (const ev of ['resize', 'app-resized']) addEventListener(ev, look)
  // the cursor left the box: one whose tile is gone lets go of it. Once the focus has landed
  document.addEventListener('focusout', () => void (getOne().on && setTimeout(look)))
  // a press in a chat picks it. Not its Close or its scroll bar, nor while dictating: leaving a chat drops what is being said
  document.addEventListener('pointerdown', (e) => {
    const el = e.target as Element
    if (!getOne().on || isDictating() || el.closest?.('[data-tile-close]') || onBar(e, el)) return
    const to = chatAt(el)
    if (to !== undefined) pick(to)
  }, true)
  // a plain click on its words also puts the cursor in the box; not one on a button, nor text being marked to copy
  document.addEventListener('click', (e) => {
    const el = e.target as Element
    if (!getOne().on || e.defaultPrevented || isDictating() || !el.closest?.('.scroll') || el.closest(CONTROL)) return
    if (chatAt(el) === getOne().to && getSelection()?.isCollapsed !== false) focusBox()
  })
}

export default definePlugin({
  name: 'onebox',
  setup(reg) {
    // after chat and tiles (web/plugins.json's order), whose box and keys it builds on
    const { box, messages: Messages } = reg.views
    if (!box || !Messages) return
    reg.views.box = wrapBox(box)
    reg.views.messages = ({ thread }) => <InMessages.Provider value={true}><Messages thread={thread} /></InMessages.Provider>
    reg.boxButtons.push({ order: 90, View: SendTo })
    shared.chat = () => (getOne().on ? chatOf(getOne().to, getOne().from) : undefined)
    shared.to = (chat) => {
      const to = [null, ...was.tiles].find((id) => chatOf(id) === chat)
      if (to !== undefined && shared.chat?.() !== chat) pick(to)
    }
    // Focus the task to the left / right: here who the box writes to, the space's chat among them. Their keys, and any
    // chord added to them, stay the tiles plugin's
    for (const [id, by] of [['tiles.left', -1], ['tiles.right', 1]] as const) {
      const c = reg.commands.find((x) => x.id === id)
      if (!c) continue
      const run = c.run
      c.run = () => {
        if (!getOne().on) return run()
        const typing = inBox()
        pick(stepTo(getOne(), was.tiles, by, chatSide(layoutNow())))
        // a chat switched to takes the keyboard: not from a plain key, whose next press would be typed
        if (!typing) boxEl()?.blur()
      }
    }
    // Escape leaves the box, its draft kept, once nothing else wants it, as it does in a tile's own box
    reg.keys.push({ order: 50, handle: (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || !getOne().on || isDictating() || document.activeElement !== boxEl()) return false
      boxEl()?.blur()
      return true
    } })
    if (typeof document !== 'undefined') watch()
  },
})


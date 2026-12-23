// fork: (Momentum) the memory page and the runs' reports, in one window like Settings. The memory is what an Alignment
// Call left (the big picture, the ranked focuses), each with where it came from and what runs did for it; you can
// reword, rank, finish or drop any of it. A report is one run: its pieces by focus, then the Housekeeper's.
// The Momentum panel and the call open them by command: momentum.memory.open, momentum.run.open <a run's id>.
import './memory.css'
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { definePlugin, getState, notice, openArtifact, registry, setUI, useSnap, useUI } from '@client/kernel.ts'
import { available } from '@client/commands.ts'
import { confirm } from '@client/overlay.tsx'
import { useReorder, useStill } from '@client/reorder.tsx'
import { Btn, cx, Empty, I, IB, Row, Seg, useGrow } from '@client/ui.tsx'
import { open } from '@plugins/tasks/client.tsx'
import { StatusIcon } from '@plugins/tasks/icon.tsx'
import { openFocuses, place, textOf, titleOf, whyOf, type CallRow, type Focus, type Item, type Memory, type Piece, type Placed, type Run } from '@shared/momentum.ts'
import { budgetName, byFocus, cap, dayOf, hours, leftWords, pieceLine, pieceState, runWhen, sourceOf, standing, stopWords, ranked, taskFor } from './words.ts'

/* ---------- what the service has ---------- */

interface Data { memory: Memory | null; calls: CallRow[]; runs: Run[] | null; error: string | null }
let data: Data = { memory: null, calls: [], runs: null, error: null }
const listeners = new Set<() => void>()
/** what the page shows (tests set it) */
export const put = (p: Partial<Data>) => {
  data = { ...data, ...p }
  for (const l of listeners) l()
}
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l))
const useData = () => useSyncExternalStore(subscribe, () => data, () => data)

async function ask<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(`api/momentum/${path}`, body === undefined ? undefined : { method: 'PATCH', headers: { 'content-type': 'application/json', 'x-shepherdr': '1' }, body: JSON.stringify(body) })
  const v = (await r.json().catch(() => null)) as (T & { error?: string }) | null
  if (!r.ok || !v) throw new Error(v?.error || "Momentum's memory can't be reached right now.")
  return v
}

/** changes on their way: what is read meanwhile is older than what the page shows */
let sending = 0
let made = 0
let queue: Promise<unknown> = Promise.resolve()

async function refresh() {
  const was = made
  try {
    const [m, r] = await Promise.all([ask<{ memory: Memory; calls: CallRow[] }>('memory'), ask<{ runs: Run[] }>('runs')])
    put({ runs: r.runs, calls: m.calls, error: null, ...(sending || was !== made ? {} : { memory: m.memory }) })
  } catch (e) {
    put({ error: (e as Error).message })
  }
}

/** one change, in the order they were made; shown at once when `now` says how. False: it wasn't saved */
function change(body: unknown, now?: (m: Memory) => Memory): Promise<boolean> {
  made++
  sending++
  if (now && data.memory) put({ memory: now(data.memory) })
  const sent = queue.then(async () => {
    try {
      const { memory } = await ask<{ memory: Memory }>('memory', body)
      if (sending === 1) put({ memory, error: null })
      return true
    } catch (e) {
      notice((e as Error).message, { tone: 'error' })
      return false
    } finally {
      sending--
    }
  })
  queue = sent
  // what was shown at once isn't so: back to what is kept
  return sent.then((ok) => (ok || void refresh(), ok))
}

/** the focuses shown together, in the order you put them in */
const rank = (ids: string[]) => void change({ rank: ids }, (m) => ({ ...m, focuses: ranked(m.focuses, ids) }))

/** fork: (Shepherdr review, part two) Undo: open again and where it was among the others, not last (runs take them in order) */
async function undo(f: Focus, was: Placed) {
  if (await change({ focus: f.id, status: f.status }) && f.status === 'open' && data.memory) void rank(place(openFocuses(data.memory), was).map((x) => x.id))
}
export async function mark(f: Focus, status: Focus['status']) {
  const open = data.memory ? openFocuses(data.memory) : [], i = open.findIndex((x) => x.id === f.id)
  const was: Placed = { key: f.id, after: open[i - 1]?.id ?? null, before: open[i + 1]?.id ?? null }
  const ok = await change({ focus: f.id, status })
  if (ok) notice(status === 'done' ? 'Marked as done' : status === 'dropped' ? 'Taken off the list' : 'Back on the list', status === 'open' ? { tone: 'ok' } : { tone: 'ok', act: { label: 'Undo', run: () => void undo(f, was) } })
  return ok
}

/* ---------- parts ---------- */

const Tag = ({ space }: { space: string | null }) => <span className="mm-tag">{space ?? 'Every space'}</span>
const Rank = ({ n }: { n: number }) => <span className="mm-rk">{n}</span>

function Area({ value, onChange, label, rows }: { value: string; onChange: (v: string) => void; label: string; rows: number }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useGrow(ref, value)
  return <textarea ref={ref} className="inp mm-area" rows={rows} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />
}

/** one line of the big picture */
function Line({ i, edit, setEdit }: { i: Item; edit: string | null; setEdit: (id: string | null) => void }) {
  const [text, setText] = useState(i.text)
  const [busy, setBusy] = useState(false)
  if (edit !== i.id)
    return (
      <div className="mm-line">
        <div className="n">
          <p className="mm-big">{i.text}</p>
          <div className="mm-src">{i.space && <Tag space={i.space} />}{sourceOf(i)}</div>
        </div>
        <IB icon="pen" label="Edit this line" onClick={() => { setText(i.text); setEdit(i.id) }} />
      </div>
    )
  const save = async (t: string) => {
    setBusy(true)
    const ok = await change({ item: i.id, text: t })
    setBusy(false)
    if (ok) setEdit(null)
  }
  return (
    <div className="mm-line">
      <div className="n mm-form">
        <Area label="The big picture" rows={3} value={text} onChange={setText} />
        <div className="mm-acts">
          <Btn kind="danger" disabled={busy} onClick={() => confirm({ title: 'Remove this line?', body: 'Runs stop going by it.', ok: 'Remove', danger: true, run: () => save('') })}>Remove</Btn>
          <span className="mm-save">
            <Btn onClick={() => setEdit(null)}>Cancel</Btn>
            <Btn kind="pri" disabled={busy || !text.trim()} onClick={() => void save(text)}>Save</Btn>
          </span>
        </div>
      </div>
    </div>
  )
}

/** what runs did for a focus, and the last of it in words */
function Progress({ f, runs }: { f: Focus; runs: Run[] }) {
  const snap = useSnap()
  const n = standing(f, runs, snap)
  const last = f.progress.reduce<Focus['progress'][number] | null>((a, p) => (!a || p.at >= a.at ? p : a), null)
  return (
    <>
      <div className="mm-prog">
        <Tag space={f.space} />
        {n.working > 0 && <span><I n="working" c="c-working" />{n.working} running</span>}
        {n.ask > 0 && <span><I n="ask" c="c-ask" />{n.ask} with a question</span>}
        {n.ready > 0 && <span><I n="ready" c="c-ready" />{n.ready} ready</span>}
        {n.stopped > 0 && <span><I n="stop" c="c-mute" />{n.stopped} stopped</span>}
        {n.done > 0 && <span><I n="check" c="c-mute" />{n.done} done</span>}
      </div>
      <div className="mm-src">
        {last ? <button type="button" className="mm-last" onClick={() => setUI({ momentum: { view: 'run', run: last.run } })}>{`Last run: ${titleOf(last.note)}`}</button> : 'No run has worked on it yet'}
      </div>
    </>
  )
}

/** focuses shown together, dragged by their grips: the whole list, or one space's; each keeps to the places they hold */
function FocusList({ list, all, still, ...rest }: { list: Focus[]; all: Focus[]; still: (on: boolean) => void; edit: string | null; setEdit: (id: string | null) => void; runs: Run[] }) {
  const r = useReorder({ ids: list.map((f) => f.id), move: (_, ids) => rank(ids), hold: still })
  return (
    <div className="mm-list" ref={r.box}>
      {list.map((f, i) => <FocusRow key={f.id} f={f} n={all.indexOf(list[r.at(i)]!) + 1} row={r.row(f.id)} grip={r.grip(f.id, titleOf(f.text))} {...rest} />)}
      {r.live}
    </div>
  )
}

function FocusRow({ f, n, row, grip, edit, setEdit, runs }: { f: Focus; n: number; row: ReturnType<ReturnType<typeof useReorder>['row']>; grip: ReactNode; edit: string | null; setEdit: (id: string | null) => void; runs: Run[] }) {
  const [title, setTitle] = useState('')
  const [why, setWhy] = useState('')
  const [busy, setBusy] = useState(false)
  if (edit !== f.id)
    return (
      <div className="mm-row" {...row}>
        <Rank n={n} />
        <div className="n">
          <b>{titleOf(f.text)}</b>
          {whyOf(f.text) && <span className="mm-why">{whyOf(f.text)}</span>}
          <Progress f={f} runs={runs} />
          <div className="mm-src">{sourceOf(f)}</div>
        </div>
        <span className="mm-ud">
          {grip}
          <IB icon="pen" label={`Edit: ${titleOf(f.text)}`} onClick={() => { setTitle(titleOf(f.text)); setWhy(whyOf(f.text)); setEdit(f.id) }} />
        </span>
      </div>
    )
  const save = async (status?: Focus['status']) => {
    setBusy(true)
    const ok = status ? await mark(f, status) : await change({ focus: f.id, text: textOf(title, why) })
    setBusy(false)
    if (ok) setEdit(null)
  }
  return (
    <div className="mm-row" data-row={f.id}>
      <Rank n={n} />
      <div className="n mm-form">
        <input className="inp" aria-label="Focus" value={title} onChange={(e) => setTitle(e.target.value)} />
        <Area label="Why" rows={2} value={why} onChange={setWhy} />
        <div className="mm-acts">
          <Btn disabled={busy} onClick={() => void save('done')}>Mark as done</Btn>
          <Btn kind="danger" disabled={busy} onClick={() => void save('dropped')}>Take it off</Btn>
          <span className="mm-save">
            <Btn onClick={() => setEdit(null)}>Cancel</Btn>
            <Btn kind="pri" disabled={busy || !title.trim()} onClick={() => void save()}>Save</Btn>
          </span>
        </div>
      </div>
    </div>
  )
}

/** a call: its recap, then, asked for, the words you said */
function Call({ c }: { c: CallRow }) {
  const [shown, setShown] = useState(false)
  const [words, setWords] = useState<string | null>(null)
  const flip = async () => {
    setShown(!shown)
    if (words !== null || shown) return
    try {
      const { call } = await ask<{ call: { transcript?: string } }>(`memory/calls/${encodeURIComponent(c.id)}`)
      setWords(call.transcript?.trim() || 'No words were kept from this call.')
    } catch (e) {
      setShown(false)
      notice((e as Error).message, { tone: 'error' })
    }
  }
  return (
    <div className="mm-row">
      <I n="mic" c="c-mute" />
      <div className="n">
        <b>{cap(dayOf(c.at))}</b>
        {c.recap && <span className="mm-why">{shown ? c.recap : c.recap.split('\n')[0]}</span>}
        {shown && words !== null && <><div className="mm-src">What you said</div><p className="mm-words">{words}</p></>}
      </div>
      <Btn small aria-expanded={shown} onClick={() => void flip()}>{shown ? 'Close' : `${Math.max(1, Math.round(c.minutes))} min`}</Btn>
    </div>
  )
}

const TABS = ['Ranked', 'By space'] as const

export function MemoryPage() {
  const [{ memory: m, calls, runs }, still] = useStill(useData())
  const [tab, setTab] = useState<(typeof TABS)[number]>('Ranked')
  const [edit, setEdit] = useState<string | null>(null)
  const [over, setOver] = useState(false)
  if (!m) return null
  const focuses = openFocuses(m)
  const closed = m.focuses.filter((f) => f.status !== 'open')
  const callCmd = registry.commands.find((c) => c.id === 'momentum.call.start' && available(c))
  if (!m.bigPicture.length && !m.focuses.length && !calls.length)
    return (
      <div className="mm-none">
        <Empty title="Nothing in the memory yet">An Alignment Call fills it: you talk about where things are going, and every run goes by what you said.</Empty>
        {callCmd && <Btn kind="pri" onClick={() => { setUI({ momentum: null }); callCmd.run() }}><I n="mic" c="s16" />Start an Alignment Call</Btn>}
      </div>
    )
  const rows = (list: Focus[]) => <FocusList list={list} all={focuses} still={still} edit={edit} setEdit={setEdit} runs={runs ?? []} />
  const spaces = [...new Set(focuses.map((f) => f.space))]
  return (
    <>
      <h3 className="mm-h">The big picture</h3>
      {m.bigPicture.map((i) => <Line key={i.id} i={i} edit={edit} setEdit={setEdit} />)}
      {!m.bigPicture.length && <p className="mm-nil">Nothing yet.</p>}
      <h3 className="mm-h">Right now<span className="r"><Seg values={TABS} value={tab} onChange={setTab} label="Show the focuses" /></span></h3>
      {tab === 'Ranked' ? rows(focuses) : spaces.map((s) => <div key={s ?? ''}><div className="mm-sp">{s ?? 'Every space'}</div>{rows(focuses.filter((f) => f.space === s))}</div>)}
      {!focuses.length && <p className="mm-nil">No focus is open. Runs do only the Housekeeper's work.</p>}
      {closed.length > 0 && (
        <>
          <button type="button" className="grp mm-grp" aria-expanded={over} onClick={() => setOver(!over)}><I n="down" c="s16" />Done and dropped<span className="cnt">{closed.length}</span></button>
          {over && closed.map((f) => (
            <div className="mm-row" key={f.id}>
              <I n={f.status === 'done' ? 'check' : 'x'} c="c-mute" />
              <div className="n">
                <b>{titleOf(f.text)}</b>
                <div className="mm-prog"><Tag space={f.space} /><span>{f.status === 'done' ? 'Done' : 'Dropped'}</span></div>
                <div className="mm-src">{sourceOf(f)}</div>
              </div>
              <Btn small onClick={() => void mark(f, 'open')}>Put back</Btn>
            </div>
          ))}
        </>
      )}
      {calls.length > 0 && <><h3 className="mm-h">Your calls</h3>{calls.map((c) => <Call key={c.id} c={c} />)}</>}
    </>
  )
}

/* ---------- a run's report ---------- */

function PieceRow({ p }: { p: Piece }) {
  const snap = useSnap()
  const t = taskFor(snap, p.task)
  const state = pieceState(p, t)
  const icon = t ? <StatusIcon t={t} time="none" /> : <I n={state === 'done' ? 'check' : state === 'ready' ? 'ready' : state === 'ask' ? 'ask' : state === 'stopped' ? 'stop' : 'next'} c="c-mute" />
  const body = (
    <>
      {icon}
      <span className="n">{p.title}<small>{[pieceLine(p, state), p.kind === 'housekeeper' && p.space].filter(Boolean).join(' · ')}</small>{p.note && <small>{p.note}</small>}</span>
    </>
  )
  if (!t) return <div className="mm-piece">{body}</div>
  return (
    <button type="button" className="mm-piece" onClick={() => { open(t); if (getState().ui.momentum) setUI({ momentum: null }) }}>
      {body}
      <I n="right" c="s16 c-mute" />
    </button>
  )
}

export function Report({ id }: { id: string | null }) {
  const { runs, memory } = useData()
  const snap = useSnap()
  // one older than the list holds is asked for by its id
  const [old, setOld] = useState<Run | null>(null)
  const listed = id ? runs?.find((r) => r.id === id) : runs?.[0]
  const missing = !!id && !!runs && !listed
  const [gone, setGone] = useState(false)
  useEffect(() => {
    if (!missing) return
    let live = true
    setGone(false)
    ask<{ run: Run }>(`runs/${encodeURIComponent(id!)}`).then((v) => live && setOld(v.run), () => live && setGone(true))
    return () => { live = false }
  }, [id, missing])
  const r = listed ?? (old?.id === id ? old : null)
  if (!runs || (!r && missing && !gone)) return null
  if (!r) return <div className="mm-none"><Empty title={id ? 'That run is not here any more' : 'No run yet'}>{id ? 'Its record was removed.' : 'After Momentum has run, this shows what it did for each focus.'}</Empty></div>
  const states = r.pieces.map((p) => pieceState(p, taskFor(snap, p.task)))
  const n = (s: string) => states.filter((x) => x === s).length
  const house = r.pieces.filter((p) => p.kind === 'housekeeper')
  const rest = runs.filter((x) => x.id !== r.id)
  const hasPage = !!r.page && !!snap?.artifacts?.some((a) => a.id === r.page)
  return (
    <>
      <h3 className="mm-h">{runWhen(r)}</h3>
      <p className="mm-big">{leftWords(states)} {stopWords(r)}</p>
      <div className="mm-sum">
        <div><b>{n('ready')}</b><span>ready</span></div>
        <div><b>{n('ask')}</b><span>{n('ask') === 1 ? 'question' : 'questions'}</span></div>
        <div><b>{hours(r.agentHours ?? 0)}</b><span>agent time</span></div>
        <div><b>{budgetName(r)}</b><span>budget</span></div>
      </div>
      {hasPage && <Btn onClick={() => openArtifact(r.page!)}><I n="doc" c="s16" />Open its page</Btn>}
      <h3 className="mm-h">Your focuses</h3>
      {byFocus(r, memory).map((g, i) => (
        <div className="mm-fg" key={g.focus?.id ?? `x${i}`}>
          <div className="mm-fh">{g.rank ? <Rank n={g.rank} /> : <I n={g.focus?.status === 'done' ? 'check' : 'x'} c="c-mute" />}<span>{g.focus ? titleOf(g.focus.text) : g.title} {g.focus && <Tag space={g.focus.space} />}</span></div>
          {g.pieces.map((p) => <PieceRow key={p.task} p={p} />)}
          {!g.pieces.length && <p className="mm-nil in">Nothing this run.</p>}
        </div>
      ))}
      {!byFocus(r, memory).length && <p className="mm-nil">No focus is open.</p>}
      <h3 className="mm-h">Housekeeper</h3>
      <div className="mm-hk">{house.map((p) => <PieceRow key={p.task} p={p} />)}</div>
      {!house.length && <p className="mm-nil">Nothing this run.</p>}
      {rest.length > 0 && (
        <>
          <h3 className="mm-h">Other runs</h3>
          <div className="mm-runs">{rest.map((x) => <Row key={x.id} label={runWhen(x)} value={`${x.pieces.length} ${x.pieces.length === 1 ? 'piece' : 'pieces'}`} end={<I n="right" c="s16" />} onClick={() => setUI({ momentum: { view: 'run', run: x.id } })} />)}</div>
        </>
      )}
    </>
  )
}

/* ---------- the window ---------- */

const EVERY = 15_000

function Page({ at }: { at: { view: 'memory' | 'run'; run: string | null } }) {
  const phone = useUI((u) => u.phone)
  const { memory, runs, error } = useData()
  const ref = useRef<HTMLDivElement>(null)
  const pg = useRef<HTMLDivElement>(null)
  // the keys go to the part that scrolls: the page on a desktop, the whole window on a phone
  useEffect(() => { (phone ? ref : pg).current?.focus({ preventScroll: true }) }, [phone])
  useEffect(() => {
    void refresh()
    const again = () => { if (document.visibilityState === 'visible') void refresh() }
    const timer = setInterval(again, EVERY)
    document.addEventListener('visibilitychange', again)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', again) }
  }, [])
  // another page of it starts at its top
  useEffect(() => { for (const el of [ref.current, pg.current]) if (el) el.scrollTop = 0 }, [at.view, at.run])
  const close = () => setUI({ momentum: null })
  const last = !at.run || at.run === runs?.[0]?.id
  const go = (view: 'memory' | 'run') => setUI({ momentum: { view, run: null } })
  const body: ReactNode = memory && runs
    ? <>{error && <p className="mm-nil" role="status">{error}</p>}{at.view === 'memory' ? <MemoryPage /> : <Report id={at.run} />}</>
    : error ? <div className="mm-none"><Empty title="Can't show it">{error}</Empty><Btn onClick={() => void refresh()}>Try again</Btn></div> : null
  return (
    <div ref={ref} tabIndex={-1} className="win in mm" role="dialog" aria-modal="true" aria-label="Momentum">
      {phone ? (
        <div className="mm-top">
          <div className="hd"><IB icon="back" label="Back" onClick={close} /><div className="ttl"><span className="t1">Momentum</span></div></div>
          <div className="tabs">
            <button type="button" className="tab" aria-pressed={at.view === 'memory'} onClick={() => go('memory')}>Memory</button>
            <button type="button" className="tab" aria-pressed={at.view === 'run'} onClick={() => go('run')}>Last run</button>
          </div>
        </div>
      ) : (
        <div className="nav">
          <div className="lab" style={{ paddingTop: 0 }}>Momentum</div>
          <Row icon="layers" label="Memory" current={at.view === 'memory'} onClick={() => go('memory')} />
          <Row icon="doc" label="Last run" current={at.view === 'run' && last} onClick={() => go('run')} />
        </div>
      )}
      <div ref={pg} tabIndex={-1} className={cx('pg', 'mm-pg')}>
        {!phone && <span className="x"><IB icon="x" label="Close" onClick={close} /></span>}
        {body}
      </div>
    </div>
  )
}

function Window() {
  const at = useUI((u) => u.momentum)
  if (!at) return null
  return (
    <>
      <div className="scrim" onClick={() => setUI({ momentum: null })} />
      <Page at={at} />
    </>
  )
}

const show = (view: 'memory' | 'run', run: string | null = null) => setUI({ momentum: { view, run }, drawer: false, search: false, settings: null })

export default definePlugin({
  name: 'momentum-memory',
  setup(reg) {
    reg.windows.push(Window) // under the dialogs it opens
    reg.commands.push(
      { id: 'momentum.memory.open', title: "Momentum's memory", area: 'Go to', icon: 'layers', words: 'focus focuses big picture alignment priorities', run: () => show('memory') },
      { id: 'momentum.run.open', title: "Momentum's last run", area: 'Go to', icon: 'doc', words: 'report morning housekeeper while away', run: (id) => show('run', id ?? null) },
    )
  },
})

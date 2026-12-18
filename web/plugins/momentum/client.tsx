// fork: (Momentum switch and runs) Momentum's switch in the top bar (what it does and one button to its left, so the switch
// never moves; a phone shows its sign and the switch), the short menu its name opens, its page in Settings, and the banner
// that asks, when you are back while it runs, whether it goes on. The rules are shepherdr-task's (momentum.py); the call
// and the memory are their own plugins', run by command, and a row whose command isn't there hides.
import './momentum.css'
import { useEffect } from 'react'
import { definePlugin, notice, openArtifact, openSettings, openTask, registry, setUI, useSnap, useUI, type Command, type Thread } from '@client/kernel.ts'
import { available } from '@client/commands.ts'
import { openMenu } from '@client/overlay.tsx'
import { SRow } from '@client/settings.tsx'
import { Btn, I, IB, Row, Seg, Tgl } from '@client/ui.tsx'
import { open as openOf, TaskAgentSummary } from '@plugins/tasks/client.tsx'
import { taskFor } from '@plugins/momentum-memory/words.ts'
import { StatusIcon } from '@plugins/tasks/icon.tsx'
import { etaOf, taskLine } from '@shared/view.ts'
import { bannerWords, dayWords, navWords, openPieces, pieceLine, showBanner, statusWords, when, type Budget, type MomentumPiece, type MomentumShown, type MomentumStatus } from '@shared/momentum-switch.ts'
import { refreshAlign, tap, useMomentum, type Align } from './store.ts'

/** another Momentum plugin's command, when it is there to run */
function command(id: string): ((arg?: string) => void) | null {
  const c = registry.commands.find((x) => x.id === id) as (Omit<Command, 'run'> & { run: (arg?: string) => void }) | undefined
  return c && available(c as Command) ? c.run : null
}

const ICON: Record<MomentumStatus, [Parameters<typeof I>[0]['n'], string]> = {
  off: ['momentum', 'c-mute'], waiting: ['clock', 'c-mute'], running: ['momentum', 'c-working'], paused: ['pause', 'c-own'], limit: ['warn', 'c-ask'],
}
const Sign = ({ s }: { s: MomentumStatus }) => <I n={ICON[s][0]} c={ICON[s][1]} />

const pauseAll = () => void tap('pause', {}, 'Paused. Branches and progress are kept.')
const resume = () => void tap('resume', {}, 'Carrying on where they were')

const startAgain = () => void tap('start-again', {}, 'Carrying on')
/** the one thing to do about it now, if any */
const ACT: Partial<Record<MomentumStatus, { icon: 'pause' | 'play'; label: string; busy: string; name: string; run: () => void }>> = {
  running: { icon: 'pause', label: 'Pause all', busy: 'pause', name: 'Pausing…', run: pauseAll },
  paused: { icon: 'play', label: 'Resume', busy: 'resume', name: 'Resuming…', run: resume },
  limit: { icon: 'play', label: 'Start again', busy: 'start-again', name: 'Starting…', run: startAgain },
}

function ActBtn({ s, small }: { s: MomentumStatus; small?: boolean }) {
  const { busy } = useMomentum()
  const a = ACT[s]
  return a ? <Btn small={small} kind={s === 'running' ? 'str' : 'pri'} disabled={!!busy} onClick={a.run}><I n={a.icon} c="s16" />{busy === a.busy ? a.name : a.label}</Btn> : null
}

/** the switch itself: green when on, as Autopilot's was; every other switch keeps its colour */
function Switch({ now }: { now: MomentumShown }) {
  const { busy } = useMomentum()
  const flip = (on: boolean) => {
    const n = now.state.status === 'running' ? openPieces(now.run).length : 0
    void tap(on ? 'on' : 'off', {}, on ? 'Momentum is on' : n ? `Momentum is off. ${n} ${n === 1 ? 'task' : 'tasks'} paused, nothing lost.` : 'Momentum is off')
  }
  return <span className="mtg"><Tgl on={busy === 'on' ? true : busy === 'off' ? false : now.state.on} disabled={!!busy} onChange={flip} label="Momentum" /></span>
}

function openQuick(from: Element) {
  const pill = from.closest('.mom') ?? from
  const bare = !pill.querySelector('.mtg')?.getClientRects().length // no room for the switch itself: it's in the menu
  openMenu(pill, (close) => <Quick close={close} bare={bare} />, { label: 'Momentum', within: pill.closest('.col') })
}
/** by command: at the switch on screen, else (an open task on a phone has none) its page in Settings */
export function openMomentum() {
  setUI({ drawer: false })
  const pill = [...document.querySelectorAll('.mom')].find((e) => e.getClientRects().length)
  if (pill) openQuick(pill)
  else openSettings('all', 'Momentum')
}

/** in the top bar. Left of the switch what it does and its one button, right of it its name; with little room (a phone,
 *  a chat squeezed by a pane) only its sign, with how many run, and the switch (momentum.css) */
function Pill() {
  const { now, busy } = useMomentum()
  if (!now) return null
  const s = now.state
  const n = openPieces(now.run).length
  const word = `${navWords(s)}${s.status === 'running' && n ? ` ${n}` : ''}`
  const a = ACT[s.status]
  const menu = { type: 'button' as const, 'aria-haspopup': 'dialog' as const, onClick: (e: { currentTarget: Element }) => openQuick(e.currentTarget) }
  return (
    <div className="mom" data-momentum={s.status}>
      <button {...menu} className="apm" aria-label={`Momentum, ${word}. Quick settings`}><Sign s={s.status} />{s.status === 'running' && n > 0 && <b>{n}</b>}</button>
      {s.on && <button {...menu} className="apw">{s.status === 'limit' && <Sign s="limit" />}{word}</button>}
      {a && <button type="button" className="apq" aria-label={a.label} disabled={!!busy} onClick={a.run}><I n={a.icon} c="s16" /></button>}
      <Switch now={now} />
      <button {...menu} className="apn">Momentum<I n="down" c="s16 c-mute" /></button>
    </div>
  )
}

const BUDGETS: [Budget, string][] = [['light', 'Light'], ['normal', 'Normal'], ['heavy', 'Heavy']]
/** one held back stays in sight, dimmed: a tap says why */
function BudgetSeg({ now }: { now: MomentumShown }) {
  const { busy } = useMomentum()
  return (
    <div className="seg mbud" role="group" aria-label="Budget">
      {BUDGETS.map(([k, name]) => <button type="button" key={k} aria-pressed={now.state.budget === k} aria-disabled={!!now.held[k]} disabled={!!busy} onClick={() => (now.held[k] ? notice(`${name} is ${now.held[k]}`) : k !== now.state.budget && void tap('budget', { budget: k }))}>{name}</button>)}
    </div>
  )
}
const upTo = (now: MomentumShown) => { const b = now.budgets[now.state.budget]; return `Up to ${b.pieces} pieces and ${b.hours} agent-hours a run` }

/** the call, the memory and the last run's report (the memory page's, else the page the run published), where they are there */
function useLinks(now: MomentumShown | null, close: () => void) {
  const snap = useSnap()
  const go = (f: () => void) => () => { close(); f() }
  const call = registry.commands.find((c) => c.id === 'momentum.call.start')
  const start = command('momentum.call.start'), memory = command('momentum.memory.open'), report = command('momentum.run.open')
  const run = now && (now.state.status === 'limit' ? now.run : now.last)
  const page = run?.page && snap?.artifacts?.some((a) => a.id === run.page) ? run.page : null
  return {
    call: start && { label: call!.title.startsWith('Continue') ? 'Continue your call' : 'Start an Alignment Call', run: go(() => start()) },
    memory: memory && { run: go(() => memory()) },
    last: run && (report || page) ? { when: when(run.ended ?? run.started), run: go(() => (report ? report(run.id) : openArtifact(page!))) } : null,
  }
}

function Quick({ close, bare }: { close: () => void; bare: boolean }) {
  const { now } = useMomentum()
  const phone = useUI((u) => u.phone)
  const link = useLinks(now, close)
  if (!now) return null
  const s = now.state, w = statusWords(now)
  return (
    <div className="mqm">
      <div className="mqh" role="status">
        <Sign s={s.status} />
        <div className="n"><b>{w.title}</b><p>{w.text}{s.status === 'running' && openPieces(now.run).length > 0 && ' They are in Tasks.'}</p></div>
        {(phone || bare) && <Switch now={now} />}
      </div>
      {ACT[s.status] && <div className="mqa"><ActBtn s={s.status} /></div>}
      <div className="mqb"><span>Budget</span><BudgetSeg now={now} /><p>{upTo(now)}.</p></div>
      <hr />
      {link.call && <Row icon="mic" label={link.call.label} role="menuitem" onClick={link.call.run} />}
      {link.memory && <Row icon="layers" label="Memory" role="menuitem" onClick={link.memory.run} />}
      {link.last && <Row icon="doc" label="Last run" value={link.last.when} role="menuitem" onClick={link.last.run} />}
      {(link.call || link.memory || link.last) && <hr />}
      <Row icon="gear" label="Momentum settings" role="menuitem" onClick={() => { close(); openSettings('all', 'Momentum') }} />
    </div>
  )
}

function Piece({ p, align, close }: { p: MomentumPiece; align: Align | null; close: () => void }) {
  const snap = useSnap()
  const t = snap ? taskFor(snap, p.task) : undefined
  const rank = p.kind === 'focus' ? (align?.focuses.findIndex((f) => f.id === p.focus) ?? -1) + 1 : 0
  const why = p.kind === 'housekeeper' ? 'Housekeeper' : rank ? `Focus ${rank}` : 'Focus'
  const pct = t?.report?.progress
  const line = pieceLine(p, pct) ?? (t ? [taskLine(t), p.status === 'working' && pct ? `${pct}%` : ''].filter(Boolean).join(' · ') : '')
  return (
    <button type="button" className="row row2 tk" disabled={!t} onClick={() => { close(); openOf(t!) }}>
      {t && p.status === 'paused' && !pct ? <I n="pause" /> : t ? <StatusIcon t={t} time={p.status === 'working' && etaOf(t) ? 'under' : 'none'} /> : <I n="clock" c="c-mute" />}
      <span className="n">
        <span className="l1">{p.title}</span>
        {line && <span className="l2">{line}</span>}
        <span className="l2">{why}{t && <> · <TaskAgentSummary t={t} /></>}</span>
      </span>
    </button>
  )
}

const AWAY = { '15 min': 15, '30 min': 30, '1 hour': 60 } as const
type Away = keyof typeof AWAY
const closeSettings = () => setUI({ settings: null })

/** Settings › Momentum */
function Page() {
  const { now, align } = useMomentum()
  const snap = useSnap()
  const link = useLinks(now, closeSettings)
  useEffect(() => void refreshAlign(), [])
  if (!now) return <p className="hint">Asking Shepherdr…</p>
  const { state: s, run } = now
  const w = statusWords(now)
  const live = s.status === 'running' || s.status === 'paused' || s.status === 'limit'
  const lead = live && run?.lead && !run.pieces.length && snap ? taskFor(snap, run.lead.task) : undefined
  const open = align?.focuses.length ?? 0
  const row = (icon: 'mic' | 'layers' | 'doc', label: string, sub: string | undefined, go: () => void) => <Row icon={icon} label={label} sub={sub} end={<I n="right" c="s16" />} onClick={go} />
  return (
    <div className="mpage">
      <SRow label={<>Work while I’m away<small>{live ? w.title : `${w.title}. ${w.text}`}</small></>}><Switch now={now} /></SRow>
      {live && <SRow wrap label={<small>{w.text}</small>}><ActBtn s={s.status} small /></SRow>}
      {live && (!!run?.pieces.length || lead) && (
        <div className="mrows">
          {run!.pieces.map((p) => <Piece key={p.task} p={p} align={align} close={closeSettings} />)}
          {lead && (
            <button type="button" className="row row2 tk" onClick={() => { closeSettings(); openTask(lead.id) }}>
              <StatusIcon t={lead} time="none" />
              <span className="n"><span className="l1">Choosing what to work on</span>{taskLine(lead) && <span className="l2">{taskLine(lead)}</span>}</span>
            </button>
          )}
        </div>
      )}
      <SRow wrap label={<>Starts after<small>Without you in Shepherdr, on any device</small></>}><Seg label="Starts after" values={Object.keys(AWAY) as Away[]} value={(Object.keys(AWAY) as Away[]).find((k) => AWAY[k] === (s.awayMinutes ?? 30)) ?? '30 min'} onChange={(v) => void tap('away', { minutes: AWAY[v] })} /></SRow>
      <h3>Budget</h3>
      <SRow wrap label={<>How much a run may do<small>{upTo(now)}{live && run ? `. This run so far: ${run.pieces.length} ${run.pieces.length === 1 ? 'piece' : 'pieces'}, ${Math.round(run.agentHours * 10) / 10} hours` : ''}</small></>}><BudgetSeg now={now} /></SRow>
      <p className="hint">Momentum’s own count. It can’t see your plan.{BUDGETS.filter(([k]) => now.held[k]).map(([k, name]) => ` ${name} is ${now.held[k]}.`)}</p>
      <h3>What it works on</h3>
      <SRow label={<>Alignment<small>Your focuses, from your calls. They go first</small></>}><span className="val">High effort,<br />Medium for long pieces</span></SRow>
      <SRow label={<>Housekeeper<small>Fills the rest of a run: reviews code, cleans up, looks for bugs and security gaps</small></>}><span className="val">Medium effort,<br />Low for small fixes</span></SRow>
      {(link.call || link.memory || link.last) && (
        <>
          <h3>Memory and runs</h3>
          <div className="mrows">
            {link.call && row('mic', link.call.label, align?.lastCall ? `Last call: ${dayWords(align.lastCall)}` : undefined, link.call.run)}
            {link.memory && row('layers', 'Memory', open ? `${open} ${open === 1 ? 'focus' : 'focuses'}` : 'No focuses yet', link.memory.run)}
            {link.last && row('doc', 'Last run', link.last.when, link.last.run)}
          </div>
        </>
      )}
    </div>
  )
}
const PageValue = () => { const { now } = useMomentum(); return now ? <>{navWords(now.state)}</> : null }

/** You are back while it runs: keep going, or pause all. In every space's chat, never in a task's. */
function Banner({ thread }: { thread: Thread }) {
  const { now, busy } = useMomentum()
  const phone = useUI((u) => u.phone)
  if (!now || thread.task || !showBanner(now.state)) return null
  const paused = now.state.status === 'paused'
  return (
    <div className="banner mret" role="status">
      <I n={paused ? 'pause' : 'momentum'} c={paused ? undefined : 'c-working'} />
      <span className="n">{bannerWords(now.state, now.run)}</span>
      {paused && <IB icon="x" label="Close" onClick={() => void tap('keep')} />}
      <span className="acts">
        {paused ? (
          <Btn small={!phone} kind="pri" disabled={!!busy} onClick={resume}><I n="play" c="s16" />{busy === 'resume' ? 'Resuming…' : 'Resume'}</Btn>
        ) : (
          <>
            <Btn small={!phone} kind="str" disabled={!!busy} onClick={pauseAll}>{busy === 'pause' ? 'Pausing…' : 'Pause all'}</Btn>
            <Btn small={!phone} kind="pri" disabled={!!busy} onClick={() => void tap('keep', {}, 'Momentum keeps going')}>Keep going</Btn>
          </>
        )}
      </span>
    </div>
  )
}

export default definePlugin({
  name: 'momentum',
  setup(reg) {
    // before Next: first in the chat's top bar, on a phone too, and in a phone's other pages; never in an open task's on a phone
    reg.header.push({ order: 3, phone: true, View: Pill })
    reg.phoneBar.push({ order: 10, View: Pill })
    reg.settings.push({ name: 'Momentum', icon: 'momentum', order: 10, after: 'Tasks', scope: 'all', View: Page, Value: PageValue })
    reg.aboveBox.push({ order: 20, View: Banner })
    reg.commands.push({ id: 'momentum.open', title: 'Momentum', area: 'Go to', icon: 'momentum', words: 'away night run budget pause resume switch', run: openMomentum })
  },
})

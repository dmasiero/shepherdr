// fork: (Momentum switch and runs) Momentum's switch in the top bar (what it does and one button to its left, so the switch
// never moves; a phone shows its sign and the switch), the short menu its name opens, its page in Settings, and the banner
// that asks, when you are back while it runs, whether it goes on. The rules are shepherdr-task's (momentum.py); the call
// and the memory are their own plugins', run by command, and a row whose command isn't there hides.
import './momentum.css'
import { useEffect } from 'react'
import { definePlugin, dismissNotice, getState, go, notice, openArtifact, openSettings, openTask, registry, setUI, useSnap, useUI, type Command, type Thread } from '@client/kernel.ts'
import { available } from '@client/commands.ts'
import { openMenu } from '@client/overlay.tsx'
import { SRow } from '@client/settings.tsx'
import { Btn, I, IB, Row, Seg, Tgl } from '@client/ui.tsx'
import { open as openOf, TaskAgentSummary } from '@plugins/tasks/client.tsx'
import { taskFor } from '@plugins/momentum-memory/words.ts'
import { StatusIcon } from '@plugins/tasks/icon.tsx'
import type { Snapshot } from '@shared/types.ts'
import { etaOf, isMomentum, momentumSpace, taskLine } from '@shared/view.ts'
import { bannerWords, barWords, canRun, counted, dayWords, finishing, navWords, offWords, openPieces, pieceLine, showBanner, statusWords, when, type Budget, type MomentumPiece, type MomentumShown, type MomentumState, type MomentumStatus } from '@shared/momentum-switch.ts'
import { current, refreshAlign, setDecide, tap, useMomentum, type Align } from './store.ts'
import { answeredCards, AtEnd, carriedNow, openOngoing } from './decide.tsx' // fork: (Decide in Momentum's chat)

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

// nothing left to carry on (it was switched off since): Run now and the next absence may start one again
const startAgain = () => void tap('start-again', {}, (v) => (v.state.status === 'running' ? 'Carrying on' : 'Momentum can run again'))
const runNow = () => tap('run-now', {}, (v) => (v.state.status === 'running' ? 'Momentum is running' : `Momentum: ${navWords(v.state)}`))
const stopRun = () => void tap('stop', {}, 'Stopped. Branches and progress are kept.')
/** the one thing to do about it now */
interface Act { icon: 'pause' | 'play'; label: string; busy: string; name: string; run: () => void }
const RUN: Act = { icon: 'play', label: 'Run now', busy: 'run-now', name: 'Starting…', run: () => void runNow() }
const ACT: Record<MomentumStatus, Act> = {
  off: RUN, waiting: RUN,
  running: { icon: 'pause', label: 'Pause all', busy: 'pause', name: 'Pausing…', run: pauseAll },
  paused: { icon: 'play', label: 'Resume', busy: 'resume', name: 'Resuming…', run: resume },
  limit: { icon: 'play', label: 'Start again', busy: 'start-again', name: 'Starting…', run: startAgain },
}

const liveNow = (s: MomentumState) => s.status === 'running' || s.status === 'paused' || s.status === 'limit'

/** with the switch off, a run still on (started by hand, or finishing) has no switch to end it with: a Stop beside its button */
function ActBtn({ s, small }: { s: MomentumState; small?: boolean }) {
  const { busy } = useMomentum()
  const a = s.limit ? ACT.limit : ACT[s.status]
  return (
    <>
      {!s.on && liveNow(s) && <Btn small={small} kind="str" disabled={!!busy} onClick={stopRun}>{busy === 'stop' ? 'Stopping…' : 'Stop run'}</Btn>}
      <Btn small={small} kind={a === RUN || a === ACT.running ? 'str' : 'pri'} disabled={!!busy} onClick={a.run}><I n={a.icon} c="s16" />{busy === a.busy ? a.name : a.label}</Btn>
    </>
  )
}
/** what it is doing, in words; the tap on Run now shows at once */
const wordsNow = (now: MomentumShown, busy: string | null) => (busy === 'run-now' ? { title: 'Starting a run', text: 'It first chooses what to work on.' } : statusWords(now))

/** the switch itself, the same as every other switch in the app */
function Switch({ now }: { now: MomentumShown }) {
  const { busy } = useMomentum()
  // finish: this page has Stop run for the other one (service/momentum/state.ts argsOf)
  const flip = (on: boolean) => void (on ? tap('on', {}, finishing(now) ? 'Momentum is on. Its run goes on.' : 'Momentum is on') : tap('off', { finish: true }, offWords))
  return <span className="mtg"><Tgl on={busy === 'on' ? true : busy === 'off' || busy === 'stop' ? false : now.state.on} disabled={!!busy} onChange={flip} label="Momentum" /></span>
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
  const n = counted(now)
  const word = busy === 'run-now' ? 'Starting…' : barWords(now)
  const a = liveNow(s) ? ACT[s.status] : null // Run now is in the menu: the bar stays quiet
  const menu = { type: 'button' as const, 'aria-haspopup': 'dialog' as const, onClick: (e: { currentTarget: Element }) => openQuick(e.currentTarget) }
  return (
    <div className="mom" data-momentum={s.status}>
      <button {...menu} className="apm" aria-label={`Momentum, ${word}. Quick settings`}><Sign s={s.status} />{s.status === 'running' && n > 0 && <b>{n}</b>}</button>
      {(s.on || liveNow(s) || busy === 'run-now') && <button {...menu} className="apw">{s.status === 'limit' && <Sign s="limit" />}{word}</button>}
      {a && <button type="button" className="apq" aria-label={a.label} disabled={!!busy} onClick={a.run}><I n={a.icon} c="s16" /></button>}
      <Switch now={now} />
      <button {...menu} className="apn">Momentum<I n="down" c="s16 c-mute" /></button>
    </div>
  )
}

const BUDGETS: [Budget, string][] = [['light', 'Light'], ['normal', 'Normal'], ['heavy', 'Heavy']]
function BudgetSeg({ now }: { now: MomentumShown }) {
  const { busy } = useMomentum()
  return (
    <div className="seg mbud" role="group" aria-label="Budget">
      {BUDGETS.map(([k, name]) => <button type="button" key={k} aria-pressed={now.state.budget === k} disabled={!!busy} onClick={() => k !== now.state.budget && void tap('budget', { budget: k })}>{name}</button>)}
    </div>
  )
}
const upTo = (now: MomentumShown) => { const b = now.budgets[now.state.budget]; return `Up to ${b.pieces} pieces and ${b.hours} agent-hours a run` }

/** the memory and the last run's report (the memory page's, else the page the run published), where they are there */
function linksOf(now: MomentumShown | null, snap: Snapshot | null) {
  const memory = command('momentum.memory.open'), report = command('momentum.run.open')
  const run = now && (now.state.status === 'limit' ? now.run ?? now.last : now.last)
  const page = run?.page && snap?.artifacts?.some((a) => a.id === run.page) ? run.page : null
  return {
    memory: memory && (() => memory()),
    last: run && (report || page) ? { when: when(run.ended ?? run.started), run: () => (report ? report(run.id) : openArtifact(page!)) } : null,
  }
}
/** the same with the call, each closing what it was tapped in */
function useLinks(now: MomentumShown | null, close: () => void) {
  const snap = useSnap()
  const go = (f: () => void) => () => { close(); f() }
  const call = registry.commands.find((c) => c.id === 'momentum.call.start'), start = command('momentum.call.start')
  const { memory, last } = linksOf(now, snap)
  return {
    call: start && { label: call!.title.startsWith('Continue') ? 'Continue your call' : 'Start an Alignment Call', run: go(() => start()) },
    memory: memory && { run: go(memory) },
    last: last && { when: last.when, run: go(last.run) },
  }
}

function Quick({ close, bare }: { close: () => void; bare: boolean }) {
  const { now, busy } = useMomentum()
  const phone = useUI((u) => u.phone)
  const link = useLinks(now, close)
  if (!now) return null
  const s = now.state, w = wordsNow(now, busy)
  return (
    <div className="mqm">
      <div className="mqh" role="status">
        <Sign s={s.status} />
        <div className="n"><b>{w.title}</b><p>{w.text}{s.status === 'running' && openPieces(now.run).length > 0 && ' See them in Tasks.'}</p></div>
        {(phone || bare) && <Switch now={now} />}
      </div>
      <div className="mqa"><ActBtn s={s} /></div>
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
  const { now, align, busy } = useMomentum()
  const snap = useSnap()
  const link = useLinks(now, closeSettings)
  useEffect(() => void refreshAlign(), [])
  if (!now) return <p className="hint">Asking Shepherdr…</p>
  const { state: s, run } = now
  const w = wordsNow(now, busy)
  const live = liveNow(s)
  const led = live && run?.lead && !run.pieces.length ? run.lead : undefined
  const lead = led && !led.chat && snap ? taskFor(snap, led.task) : undefined
  const space = led?.chat && snap ? momentumSpace(snap) : undefined // fork: (Momentum space) it chooses in its chat
  const open = align?.focuses.length ?? 0
  const row = (icon: 'mic' | 'layers' | 'doc', label: string, sub: string | undefined, go: () => void) => <Row icon={icon} label={label} sub={sub} end={<I n="right" c="s16" />} onClick={go} />
  return (
    <div className="mpage">
      <SRow label={<>Work while I’m away<small>{live ? w.title : `${w.title}. ${w.text}`}</small></>}><Switch now={now} /></SRow>
      {live ? <SRow wrap label={<small>{w.text}</small>}><span className="macts"><ActBtn s={s} small /></span></SRow>
        : <SRow label={<>{s.limit ? 'Start again' : 'Start one now'}<small>{s.limit ? 'After a limit, only you do this' : `One run right away${s.on ? '' : '. The switch stays off'}`}</small></>}><ActBtn s={s} small /></SRow>}
      {live && (!!run?.pieces.length || lead || space) && (
        <div className="mrows">
          {run!.pieces.map((p) => <Piece key={p.task} p={p} align={align} close={closeSettings} />)}
          {space && <Row icon="momentum" label="Choosing what to work on" sub="In Momentum’s chat" end={<I n="right" c="s16" />} onClick={() => { closeSettings(); go(space.id) }} />}
          {lead && (
            <button type="button" className="row row2 tk" onClick={() => { closeSettings(); openTask(lead.id) }}>
              <StatusIcon t={lead} time="none" />
              <span className="n"><span className="l1">Choosing what to work on</span>{taskLine(lead) && <span className="l2">{taskLine(lead)}</span>}</span>
            </button>
          )}
        </div>
      )}
      <SRow wrap label={<>Starts after<small>Without you in Shepherdr, on any device</small></>}><Seg label="Starts after" values={Object.keys(AWAY) as Away[]} value={(Object.keys(AWAY) as Away[]).find((k) => AWAY[k] === (s.awayMinutes ?? 30)) ?? '30 min'} onChange={(v) => void tap('away', { minutes: AWAY[v] })} /></SRow>
      {/* fork: (Decide in Momentum's chat) not there with a service or a shepherdr-task that doesn't know it */}
      {now.ongoing && <SRow label={<>Decide in its chat<small>An experiment. What needs you comes up in Momentum’s chat, one at a time, and Ongoing shows what it carries on with</small></>}><Tgl on={!!now.decide} disabled={!!busy} onChange={(on) => void setDecide(on)} label="Decide in Momentum’s chat" /></SRow>}
      <h3>Budget</h3>
      <SRow wrap label={<>How much a run may do<small>{upTo(now)}{live && run ? `. This run so far: ${run.pieces.length} ${run.pieces.length === 1 ? 'piece' : 'pieces'}, ${Math.round(run.agentHours * 10) / 10} hours` : ''}</small></>}><BudgetSeg now={now} /></SRow>
      <p className="hint">Momentum’s own count. It can’t see your plan.</p>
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
const PageValue = () => { const { now } = useMomentum(); return now ? <>{finishing(now) ? 'Finishing' : navWords(now.state)}</> : null }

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
    // fork: (Momentum space) its own menu: the memory, the last run and its settings (the call's plugin adds the call)
    reg.spaceMenu.push({ order: 6, rows: (place) => {
      const { snap } = getState(), { now } = current()
      if (!snap || !isMomentum(snap, place.id)) return []
      const { memory, last } = linksOf(now, snap)
      return [
        ...(carriedNow() ? [{ icon: 'momentum' as const, label: 'Ongoing', run: openOngoing }] : []), // fork: (Decide in Momentum's chat)
        ...(memory ? [{ icon: 'layers' as const, label: 'Memory', run: memory }] : []),
        ...(last ? [{ icon: 'doc' as const, label: `Last run, ${last.when}`, run: last.run }] : []),
        { icon: 'gear' as const, label: 'Momentum settings', run: () => openSettings('all', 'Momentum') },
      ]
    } })
    // fork: (Decide in Momentum's chat) the card that asks, the answers given, and Ongoing
    reg.chatCards.push({ order: 25, cards: answeredCards })
    reg.chatTail.push({ order: 5, View: AtEnd })
    reg.commands.push({ id: 'momentum.ongoing', title: 'Ongoing in Momentum', area: 'Go to', icon: 'momentum', words: 'carries goals next decide asks', when: () => !!carriedNow(), run: openOngoing })
    reg.commands.push({ id: 'momentum.open', title: 'Momentum', area: 'Go to', icon: 'momentum', words: 'away night run budget pause resume switch', run: openMomentum })
    // not heard from Momentum yet: offered, and its refusal comes in words
    reg.commands.push({ id: 'momentum.run-now', title: 'Run Momentum now', area: 'General', icon: 'play', words: 'start manual away begin', when: () => { const { now, busy } = current(); return !busy && (!now || canRun(now.state)) }, run: () => {
      const said = notice('Starting Momentum…', { busy: true })
      void runNow().finally(() => dismissNotice(said))
    } })
  },
})

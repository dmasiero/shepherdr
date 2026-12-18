// fork: (Momentum switch and runs) Momentum's button at the foot of the list, the panel it opens (the switch, what runs now,
// the budget) and the banner that asks, when you are back while it runs, whether it goes on. The rules are shepherdr-task's
// (momentum.py); the call and the memory are their own plugins', run by command, and a button whose command isn't there hides.
import './momentum.css'
import { useEffect } from 'react'
import { definePlugin, openArtifact, openTask, registry, setUI, useSnap, useUI, type Command, type Thread } from '@client/kernel.ts'
import { available } from '@client/commands.ts'
import { openMenu } from '@client/overlay.tsx'
import { Btn, Cnt, I, IB, Row, Seg, Tgl } from '@client/ui.tsx'
import { open as openOf, TaskAgentSummary } from '@plugins/tasks/client.tsx'
import { taskFor } from '@plugins/momentum-memory/words.ts'
import { StatusIcon } from '@plugins/tasks/icon.tsx'
import { etaOf, taskLine } from '@shared/view.ts'
import { bannerWords, dayWords, navWords, openPieces, pieceLine, showBanner, statusWords, type Budget, type MomentumPiece, type MomentumShown, type MomentumStatus } from '@shared/momentum-switch.ts'
import { refreshAlign, tap, useMomentum, type Align } from './store.ts'

/** another Momentum plugin's command, when it is there to run */
function command(id: string): ((arg?: string) => void) | null {
  const c = registry.commands.find((x) => x.id === id) as (Omit<Command, 'run'> & { run: (arg?: string) => void }) | undefined
  return c && available(c as Command) ? c.run : null
}

const ICON: Record<MomentumStatus, [Parameters<typeof I>[0]['n'], string]> = {
  off: ['momentum', 'c-mute'], waiting: ['clock', 'c-mute'], running: ['momentum', 'c-working'], paused: ['pause', 'c-own'], limit: ['warn', 'c-ask'],
}

const pauseAll = () => void tap('pause', {}, 'Paused. Branches and progress are kept.')
const resume = () => void tap('resume', {}, 'Carrying on where they were')

export function openPanel(anchor: Element | null = document.querySelector('[data-momentum]')) {
  setUI({ drawer: false })
  openMenu(anchor, (close) => <Panel close={close} />, { label: 'Momentum' })
}

function NavButton() {
  const { now } = useMomentum()
  const s = now?.state
  const st = s?.status ?? 'off'
  const [icon, c] = st === 'off' || st === 'waiting' ? (['momentum', undefined] as const) : ICON[st]
  return (
    <Row
      data-momentum=""
      aria-haspopup="dialog"
      lead={<I n={icon} c={c} />}
      label="Momentum"
      end={s && <><span className="v">{navWords(s)}</span>{st === 'running' && <Cnt n={openPieces(now!.run).length} />}</>}
      onClick={(e) => openPanel(e.currentTarget)}
    />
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

function Status({ now, close }: { now: MomentumShown; close: () => void }) {
  const { busy } = useMomentum()
  const snap = useSnap()
  const s = now.state
  const w = statusWords(now)
  const [icon, c] = ICON[s.status]
  // its report: the memory page's, else the page the run published
  const run = s.status === 'limit' ? now.run : now.last
  const report = command('momentum.run.open')
  const page = run?.page && snap?.artifacts?.some((a) => a.id === run.page) ? run.page : null
  const see = run && (s.status === 'waiting' || s.status === 'limit') && (report || page) ? () => { close(); if (report) report(run.id); else openArtifact(page!) } : null
  return (
    <div className="mst" role="status">
      <div className="h"><I n={icon} c={c} /><span>{w.title}</span></div>
      <p>{w.text}</p>
      {(see || s.status === 'running' || s.status === 'paused' || s.status === 'limit') && (
        <div className="acts">
          {see && <Btn small kind="str" onClick={see}>See the report</Btn>}
          {s.status === 'running' && <Btn small kind="str" disabled={!!busy} onClick={pauseAll}><I n="pause" c="s16" />{busy === 'pause' ? 'Pausing…' : 'Pause all'}</Btn>}
          {s.status === 'paused' && <Btn small kind="pri" disabled={!!busy} onClick={resume}><I n="play" c="s16" />{busy === 'resume' ? 'Resuming…' : 'Resume'}</Btn>}
          {s.status === 'limit' && <Btn small kind="pri" disabled={!!busy} onClick={() => void tap('start-again', {}, 'Carrying on')}>{busy === 'start-again' ? 'Starting…' : 'Start again'}</Btn>}
        </div>
      )}
    </div>
  )
}

const BUDGETS: [Budget, string][] = [['light', 'Light'], ['normal', 'Normal'], ['heavy', 'Heavy']]
const AWAY = { '15 min': 15, '30 min': 30, '1 hour': 60 } as const
type Away = keyof typeof AWAY

function Panel({ close }: { close: () => void }) {
  const { now, align, busy } = useMomentum()
  const snap = useSnap()
  useEffect(() => void refreshAlign(), [])
  if (!now) return <div className="mpanel"><div className="hdr"><h2>Momentum</h2><IB icon="x" label="Close" onClick={close} /></div><div className="msec"><p className="hint">Asking Shepherdr…</p></div></div>
  const { state: s, run } = now
  const live = s.status === 'running' || s.status === 'paused' || s.status === 'limit'
  const lead = live && run?.lead && !run.pieces.length && snap ? taskFor(snap, run.lead.task) : undefined
  const call = command('momentum.call.start')
  const memory = command('momentum.memory.open')
  const b = now.budgets[s.budget]
  const flip = (on: boolean) => {
    const n = s.status === 'running' ? openPieces(run).length : 0
    void tap(on ? 'on' : 'off', {}, on ? 'Momentum is on' : n ? `Momentum is off. ${n} ${n === 1 ? 'task' : 'tasks'} paused, nothing lost.` : 'Momentum is off')
  }
  return (
    <div className="mpanel">
      <div className="hdr">
        <h2>Momentum</h2>
        <Tgl on={busy === 'on' ? true : busy === 'off' ? false : s.on} disabled={!!busy} onChange={flip} label="Momentum" />
        <IB icon="x" label="Close" onClick={close} />
      </div>
      <Status now={now} close={close} />
      {live && (!!run?.pieces.length || lead) && (
        <div className="msec">
          <h3>Tasks</h3>
          <div className="mrows">
            {run!.pieces.map((p) => <Piece key={p.task} p={p} align={align} close={close} />)}
            {lead && (
              <button type="button" className="row row2 tk" onClick={() => { close(); openTask(lead.id) }}>
                <StatusIcon t={lead} time="none" />
                <span className="n"><span className="l1">Choosing what to work on</span>{taskLine(lead) && <span className="l2">{taskLine(lead)}</span>}</span>
              </button>
            )}
          </div>
        </div>
      )}
      <div className="msec">
        <h3>Alignment{align?.lastCall ? <span className="hint">Last call: {dayWords(align.lastCall)}</span> : null}</h3>
        {align?.focuses.slice(0, 3).map((f, i) => <div className="mfo" key={f.id}><span className="mrk">{i + 1}</span><span className="n">{f.title}{f.space && <> <span className="sp2">{f.space}</span></>}</span></div>)}
        {!align?.focuses.length && <p className="hint">Your focuses come first in every run. {call ? 'A call sets them.' : 'None is set yet.'}</p>}
        <div className="mline"><span>Effort</span><span className="val">High, Medium for long pieces</span></div>
        {(call || memory) && (
          <div className="acts">
            {call && <Btn kind="pri" onClick={() => { close(); call() }}><I n="mic" c="s16" />Start an Alignment Call</Btn>}
            {memory && <Btn onClick={() => { close(); memory() }}>Memory</Btn>}
          </div>
        )}
      </div>
      <div className="msec">
        <h3>Housekeeper</h3>
        <p className="hint">Fills the rest of a run: reviews code, cleans up, and looks for bugs and security gaps.</p>
        <div className="mline"><span>Effort</span><span className="val">Medium, Low for small fixes</span></div>
      </div>
      <div className="msec">
        <h3>Budget</h3>
        <div className="seg mbud" role="group" aria-label="Budget">
          {BUDGETS.map(([k, name]) => <button type="button" key={k} aria-pressed={s.budget === k} disabled={!!now.held[k] || !!busy} onClick={() => k !== s.budget && void tap('budget', { budget: k })}>{name}</button>)}
        </div>
        <p className="hint">Up to {b.pieces} pieces and {b.hours} agent-hours a run.{live && run ? ` This run so far: ${run.pieces.length} ${run.pieces.length === 1 ? 'piece' : 'pieces'}, ${Math.round(run.agentHours * 10) / 10} hours.` : ''}</p>
        {BUDGETS.filter(([k]) => now.held[k]).map(([k, name]) => <p className="hint" key={k}>{name} is {now.held[k]}.</p>)}
        <p className="hint">This is Momentum's own count. It can't see your plan.</p>
      </div>
      <div className="msec">
        <div className="mline"><span>Starts after</span><Seg label="Starts after" values={Object.keys(AWAY) as Away[]} value={(Object.keys(AWAY) as Away[]).find((k) => AWAY[k] === (s.awayMinutes ?? 30)) ?? '30 min'} onChange={(v) => void tap('away', { minutes: AWAY[v] })} /></div>
      </div>
    </div>
  )
}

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
    reg.listFoot.push({ order: 10, View: NavButton })
    reg.aboveBox.push({ order: 20, View: Banner })
    reg.commands.push({ id: 'momentum.open', title: 'Momentum', area: 'Go to', icon: 'momentum', words: 'away night run budget pause resume switch', run: () => openPanel() })
  },
})

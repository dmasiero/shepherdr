// fork: (Momentum switch and runs) Momentum's switch and runs as files and the API carry them (momentum.py writes them).
import type { Carried } from './momentum-ongoing.ts'
export type Budget = 'light' | 'normal' | 'heavy'
export type MomentumStatus = 'off' | 'waiting' | 'running' | 'paused' | 'limit'

export interface MomentumPiece {
  /** "<machine>/<ref>" */
  task: string
  title: string
  space: string
  kind: 'focus' | 'housekeeper'
  focus: string | null
  agent: string | null
  model: string | null
  effort: string | null
  status: 'starting' | 'queued' | 'working' | 'needs' | 'paused' | 'limit' | 'stopped' | 'ready' | 'done'
  hours: number
  folder?: string
  /** what a pause (or the switch going off) did to it: "queued" never began, and is back in To do */
  held?: 'stopped' | 'queued'
}

export interface MomentumRun {
  id: string
  started: number
  ended: number | null
  why: 'away' | 'manual'
  budget: Budget
  pieces: MomentumPiece[]
  agentHours: number
  stoppedBy: null | 'budget' | 'limit' | 'paused' | 'back'
  page: string | null
  /** chat: led from Momentum's space; else the task that led it, before 2026-12-18 */
  lead?: { task: string; status: string; chat?: string | boolean }
  error?: string
  /** fork: (Off lets running work finish) since when it only finishes: the switch went off while it was on */
  finishing?: number
}

export interface MomentumState {
  on: boolean
  budget: Budget
  status: MomentumStatus
  run: string | null
  since: number
  awayMinutes?: number
  lastRun?: string
  /** when this absence's run started, or was carried on: coming back to it shows the banner */
  awayAt?: number
  /** when the person said Keep going, or closed the banner */
  kept?: number
  /** what stopped it at a limit, kept until Start again, switched off too; plan: false when the provider refused it for another reason */
  limit?: { title: string; at: number; why: string; plan: boolean; agent?: string | null }
}

export interface MomentumShown extends Carried /* fork: (Decide in Momentum's chat) */ {
  state: MomentumState
  run: MomentumRun | null
  last: MomentumRun | null
  budgets: Record<Budget, { pieces: number; hours: number }>
  /** tasks a tap couldn't reach, each with why */
  failed?: { title: string; why: string }[]
}

const gone = (p: MomentumPiece) => p.status === 'ready' || p.status === 'done'
/** the pieces still going: not handed in yet */
export const openPieces = (run: MomentumRun | null) => (run?.pieces ?? []).filter((p) => !gone(p))

/** Back while it runs (or is paused): the banner, until Keep going or ×, then not until the next absence. */
export const showBanner = (s: MomentumState) => !!s.awayAt && (s.status === 'running' || s.status === 'paused') && (s.kept ?? 0) < s.awayAt

/** Run now is offered: nothing runs or is paused, and no limit waits for Start again (momentum.py cant_run refuses too) */
export const canRun = (s: MomentumState) => (s.status === 'off' || s.status === 'waiting') && !s.limit

/* ---------- fork: (Off lets running work finish) ---------- */
type Now = Pick<MomentumShown, 'state' | 'run'>
/** switched off while its run was on: the tasks at work finish, nothing new starts, then it rests at Off */
export const finishing = ({ state: s, run }: Now) => !s.on && s.status === 'running' && !!run?.finishing
/** how many the bar and its sign count: the ones still to finish once switched off, else every one not handed in */
export const counted = (now: Now) => (finishing(now) ? now.run!.pieces.filter((p) => p.status === 'working' || p.status === 'starting').length : openPieces(now.run).length)
/** the words in the top bar, to the left of the switch */
export function barWords(now: Now): string {
  const n = counted(now)
  if (finishing(now)) return n ? `${n} finishing, then Off` : 'Finishing, then Off'
  return `${navWords(now.state)}${now.state.status === 'running' && n ? ` ${n}` : ''}`
}
/** said after the switch went off */
export function offWords(now: Now): string {
  const n = counted(now)
  if (finishing(now)) return n ? `Momentum is off. ${tasks(n)} ${n === 1 ? 'finishes' : 'finish'}, nothing new starts.` : 'Momentum is off. Its run wraps up, nothing new starts.'
  if (now.state.status === 'paused') return 'Momentum is off. Its run stays paused.'
  if (now.state.status === 'limit') return 'Momentum is off. Its run stays stopped.'
  return 'Momentum is off'
}

const tasks = (n: number) => `${n} ${n === 1 ? 'task' : 'tasks'}`
export function bannerWords(s: MomentumState, run: MomentumRun | null): string {
  const n = openPieces(run).length
  if (s.status === 'paused') return n ? `Momentum is paused. ${tasks(n)} kept where ${n === 1 ? 'it was' : 'they were'}.` : 'Momentum is paused.'
  return n ? `Momentum is running ${tasks(n)}` : 'Momentum is choosing what to work on'
}

/** the top bar's word beside the switch */
export function navWords(s: MomentumState): string {
  return { off: 'Off', waiting: 'Waiting', running: 'Running', paused: 'Paused', limit: s.limit && !s.limit.plan ? 'Stopped' : 'Plan limit' }[s.status]
}

/** "today at 13:10", "yesterday at 9:05", "Tue 15 Dec at 17:45" */
export function at(ms: number, now = Date.now()): string {
  const d = new Date(ms), day = (x: number) => new Date(x).setHours(0, 0, 0, 0)
  const days = Math.round((day(now) - day(ms)) / 86_400_000)
  const time = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`
  return `${days === 0 ? 'today' : days === 1 ? 'yesterday' : dayWords(ms)} at ${time}`
}
export const dayWords = (ms: number) => { const d = new Date(ms); return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()]} ${d.getDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()]}` }

const pieces = (n: number) => `${n} ${n === 1 ? 'piece' : 'pieces'}`
const awayWords = (m = 30) => (m === 60 ? 'an hour' : `${m} minutes`)

/** the menu's top and the settings page's: what it is doing, in a title and a line or two */
export function statusWords({ state: s, run, last }: Pick<MomentumShown, 'state' | 'run' | 'last'>, now = Date.now()): { title: string; text: string } {
  const early = last?.error ? ` The last run stopped early: ${last.error.replace(/\.$/, '')}.` : ''
  if (s.status === 'off') return { title: 'Off', text: `Nothing starts by itself.${s.limit ? ` The last run ${s.limit.plan ? 'stopped at a plan limit' : 'was refused by its provider'}: tap Start again before the next one.` : early}` }
  if (s.status === 'waiting')
    return {
      title: 'Waiting for you to be away',
      text: `Starts after ${awayWords(s.awayMinutes)} without you.${early ? early : last?.ended ? ` The last run ended ${at(last.ended, now)}, with ${pieces(last.pieces.length)}.` : ''}`,
    }
  if (finishing({ state: s, run })) {
    const n = counted({ state: s, run })
    if (n) return { title: `Off, ${tasks(n)} finishing`, text: `${n === 1 ? 'It finishes what it is' : 'They finish what they are'} on, then you get the report. Nothing new starts.` }
    return run!.pieces.length ? { title: 'Off, its report comes next', text: 'No task is at work any more. Nothing new starts.' } : { title: 'Off, wrapping up', text: 'No task had started yet, and nothing new starts.' }
  }
  if (s.status === 'running') return { title: openPieces(run).length ? `Running ${tasks(openPieces(run).length)}` : 'Choosing what to work on', text: `Started ${at(run?.started ?? s.since, now)}${run?.why === 'away' ? `, once you had been away ${awayWords(s.awayMinutes)}` : ''}.${run?.stoppedBy === 'budget' ? ' Its budget is used: nothing new starts, and the tasks at work wrap up.' : ''}${s.on ? '' : ' The switch is off, so nothing starts by itself after it.'}` }
  if (s.status === 'paused') {
    const n = openPieces(run).length
    return { title: 'Paused', text: `${n ? `${tasks(n)} stopped where ${n === 1 ? 'it was. It carries' : 'they were. They carry'}` : 'It carries'} on ${s.on ? "the next time you're away, or now" : 'when you tap Resume'}.${run?.finishing ? ' Nothing new starts.' : ''}` }
  }
  const l = s.limit, codex = l?.agent === 'codex'
  if (l && !l.plan) return { title: 'Stopped by its provider', text: `“${l.title}” was refused ${at(l.at, now)}${l.why ? `: ${l.why.replace(/\.$/, '')}` : ''}. Nothing new starts until you tap Start again.` }
  return { title: 'Stopped at a plan limit', text: `A task hit its ${codex ? 'Codex' : 'Claude'} limit${l ? ` ${at(l.at, now)}` : ''}, so nothing new starts until you tap Start again. To see what's left, type ${codex ? '/status in Codex' : '/usage in Claude Code'}.` }
}

/** "Today 17:45", "Yesterday 9:05", "Tue 15 Dec 17:45": the last run's, at a row's end */
export const when = (ms: number, now = Date.now()) => { const w = at(ms, now).replace(' at ', ' '); return w[0]!.toUpperCase() + w.slice(1) }

/** a piece's line on the settings page, where its own state says more than its task's */
export function pieceLine(p: MomentumPiece, pct?: number | null): string | null {
  if (p.status === 'starting') return 'Starting'
  if (p.status === 'queued') return 'Waits for a free place'
  if (p.status === 'paused' && p.held === 'queued') return 'Not started'
  if (p.status === 'paused') return pct ? `Paused at ${pct}%, work kept` : 'Paused, work kept'
  if (p.status === 'limit') return 'Stopped at its limit, work kept'
  return null
}

// fork: (Momentum switch and runs) Momentum's switch and runs as files and the API carry them (momentum.py writes them).
import type { Snapshot, Task } from './types.ts'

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
  lead?: { task: string; status: string }
  error?: string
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
  /** what stopped it at a limit; plan: false when the provider refused it for another reason */
  limit?: { title: string; at: number; why: string; plan: boolean; agent?: string | null }
}

export interface MomentumShown {
  state: MomentumState
  run: MomentumRun | null
  last: MomentumRun | null
  budgets: Record<Budget, { pieces: number; hours: number }>
  held: Partial<Record<Budget, string>>
  /** tasks a tap couldn't reach, each with why */
  failed?: { title: string; why: string }[]
}

const gone = (p: MomentumPiece) => p.status === 'ready' || p.status === 'done'
/** the pieces still going: not handed in yet */
export const openPieces = (run: MomentumRun | null) => (run?.pieces ?? []).filter((p) => !gone(p))

/** Back while it runs (or is paused): the banner, until Keep going or ×, then not until the next absence. */
export const showBanner = (s: MomentumState) => !!s.awayAt && (s.status === 'running' || s.status === 'paused') && (s.kept ?? 0) < s.awayAt

const tasks = (n: number) => `${n} ${n === 1 ? 'task' : 'tasks'}`
export function bannerWords(s: MomentumState, run: MomentumRun | null): string {
  const n = openPieces(run).length
  if (s.status === 'paused') return n ? `Momentum is paused. ${tasks(n)} kept where ${n === 1 ? 'it was' : 'they were'}.` : 'Momentum is paused.'
  return n ? `Momentum is running ${tasks(n)}` : 'Momentum is choosing what to work on'
}

/** the nav button's right end */
export function navWords(s: MomentumState): string {
  return { off: 'Off', waiting: 'On', running: 'Running', paused: 'Paused', limit: s.limit && !s.limit.plan ? 'Stopped' : 'Plan limit' }[s.status]
}

/** a piece's task as the page has it: "<machine>/<ref>", or a bare ref for the serving machine's own */
export function taskFor(snap: Pick<Snapshot, 'host' | 'tasks'>, task: string): Task | undefined {
  const cut = task.lastIndexOf('/')
  const machine = cut < 0 ? snap.host : task.slice(0, cut)
  const ref = task.slice(cut + 1)
  return snap.tasks.find((t) => t.id === (machine === snap.host ? ref : `${machine}:${ref}`))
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

/** the panel's box: what it is doing, in a title and a line or two */
export function statusWords({ state: s, run, last }: Pick<MomentumShown, 'state' | 'run' | 'last'>, now = Date.now()): { title: string; text: string } {
  if (s.status === 'off') return { title: 'Off', text: 'Nothing starts by itself.' }
  if (s.status === 'waiting')
    return {
      title: 'Waiting for you to be away',
      text: `Starts after ${awayWords(s.awayMinutes)} without you.${last?.error ? ` The last run stopped early: ${last.error.replace(/\.$/, '')}.` : last?.ended ? ` The last run ended ${at(last.ended, now)}, with ${pieces(last.pieces.length)}.` : ''}`,
    }
  if (s.status === 'running') return { title: 'Running now', text: `Started ${at(run?.started ?? s.since, now)}${run?.why === 'away' ? `, once you had been away ${awayWords(s.awayMinutes)}` : ''}.` }
  if (s.status === 'paused') {
    const n = openPieces(run).length
    return { title: 'Paused', text: `${n ? `${tasks(n)} stopped where ${n === 1 ? 'it was. It carries' : 'they were. They carry'}` : 'It carries'} on the next time you're away, or now.` }
  }
  const l = s.limit, codex = l?.agent === 'codex'
  if (l && !l.plan) return { title: 'Stopped by its provider', text: `“${l.title}” was refused ${at(l.at, now)}${l.why ? `: ${l.why.replace(/\.$/, '')}` : ''}. Nothing new starts until you tap Start again.` }
  return { title: 'Stopped at a plan limit', text: `A task hit its ${codex ? 'Codex' : 'Claude'} limit${l ? ` ${at(l.at, now)}` : ''}, so nothing new starts until you tap Start again. To see what's left, type ${codex ? '/status in Codex' : '/usage in Claude Code'}.` }
}

/** a piece's line in the panel, where its own state says more than its task's */
export function pieceLine(p: MomentumPiece, pct?: number | null): string | null {
  if (p.status === 'starting') return 'Starting'
  if (p.status === 'queued') return 'Waits for a free place'
  if (p.status === 'paused') return pct ? `Paused at ${pct}%, work kept` : 'Paused, work kept'
  if (p.status === 'limit') return 'Stopped at its limit, work kept'
  return null
}

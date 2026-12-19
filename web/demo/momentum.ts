// fork: (Momentum switch and runs) the demo's Momentum: the service's answers (service/momentum/state.ts) for a fictional
// run, changed by the same taps. Every state can be looked at with /demo/momentum?status=running (away=0: started by
// hand, no banner; on=0: with the switch off; on=0&finishing=3: switched off during it, so many still at work).
import { argsOf, BUDGETS } from '../../service/momentum/state.ts'
import type { Message } from '../shared/types.ts'
import { runMessages } from './data.ts'
import type { MomentumPiece, MomentumRun, MomentumShown, MomentumState, MomentumStatus } from '../shared/momentum-switch.ts'

const min = 60_000
const piece = (task: string, title: string, space: string, kind: MomentumPiece['kind'], focus: string | null, effort: string, hours: number): MomentumPiece => ({ task, title, space, kind, focus, agent: 'claude', model: 'opus', effort, status: 'working', hours })
const pieces = () => [
  piece('mac-mini/SHOP-15', 'Bigger checkout button on phones', 'shop', 'focus', 'f-checkout', 'high', 0.6),
  piece('mac-mini/SHOP-19', 'Product page reviews', 'shop', 'focus', 'f-search', 'high', 0.4),
  piece('mac-mini/SHOP-16', 'Dependency check', 'shop', 'housekeeper', null, 'medium', 0.5),
]
const last = (): MomentumRun => ({ id: 'run-2', started: Date.now() - 26 * 60 * min, ended: Date.now() - 21 * 60 * min, why: 'away', budget: 'normal', pieces: pieces().map((p) => ({ ...p, status: 'ready' })), agentHours: 4.6, stoppedBy: null, page: 'a-picks' })

let state: MomentumState = { on: true, budget: 'normal', status: 'waiting', run: null, since: Date.now(), awayMinutes: 30, lastRun: 'run-2' }
let run: MomentumRun | null = null

function show(status: MomentumStatus, away = true, on = status !== 'off') {
  const now = Date.now(), live = status === 'running' || status === 'paused' || status === 'limit'
  const { awayAt: _a, kept: _k, limit: _l, ...rest } = state
  state = { ...rest, on, status, since: now, run: live ? 'run-3' : null, ...(live && away ? { awayAt: now - 55 * min } : {}), ...(status === 'limit' ? { limit: { title: 'Bigger checkout button on phones', at: now - 12 * min, why: 'Usage limit reached', plan: true, agent: 'claude' } } : {}) }
  run = live ? { id: 'run-3', started: now - 55 * min, ended: null, why: away ? 'away' : 'manual', budget: 'normal', pieces: pieces(), agentHours: 1.5, stoppedBy: null, page: null } : null
  if (run && status === 'paused') run.pieces.forEach((p) => (p.status = 'paused'))
  if (run && status === 'limit') { run.pieces[0]!.status = 'limit'; run.pieces[2]!.status = 'ready' }
}

/** fork: (Off lets running work finish) the switch goes off during a run */
function finish() {
  state = { ...state, on: false, kept: Date.now() }
  run!.finishing ??= Date.now()
}

const shown = (): MomentumShown => ({ state, run, last: last(), budgets: BUDGETS })

/** fork: (Momentum space) what the app shows of it: whether one works, its pieces, and its chat's part of the run
 *  (?status=running&stage=start: still choosing; ?status=waiting&stage=report: just over, its report in) */
export function momentumNow(stage: string | null) {
  const reported = !run && stage === 'report'
  const why = run?.why ?? 'away', at = run?.started ?? Date.now() - 200 * min
  const messages: Message[] = run || reported ? runMessages('run-3', at, why, reported ? 'report' : stage === 'start' || !run?.pieces.length ? 'start' : 'work') : []
  return { atWork: state.status === 'running', pieces: run || reported ? (run && !run.pieces.length) || stage === 'start' ? [] : pieces().map((p) => p.task.split('/').pop()!) : [], messages, reported }
}

export async function momentumDemo(req: Request, url: URL): Promise<Response> {
  const want = url.searchParams.get('status')
  if (want) show(want as MomentumStatus, url.searchParams.get('away') !== '0', want !== 'off' && url.searchParams.get('on') !== '0')
  if (want && run && url.searchParams.get('stage') === 'start') run.pieces = []
  const left = url.searchParams.get('finishing')
  if (want && run && left !== null) { finish(); run.pieces.forEach((p, i) => { if (i >= Number(left)) p.status = 'ready' }) }
  if (req.method === 'POST') {
    const body = (await req.json().catch(() => ({}))) as any
    const args = argsOf(body, state)
    if (!args) return Response.json({ error: "Momentum doesn't know that." }, { status: 400 })
    const keep = { budget: state.budget, awayMinutes: state.awayMinutes }
    const { on } = state, away = run?.why === 'away', live = !!run
    if (body.action === 'on') { if (live) { state = { ...state, on: true }; delete run!.finishing } else show('waiting') }
    if (body.action === 'run-now' && !live) { await new Promise((r) => setTimeout(r, 1500)); show('running', false, on); run = { ...run!, started: Date.now(), pieces: [], agentHours: 0 } }
    if (args[1] === 'stop' || (body.action === 'off' && !live)) show('off')
    else if (body.action === 'off') finish()
    if (body.action === 'pause') { const a = state.awayAt; const f = run?.finishing; show('paused', away, on); state.awayAt = a; if (f) run!.finishing = f }
    if (body.action === 'resume' || body.action === 'start-again') { const f = run?.finishing; show('running', false, on); if (f) run!.finishing = f }
    if (body.action === 'keep') state = { ...state, kept: Date.now() }
    state = { ...state, ...keep, ...(body.action === 'budget' ? { budget: body.budget } : {}), ...(body.action === 'away' ? { awayMinutes: body.minutes } : {}) }
  }
  return Response.json(shown())
}

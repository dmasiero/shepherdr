// fork: (Momentum switch and runs) the demo's Momentum: the service's answers (service/momentum/state.ts) for a fictional
// run, changed by the same taps. Every state can be looked at with /demo/momentum?status=running (away=0: no banner).
import { argsOf, BUDGETS, HELD } from '../../service/momentum/state.ts'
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

function show(status: MomentumStatus, away = true) {
  const now = Date.now(), live = status === 'running' || status === 'paused' || status === 'limit'
  const { awayAt: _a, kept: _k, limit: _l, ...rest } = state
  state = { ...rest, on: status !== 'off', status, since: now, run: live ? 'run-3' : null, ...(live && away ? { awayAt: now - 55 * min } : {}), ...(status === 'limit' ? { limit: { title: 'Bigger checkout button on phones', at: now - 12 * min, why: 'Usage limit reached', plan: true, agent: 'claude' } } : {}) }
  run = live ? { id: 'run-3', started: now - 55 * min, ended: null, why: 'away', budget: 'normal', pieces: pieces(), agentHours: 1.5, stoppedBy: null, page: null } : null
  if (run && status === 'paused') run.pieces.forEach((p) => (p.status = 'paused'))
  if (run && status === 'limit') { run.pieces[0]!.status = 'limit'; run.pieces[2]!.status = 'ready' }
}

const shown = (): MomentumShown => ({ state, run, last: last(), budgets: BUDGETS, held: HELD })

export async function momentumDemo(req: Request, url: URL): Promise<Response> {
  const want = url.searchParams.get('status')
  if (want) show(want as MomentumStatus, url.searchParams.get('away') !== '0')
  if (req.method === 'POST') {
    const body = (await req.json().catch(() => ({}))) as any
    if (!argsOf(body)) return Response.json({ error: "Momentum doesn't know that." }, { status: 400 })
    const keep = { budget: state.budget, awayMinutes: state.awayMinutes }
    if (body.action === 'on') show('waiting')
    if (body.action === 'off') show('off')
    if (body.action === 'pause') { const a = state.awayAt; show('paused'); state.awayAt = a }
    if (body.action === 'resume' || body.action === 'start-again') show('running', false)
    if (body.action === 'keep') state = { ...state, kept: Date.now() }
    state = { ...state, ...keep, ...(body.action === 'budget' && !(body.budget in HELD) ? { budget: body.budget } : {}), ...(body.action === 'away' ? { awayMinutes: body.minutes } : {}) }
  }
  return Response.json(shown())
}

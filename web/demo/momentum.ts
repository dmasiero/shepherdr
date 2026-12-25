// fork: (Momentum switch and runs) the demo's Momentum: the service's answers (service/momentum/state.ts) for a fictional
// run, changed by the same taps. Every state can be looked at with /demo/momentum?status=running (away=0: started by
// hand, no banner; on=0: with the switch off; on=0&finishing=3: switched off during it, so many still at work).
// fork: (Decide in Momentum's chat) &decide=1: its setting on; &ongoing=three|own|none|empty|forty|old: three asks, one
// with its own answers, no ask, nothing carried, forty items, a service from before; &fail=1: the next Keep can't merge.
import { argsOf, BUDGETS } from '../../service/momentum/state.ts'
import type { Message } from '../shared/types.ts'
import { runMessages } from './data.ts'
import type { Answered, Ask, OngoingItem } from '../shared/momentum-ongoing.ts'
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

/* ---------- fork: (Decide in Momentum's chat) ---------- */
const OPTIONS = [{ id: 'keep', label: 'Keep' }, { id: 'change', label: 'Change' }, { id: 'drop', label: 'Drop' }]
const ITEMS: [id: string, title: string, goal: string, spaceName: string, note: string, next: string, more: { task?: string; proof?: string; question?: string; why?: string; best?: string; state?: OngoingItem['state'] }][] = [
  ['search', 'Faster product search', 'Nobody waits for a search in the shop.', '#shop', 'Results show in 80 ms, down from 400.', 'The same index for the shop on vm.', { task: 'mac-mini/SHOP-12', proof: 'a-shop12', best: 'keep', question: 'Search now answers while you type, also with a typo.\nKeep it in the shop?', why: 'It is five times faster, and all tests pass.' }],
  ['about', 'Fix typo on the About page', 'The blog reads without mistakes.', '#blog', 'Fixed “Recieve” and two more on the same page.', 'The other pages, one a run.', { task: 'mac-mini/BLOG-10', best: 'change', question: 'Three typos on the About page are fixed.\nThe page still names the old opening hours.', why: 'The hours are wrong too, and only you know the new ones.' }],
  ['quotes', 'Compare supplier quotes', 'Pay less for boxes before the holidays.', '#notes', 'Brightpack is cheapest, Norbox is fastest.', 'Ask the cheapest one for a sample.', { task: 'mac-mini/NOTES-4', proof: 'a-quotes', best: 'drop', question: 'Two of the three quotes ran out yesterday.\nKeep the comparison anyway?', why: 'New quotes come on Monday, so this one is out of date.' }],
  ['checkout', 'Checkout on phones', 'Buying takes one thumb.', '#shop', 'The button is full width.', 'The same button in the cart.', { state: 'working' }],
  ['photos', 'Smaller photos', 'The shop opens fast on a slow phone.', '#shop', 'Half the photos are resized.', 'The other half.', { state: 'working' }],
  ['links', 'No broken links', 'Every link on the blog works.', '#blog', 'Checked all 214, none broken.', 'Looks again in a week.', { state: 'resting' }],
  ['fonts', 'Two fonts instead of five', 'The blog looks like one site.', '#blog', 'Merged.', '', { state: 'done' }],
]
let answered = false, stageWas: string | null = null
let ongoing: OngoingItem[] | undefined, answers: Answered[] = [], decide = false, failNext = false, case0 = 'three'
function carry(which: string) {
  const now = Date.now()
  case0 = which
  answers = []
  const ask = (id: string, i: number, x: (typeof ITEMS)[number][6]): Ask | null => (x.question ? { id: `ask-${id}`, task: x.task ?? null, question: x.question, why: x.why ?? '', options: OPTIONS, recommended: x.best ?? 'keep', at: now - (60 - i) * min } : null)
  const all = ITEMS.map(([id, title, goal, spaceName, note, next, x], i): OngoingItem => ({ id, title, goal, space: spaceName.slice(1), spaceName, folder: '', machine: null, state: x.question ? 'asks' : x.state ?? 'resting', next, updated: now - i * 9 * min,
    steps: [{ task: x.task ?? null, title, run: 'run-3', at: now - (70 + i) * min, note, proof: x.proof ?? null, outcome: x.state === 'done' ? 'keep' : null, words: null }], ask: ask(id, i, x) }))
  const quiet = (x: OngoingItem): OngoingItem => (x.ask ? { ...x, state: 'resting', ask: null } : x)
  ongoing = which === 'old' ? undefined : which === 'empty' ? [] : which === 'none' ? all.map(quiet)
    : which === 'forty' ? Array.from({ length: 40 }, (_, i) => { const x = all[i % 7]!; return { ...x, id: `${x.id}-${i}`, title: `${x.title} ${i + 1}`, ask: x.ask && { ...x.ask, id: `${x.ask.id}-${i}`, at: x.ask.at + i } } })
      : which === 'own' ? [{ ...all[0]!, id: 'pay', title: 'Switch payment provider', goal: 'Lower fees on every order.', ask: { id: 'ask-pay', task: null, question: 'Both providers take your cards and pay out daily.\nWhich one should the shop move to?', why: 'It has the lowest fees at your volume.', options: [{ id: 'stripe', label: 'Stripe' }, { id: 'adyen', label: 'Adyen' }, { id: 'later', label: 'Ask me again next month' }], recommended: 'stripe', at: now - 60 * min } }, ...all.slice(3)]
        : all
}
carry('three')
async function answerDemo(b: any): Promise<string | null> {
  const x = ongoing?.find((i) => i.ask?.id === b.ask), o = x?.ask?.options.find((i) => i.id === b.option)
  if (!x || !o) return 'This was answered already.'
  await new Promise((r) => setTimeout(r, b.option === 'keep' ? 1600 : 500))
  if (b.option === 'keep' && failNext) { failNext = false; return 'Can’t merge: src/search/index.ts changed on main too. Ask for a change, or try again.' }
  if (!x.ask) return 'This was answered already.'
  ongoing = ongoing!.map((i) => (i !== x ? i : { ...i, ask: null, updated: Date.now(), state: b.option === 'change' ? 'working' : b.option === 'drop' ? 'done' : 'resting', steps: i.steps.map((s, n) => (n === i.steps.length - 1 && ['keep', 'change', 'drop'].includes(b.option) ? { ...s, outcome: b.option, words: b.words ?? null } : s)) }))
  answers = [...answers, { ask: b.ask, title: x.title, option: b.option, label: o.label, words: b.words ?? null, at: Date.now() }]
  return null
}

const shown = (): MomentumShown => ({ state, run, last: last(), budgets: BUDGETS, ...(ongoing ? { ongoing, answers, decide } : {}) })

/** fork: (Momentum space) what the app shows of it: whether one works, its pieces, and its chat's part of the run
 *  (?status=running&stage=start: still choosing; ?status=waiting&stage=report: just over, its report in) */
export function momentumNow(asked: string | null) {
  // fork: (Decide in Momentum's chat) an answer leaves the chat where it was
  const stage = (stageWas = asked ?? (answered ? stageWas : null))
  answered = false
  const reported = !run && stage === 'report'
  const why = run?.why ?? 'away', at = run?.started ?? Date.now() - 200 * min
  const messages: Message[] = run || reported ? runMessages('run-3', at, why, reported ? 'report' : stage === 'start' || !run?.pieces.length ? 'start' : 'work') : []
  return { atWork: state.status === 'running', pieces: run || reported ? (run && !run.pieces.length) || stage === 'start' ? [] : reported && case0 === 'three' ? ['SHOP-12', 'BLOG-10', 'NOTES-4'] /* fork: (Decide in Momentum's chat) the three it asks about */ : pieces().map((p) => p.task.split('/').pop()!) : [], messages, reported }
}

export async function momentumDemo(req: Request, url: URL): Promise<Response> {
  const want = url.searchParams.get('status')
  if (want) show(want as MomentumStatus, url.searchParams.get('away') !== '0', want !== 'off' && url.searchParams.get('on') !== '0')
  // fork: (Decide in Momentum's chat)
  if (url.searchParams.has('ongoing')) carry(url.searchParams.get('ongoing')!)
  if (url.searchParams.has('decide')) decide = url.searchParams.get('decide') !== '0'
  if (url.searchParams.has('fail')) failNext = true
  if (want && run && url.searchParams.get('stage') === 'start') run.pieces = []
  const left = url.searchParams.get('finishing')
  if (want && run && left !== null) { finish(); run.pieces.forEach((p, i) => { if (i >= Number(left)) p.status = 'ready' }) }
  if (req.method === 'POST') {
    const body = (await req.json().catch(() => ({}))) as any
    answered = !!body.do
    if (body.do === 'answer') { const no = await answerDemo(body); answered = true /* another answer may have come in between */; return Response.json({ ...shown(), ...(no ? { error: no } : {}) }, { status: no ? 409 : 200 }) }
    if (body.do === 'decide') { decide = !!body.on; return Response.json(shown()) }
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

import { expect, test } from 'bun:test'
import { at, bannerWords, barWords, canRun, counted, finishing, navWords, offWords, openPieces, pieceLine, showBanner, statusWords, when, type MomentumPiece, type MomentumRun, type MomentumState } from '@shared/momentum-switch.ts'
import { taskFor } from '../momentum-memory/words.ts'

const NOW = new Date(2026, 11, 16, 15, 30).getTime(), min = 60_000
const s = (status: MomentumState['status'], x: Partial<MomentumState> = {}): MomentumState => ({ on: status !== 'off', budget: 'normal', status, run: null, since: NOW, awayMinutes: 30, ...x })
const piece = (status: MomentumPiece['status']): MomentumPiece => ({ task: 'mini/A-1', title: 'x', space: 'shop', kind: 'focus', focus: 'f', agent: 'claude', model: 'opus', effort: 'high', status, hours: 0 })
const run = (...st: MomentumPiece['status'][]): MomentumRun => ({ id: 'r', started: NOW - 60 * min, ended: null, why: 'away', budget: 'normal', pieces: st.map(piece), agentHours: 0, stoppedBy: null, page: null })

test("the button's words, one per state", () => {
  expect((['off', 'waiting', 'running', 'paused', 'limit'] as const).map((x) => navWords(s(x)))).toEqual(['Off', 'Waiting', 'Running', 'Paused', 'Plan limit'])
  // a provider that refused a task for another reason is not called a plan's limit
  expect(navWords(s('limit', { limit: { title: 'x', at: NOW, why: 'Signed out', plan: false } }))).toBe('Stopped')
})

test('the count is what still goes: a piece handed in no longer counts', () => {
  expect(openPieces(run('working', 'needs', 'ready', 'done', 'paused')).length).toBe(3)
  expect(openPieces(null)).toEqual([])
})

test('the banner shows once you are back from the absence that started (or carried on) the run, until you said so', () => {
  expect(showBanner(s('running', { awayAt: NOW }))).toBe(true)
  expect(showBanner(s('paused', { awayAt: NOW }))).toBe(true)
  expect(showBanner(s('running', { awayAt: NOW, kept: NOW + 1 }))).toBe(false)
  expect(showBanner(s('running', { awayAt: NOW + 5, kept: NOW + 1 }))).toBe(true) // the next absence asks again
  expect(showBanner(s('running'))).toBe(false) // started by hand
  for (const x of ['off', 'waiting', 'limit'] as const) expect(showBanner(s(x, { awayAt: NOW }))).toBe(false)
  expect(bannerWords(s('running'), run('working', 'working', 'working'))).toBe('Momentum is running 3 tasks')
  expect(bannerWords(s('running'), run('working'))).toBe('Momentum is running 1 task')
  expect(bannerWords(s('running'), run())).toBe('Momentum is choosing what to work on')
  expect(bannerWords(s('paused'), run('paused', 'paused'))).toBe('Momentum is paused. 2 tasks kept where they were.')
})

test("the panel's box says why it stopped, and where to look: the plan is never read", () => {
  const limit = { title: 'Fix it', at: NOW - 10 * min, why: 'Usage limit reached', plan: true, agent: 'claude' }
  expect(statusWords({ state: s('limit', { limit }), run: null, last: null }, NOW).text).toContain('A task hit its Claude limit today at 15:20, so nothing new starts until you tap Start again. To see what\'s left, type /usage in Claude Code.')
  expect(statusWords({ state: s('limit', { limit: { ...limit, agent: 'codex' } }), run: null, last: null }, NOW).text).toContain('/status in Codex')
  expect(statusWords({ state: s('limit', { limit: { ...limit, plan: false, why: 'Signed out' } }), run: null, last: null }, NOW)).toEqual({ title: 'Stopped by its provider', text: '“Fix it” was refused today at 15:20: Signed out. Nothing new starts until you tap Start again.' })
  expect(statusWords({ state: s('waiting'), run: null, last: { ...run('ready'), ended: NOW - 60 * min } }, NOW).text).toBe('Starts after 30 minutes without you. The last run ended today at 14:30, with 1 piece.')
  expect(statusWords({ state: s('running'), run: run(), last: null }, NOW).text).toBe('Started today at 14:30, once you had been away 30 minutes.')
  expect(statusWords({ state: s('running'), run: { ...run(), why: 'manual' }, last: null }, NOW).text).toBe('Started today at 14:30.')
})

test('the title counts what runs, and says when nothing has started yet', () => {
  expect(statusWords({ state: s('running'), run: run('working', 'ready', 'working'), last: null }, NOW).title).toBe('Running 2 tasks')
  expect(statusWords({ state: s('running'), run: run(), last: null }, NOW).title).toBe('Choosing what to work on')
})

test('words for a time and a piece', () => {
  expect(at(NOW - 24 * 60 * min, NOW)).toBe('yesterday at 15:30')
  expect(at(NOW - 3 * 24 * 60 * min, NOW)).toBe('Sun 13 Dec at 15:30')
  expect([when(NOW, NOW), when(NOW - 24 * 60 * min, NOW)]).toEqual(['Today 15:30', 'Yesterday 15:30'])
  expect(pieceLine(piece('paused'), 65)).toBe('Paused at 65%, work kept')
  expect(pieceLine(piece('working'), 65)).toBeNull()
})

test("a piece's task is found on this machine, by the name the app shows for it too, and on another", () => {
  const snap = { host: 'k-1', machines: [{ machine: 'k-1', name: 'mini', here: true }, { machine: 'vm', name: 'vm' }], tasks: [{ id: 'A-1', on: 'k-1' }, { id: 'vm:A-1', on: 'vm' }] } as any
  expect(['mini/A-1', 'k-1/A-1', 'vm/A-1', 'x/A-1'].map((x) => taskFor(snap, x)?.id)).toEqual(['A-1', 'A-1', 'vm:A-1', undefined])
})

test('a run whose budget is used says so', () => {
  expect(statusWords({ state: s('running'), run: { ...run('working'), stoppedBy: 'budget' }, last: null }, NOW).text).toContain('Its budget is used')
  expect(statusWords({ state: s('running'), run: run('working'), last: null }, NOW).text).not.toContain('budget')
})

test("its switch is the app's own: no colour of its own", async () => {
  const css = (await Bun.file(new URL('momentum.css', import.meta.url)).text()).replace(/\/\*[\s\S]*?\*\//g, '')
  expect(css).not.toMatch(/\.tg\b[^{}]*\{/)
  expect(css).not.toMatch(/\{[^}]*#[0-9a-f]{3,8}\b/i)
})

test('Run now is offered only where nothing runs, is paused or waits for Start again', () => {
  expect((['off', 'waiting', 'running', 'paused', 'limit'] as const).filter((x) => canRun(s(x)))).toEqual(['off', 'waiting'])
  const limit = { title: 'x', at: NOW, why: 'Usage limit reached', plan: true }
  expect(canRun(s('off', { limit }))).toBe(false) // switching off is no way past it
  expect(statusWords({ state: s('off', { limit }), run: null, last: null }, NOW).text).toContain('tap Start again before the next one')
})

test('a run started by hand with the switch off says what comes after it', () => {
  const off = { on: false }
  expect(statusWords({ state: s('running', off), run: { ...run(), why: 'manual' }, last: null }, NOW).text).toBe('Started today at 14:30. The switch is off, so nothing starts by itself after it.')
  expect(statusWords({ state: s('paused', off), run: run('paused'), last: null }, NOW).text).toBe('1 task stopped where it was. It carries on when you tap Resume.')
  expect(statusWords({ state: s('off'), run: null, last: { ...run(), error: 'No room.' } }, NOW).text).toBe('Nothing starts by itself. The last run stopped early: No room.')
})

// fork: (Off lets running work finish)
test('switched off during a run: how many finish, and that nothing new starts', () => {
  const now = (on: boolean, ...st: MomentumPiece['status'][]) => ({ state: s('running', { on }), run: { ...run(...st), finishing: NOW }, last: null })
  const off = now(false, 'working', 'starting', 'ready', 'needs')
  expect([finishing(off), counted(off), barWords(off)]).toEqual([true, 2, '2 finishing, then Off'])
  expect(offWords(off)).toBe('Momentum is off. 2 tasks finish, nothing new starts.')
  expect(statusWords(off, NOW)).toEqual({ title: 'Off, 2 tasks finishing', text: 'They finish what they are on, then you get the report. Nothing new starts.' })
  expect(offWords(now(false, 'working'))).toBe('Momentum is off. 1 task finishes, nothing new starts.')
  expect(statusWords(now(false, 'ready'), NOW).title).toBe('Off, its report comes next')
  expect([barWords(now(false, 'ready')), statusWords(now(false), NOW).title]).toEqual(['Finishing, then Off', 'Off, wrapping up'])
  // a run started by hand with the switch off is a whole run, and one switched on again too
  const hand = { state: s('running', { on: false }), run: run('working'), last: null }
  expect([finishing(hand), barWords(hand), finishing(now(true, 'working'))]).toEqual([false, 'Running 1', false])
  expect(offWords({ state: s('paused', { on: false }), run: run('paused') })).toBe('Momentum is off. Its run stays paused.')
  expect(offWords({ state: s('off'), run: null })).toBe('Momentum is off')
  expect(statusWords({ state: s('paused', { on: false }), run: { ...run('paused'), finishing: NOW }, last: null }, NOW).text).toBe('1 task stopped where it was. It carries on when you tap Resume. Nothing new starts.')
  expect(pieceLine({ ...piece('paused'), held: 'queued' })).toBe('Not started')
})

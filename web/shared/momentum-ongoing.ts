// fork: (Decide in Momentum's chat) what Momentum carries on with, as shepherdr-task writes it (ongoing.json, beside
// state.json) and /api/momentum passes it on: each item with its steps and, when it needs the person, one ask. Nothing
// here decides anything: the rules are shepherdr-task's, and only the person's own tap answers.
export interface OngoingStep {
  /** "<machine>/<ref>" */
  task: string | null
  title: string
  run: string | null
  at: number
  note: string
  /** an artifact's id */
  proof: string | null
  outcome: 'keep' | 'change' | 'drop' | null
  words: string | null
}
export interface AskOption { id: string; label: string }
export interface Ask {
  id: string
  task: string | null
  question: string
  why: string
  options: AskOption[]
  recommended: string
  at: number
}
export interface OngoingItem {
  id: string
  title: string
  goal: string
  space: string
  spaceName: string
  folder: string
  machine: string | null
  state: 'working' | 'asks' | 'resting' | 'done'
  next: string
  updated: number
  steps: OngoingStep[]
  ask: Ask | null
}
/** an answer the person gave, kept by the service (answers.json): a short line in the chat, on every device */
export interface Answered { ask: string; title: string; option: string; label: string; words: string | null; at: number }
/** what /api/momentum adds while it can: not there with a service or a shepherdr-task from before */
export interface Carried { ongoing?: OngoingItem[]; answers?: Answered[]; /** the setting */ decide?: boolean }

const str = (v: unknown) => (typeof v === 'string' ? v : '')
const or = (v: unknown) => (typeof v === 'string' && v ? v : null)
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const list = (v: unknown): any[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : [])
/** an id that may go on a command line: never one that reads as a flag */
export const ID = /^[A-Za-z0-9][\w.:/@-]{0,159}$/

function askOf(a: any): Ask | null {
  if (!a || typeof a !== 'object' || !ID.test(str(a.id))) return null
  const options = list(a.options).filter((o) => ID.test(str(o.id)) && str(o.label)).map((o) => ({ id: o.id, label: o.label }))
  if (!str(a.question) || !options.length) return null
  return { id: a.id, task: or(a.task), question: a.question, why: str(a.why), options, recommended: str(a.recommended), at: num(a.at) }
}
/** the file as it was read, or null for one this app doesn't know: a half-written item is left out, never a crash */
export function readOngoing(v: any): OngoingItem[] | null {
  if (v?.version !== 1 || !Array.isArray(v.items)) return null
  const seen = new Set<string>()
  return list(v.items).filter((x) => str(x.id) && str(x.title) && !seen.has(x.id) && seen.add(x.id)).map((x) => {
    const ask = askOf(x.ask)
    return {
      id: x.id, title: x.title, goal: str(x.goal), space: str(x.space), spaceName: str(x.spaceName), folder: str(x.folder), machine: or(x.machine),
      state: ask ? 'asks' : ['working', 'resting', 'done'].includes(x.state) ? x.state : 'resting', next: str(x.next), updated: num(x.updated), ask,
      steps: list(x.steps).map((s) => ({ task: or(s.task), title: str(s.title), run: or(s.run), at: num(s.at), note: str(s.note), proof: or(s.proof), outcome: ['keep', 'change', 'drop'].includes(s.outcome) ? s.outcome : null, words: or(s.words) })),
    }
  })
}

/* ---------- one at a time ---------- */
export interface Waiting { key: string; item: OngoingItem; ask: Ask }
/** an ask put up again (its merge failed, say) may keep its id: its time tells it from the one answered */
export const askKey = (a: Pick<Ask, 'id' | 'at'>) => `${a.id}@${a.at}`
/** what waits for the person, the longest wait first. hidden: answered from here, or settled elsewhere meanwhile */
export const waitingOf = (items: OngoingItem[], hidden: (w: Waiting) => boolean = () => false): Waiting[] =>
  items.flatMap((item) => (item.ask ? [{ key: askKey(item.ask), item, ask: item.ask }] : [])).filter((w) => !hidden(w)).sort((a, b) => a.ask.at - b.ask.at)
/** the one to show: the one on screen stays while it waits, so no other card ever slides under a finger */
export const pickAsk = (all: Waiting[], shown: string | null): Waiting | undefined => all.find((w) => w.key === shown) ?? all[0]

/** Momentum's own pick, in words */
export function adviceOf(a: Ask): string {
  const o = a.options.find((x) => x.id === a.recommended)
  if (!o) return ''
  return o.id === 'keep' || o.id === 'change' || o.id === 'drop' ? `I would ${o.id} it.` : `I would pick “${o.label}”.`
}
/** what a tap does, said before it: merges is null when its task can't be seen from here */
export function doesWords(a: Ask, merges: boolean | null): string {
  if (!a.task) return ''
  const has = (id: string) => a.options.some((o) => o.id === id)
  return [has('keep') && (merges === false ? 'Keep marks it as done.' : merges ? 'Keep merges it.' : 'Keep accepts it, and merges its branch if it has one.'), has('drop') && (merges === false ? 'Drop closes it.' : 'Drop closes it without merging; its branch stays.')].filter(Boolean).join(' ')
}
const DID: Record<string, string> = { keep: 'Kept', change: 'Change asked', drop: 'Dropped' }
const DOING: Record<string, string> = { keep: 'Keeping', change: 'Passing on your change to', drop: 'Dropping' }
export const didWords = (a: Pick<Answered, 'option' | 'label'>) => DID[a.option] ?? a.label
export const doingWords = (option: string, title: string) => `${DOING[option] ?? 'Answering'} ${title}…`

/** what goes on while nothing waits */
export function meanwhile(items: OngoingItem[]): string {
  const on = items.filter((x) => x.state === 'working').sort((a, b) => b.updated - a.updated)
  if (!on.length) return items.some((x) => x.state !== 'done') ? 'Nothing is being worked on right now.' : 'Momentum carries nothing on yet.'
  return `Working on ${on[0]!.title}${on.length > 1 ? ` and ${on.length - 1} more` : ''}.`
}
const RANK = { asks: 0, working: 1, resting: 2, done: 3 }
export const inOrder = (items: OngoingItem[]) => [...items].sort((a, b) => RANK[a.state] - RANK[b.state] || (a.ask && b.ask ? a.ask.at - b.ask.at : b.updated - a.updated))
export const lastStep = (x: OngoingItem): OngoingStep | undefined => x.steps.reduce<OngoingStep | undefined>((l, s) => (!l || s.at >= l.at ? s : l), undefined)
/** the proof behind an ask: its own task's newest one, else the newest of all */
export function proofOf(x: OngoingItem): string | null {
  const by = (l: OngoingStep[]) => l.filter((s) => s.proof).sort((a, b) => b.at - a.at)[0]?.proof ?? null
  return (x.ask?.task && by(x.steps.filter((s) => s.task === x.ask!.task))) || by(x.steps)
}
/** something said about an item, as it lands in Momentum's chat */
export const about = (title: string, words: string) => `About “${title}”: ${words.trim()}`

/* ---------- the best picture of a proof ---------- */
export interface Pic { src: string; alt: string }
const attrOf = (tag: string, name: string) => { const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag); return (m?.[1] ?? m?.[2] ?? m?.[3] ?? '').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&') }
/** The pictures to show from a proof page: its first before and after, else its first picture. Only files beside the
 *  page (or inside it): never another site's. */
export function picsOf(html: string): Pic[] {
  const all = (html.replace(/<!--[\s\S]*?-->|<script[\s\S]*?<\/script>/gi, '').match(/<img\b[^>]*>/gi) ?? []).map((t) => ({ src: attrOf(t, 'src').replace(/^\.\//, ''), alt: attrOf(t, 'alt') }))
    .filter((p) => /^data:image\/(png|jpe?g|webp|gif);/i.test(p.src) || (/^[\w%][^:?#]*\.(png|jpe?g|webp|gif)$/i.test(p.src) && !/(^|\/)\.\.(\/|$)/.test(p.src)))
  const is = (re: RegExp) => all.find((p) => re.test(p.alt) || (!p.src.startsWith('data:') && re.test(p.src)))
  const before = is(/(^|[^a-z])before([^a-z]|$)/i), after = is(/(^|[^a-z])after([^a-z]|$)/i)
  return before && after && before !== after ? [before, after] : all.slice(0, 1)
}

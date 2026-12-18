// fork: (Alignment Call) the demo's: the service's own call (service/momentum/call.ts), with a stand-in whisper, Claude
// and voice, in a folder that goes with the demo. SHEPHERDR_DEMO_CALL_FAIL=1: the first recording can't be written down.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AlignmentCalls, type CallDeps } from '../../service/momentum/call.ts'
import type { Ask, Distilled } from '../../service/momentum/distil.ts'
import { NO_WHISPER, RATE, wavHead } from '../../service/momentum/whisper.ts'

const SAID = 'So the checkout has to come first. People give up on the phone when the pay button jumps around. After that I want the search to feel quick again, it got slow since the new catalog. The garden planner is fun but it can wait until spring. Oh, and the recipe photos, they look washed out, I do want those fixed.'
const ONE: Distilled = {
  recap: ["Here's what I heard. The checkout comes first: people give up on the phone when the pay button jumps.", 'Search comes next. It got slow with the new catalog, and you want it quick again.', 'The garden planner is fun, and it can wait until spring.', 'One thing came up late: the recipe photos look washed out, and you do want them fixed.'],
  say: 'Are the recipe photos their own focus, or do they wait with the garden planner?',
  suggest: ['Their own focus', 'They can wait'],
  bigPicture: [{ id: 'b-2', space: 'garden-app', text: 'Keep it small: it is a hobby until spring.' }, { id: '', space: '', text: 'The phone comes first, everywhere' }],
  over: ['b-1'],
  focuses: [{ id: 'f-checkout', space: 'shop', text: 'A checkout that works on a phone' }, { id: 'f-search', space: 'shop', text: 'Faster product search' }, { id: 'f-read', space: 'blog', text: 'Posts that are easy to read' },
    { id: '', space: 'shop', text: 'A clear page for returns and refunds' }, { id: '', space: 'notes', text: 'Notes that sync between the phone and the desktop' }, { id: '', space: 'blog', text: 'One newsletter a month, written from the newest posts' }, { id: '', space: 'shop', text: 'Order mails that say when it arrives' }],
  changes: [{ kind: 'off', text: 'Photos of the beds' }, { kind: 'later', text: 'The garden planner waits until spring' }, { kind: 'big', text: 'The phone comes first, everywhere' }],
}
function answer(a: Ask): Distilled {
  if (!a.now) return structuredClone(ONE)
  const focuses = structuredClone(a.now.focuses) as Distilled['focuses']
  if (!focuses.some((f) => /Recipe photos/.test(f.text))) focuses.push({ id: '', space: 'blog', text: 'Recipe photos with their real colours' })
  const at = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth'][focuses.findIndex((f) => /Recipe photos/.test(f.text))] ?? 'last'
  return { ...structuredClone(ONE), focuses, say: `The recipe photos are on the list, ${at} for now. Anything else, or shall we end the call?`, suggest: [], changes: [...ONE.changes, { kind: 'new', text: 'Recipe photos with their real colours' }] }
}

let dir = ''
const home = () => {
  if (!dir) { dir = mkdtempSync(join(tmpdir(), 'shep-demo-call-')); process.on('exit', () => rmSync(dir, { recursive: true, force: true })) }
  return dir
}
let fail = process.env.SHEPHERDR_DEMO_CALL_FAIL === '1'
/** memory: the demo's own, which its memory page shows */
export const demoCalls = (memory: NonNullable<CallDeps['memory']>) => new AlignmentCalls({
  dir: home,
  memory,
  spaces: () => ['shop', 'blog', 'notes', 'garden-app'],
  words: async () => { await Bun.sleep(1200); if (fail) { fail = false; throw new Error(NO_WHISPER) } return SAID },
  distil: async (a) => { await Bun.sleep(1500); return answer(a) },
  // a quiet hum, as long as the words would take
  speak: async (text) => {
    const n = Math.round(RATE * text.length / 15), pcm = new Int16Array(n)
    for (let i = 0; i < n; i++) pcm[i] = Math.round(600 * Math.sin(i / 14) * Math.max(0, Math.sin(i / 2600)))
    return new Blob([wavHead(n * 2), pcm], { type: 'audio/wav' })
  },
})

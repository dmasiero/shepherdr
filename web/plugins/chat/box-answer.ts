// fork: (Typed message answers an open question) While its agent's question with room for your own answer is open
// (queued.ts ownAsk), a message sent from the chat box is that answer, exactly as Other… on the card, typed there and
// sent: it goes through the hook's answer (service/asks.ts answer({ other })), never as keys into the agent's dialog
// (AGENTS.md "Nothing that risks a ban"). Before, it was refused as "It's asking you something" (core/send.js ASKING).
// Its files go too (fork: Files answer an open question): put where the agent is first, then their paths in the answer.
import type { Question } from '@shared/types.ts'

/** where the box's message goes while a question is open: the card (as its Other), the chat as before, held for after
 *  the question, or nowhere yet (it stays in the box) with why */
export type BoxRoute = { to: 'card'; files?: true } | { to: 'chat'; hold?: boolean } | { to: 'box'; why: string }

export const COMMAND_WAIT = 'Answer its question first, then send the ! command'
/** the box's hint while such a question is open */
export const ANSWER_HINT = 'Answer it, or type your own'

/** the box's message, with `q` the chat's open question (ownAsk) if any: `files` it carries, `command` a `!` line
 *  for the agent's shell, `wait` Ctrl/Cmd+Enter (or a long press on Send: wait its turn) */
export function boxRoute(q: Question | undefined, m: { text: string; files: number; command: boolean; wait: boolean }): BoxRoute {
  if (!q?.other) return { to: 'chat' }
  if (m.command) return { to: 'box', why: COMMAND_WAIT }
  // asked to wait its turn: not an answer, held until the question is answered (the server holds one while the
  // agent is blocked, service/actions.ts)
  if (m.wait) return { to: 'chat', hold: true }
  // fork: (Files answer an open question) files, with words or alone, answer it too: put where the agent is first,
  // then their paths go in the answer (boxAnswer)
  if (m.files) return { to: 'card', files: true }
  return m.text.trim() ? { to: 'card' } : { to: 'chat' }
}

/** a message that didn't go (Retry), while such a question is open: it answers the question (its files too: fork,
 *  Files answer an open question) */
export const retryAnswers = (q: Question | undefined, o: { text: string; files: unknown[] }) => !!q?.other && (!!o.text.trim() || o.files.length > 0)

/** fork: (Files answer an open question) the Other answer's words with the files sent with it, as a message carries
 *  them to its agent (service/actions.ts sendNow, core/send.js messageBody): the words, then each file's path on a
 *  line of its own. Files alone: just their paths (Claude Code reads them as it would in a message; see FORK.md) */
export const answerText = (words: string, paths: string[]) => [words.trim(), ...paths].filter(Boolean).join('\n\n')

/** the most an answer's words carry (service/actions.ts answer: Other is cut there) */
export const ANSWER_MAX = 4000
export const TOO_LONG = 'Too long with those files to answer it: answer it first, then send them'

/** fork: (Files answer an open question) the box's message with files as the open question's answer, in order: its
 *  files' paths here (any still going up waited for), each put where the agent is (`put`: the service's
 *  "answer-files", as a send copies them), then the card's Other with the words and those paths. Nothing is answered
 *  unless every file got there: the message stays in the box, `why` says what went wrong. */
export async function boxAnswer(words: string, io: { paths: () => Promise<string[]>; put: (paths: string[]) => Promise<string[]>; answer: (text: string) => boolean }): Promise<{ ok: true; text: string } | { ok: false; why: string }> {
  const why = (e: unknown, or: string) => (e instanceof Error && e.message) || (typeof e === 'string' && e) || or
  let here: string[], there: string[]
  try {
    here = await io.paths()
  } catch (e) {
    return { ok: false, why: why(e, 'A file did not go up') }
  }
  try {
    there = here.length ? await io.put(here) : []
  } catch (e) {
    return { ok: false, why: why(e, "A file didn't reach that machine.") }
  }
  const text = answerText(words, there)
  if (!text) return { ok: false, why: 'Nothing to answer with' }
  if (text.length > ANSWER_MAX) return { ok: false, why: TOO_LONG }
  return io.answer(text) ? { ok: true, text } : { ok: false, why: 'Answer it on its card above' }
}

/** each open question card's own Other, for what it shows now (a card of several takes the step that is showing):
 *  set by the card (cards.tsx), called with the box's words; false when the card has no Other showing */
export const typedInto = new Map<string, (words: string) => boolean>()

/** what Other on a card with no step showing would send, for a card that isn't on the page: a single question only
 *  (a card of several keeps its earlier steps on the card) */
export const otherBody = (q: Question, words: string) => (q.parts?.length ? undefined : { other: words.trim() })

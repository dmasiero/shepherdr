// fork: (Typed message answers an open question) While its agent's question with room for your own answer is open
// (queued.ts ownAsk), a message sent from the chat box is that answer, exactly as Other… on the card, typed there and
// sent: it goes through the hook's answer (service/asks.ts answer({ other })), never as keys into the agent's dialog
// (AGENTS.md "Nothing that risks a ban"). Before, it was refused as "It's asking you something" (core/send.js ASKING).
import type { Question } from '@shared/types.ts'

/** where the box's message goes while a question is open: the card (as its Other), the chat as before, held for after
 *  the question, or nowhere yet (it stays in the box) with why */
export type BoxRoute = { to: 'card' } | { to: 'chat'; hold?: boolean } | { to: 'box'; why: string }

export const FILES_WAIT = "Files can't answer its question: answer it first, then send them"
export const COMMAND_WAIT = 'Answer its question first, then send the ! command'
/** the box's hint while such a question is open */
export const ANSWER_HINT = 'Answer it, or type your own'

/** the box's message, with `q` the chat's open question (ownAsk) if any: `files` it carries, `command` a `!` line
 *  for the agent's shell, `wait` Ctrl/Cmd+Enter (or a long press on Send: wait its turn) */
export function boxRoute(q: Question | undefined, m: { text: string; files: number; command: boolean; wait: boolean }): BoxRoute {
  if (!q?.other) return { to: 'chat' }
  if (m.command) return { to: 'box', why: COMMAND_WAIT }
  if (m.files) return { to: 'box', why: FILES_WAIT }
  // asked to wait its turn: not an answer, held until the question is answered (the server holds one while the
  // agent is blocked, service/actions.ts)
  if (m.wait) return { to: 'chat', hold: true }
  return m.text.trim() ? { to: 'card' } : { to: 'chat' }
}

/** a message that didn't go (Retry), while such a question is open: it answers the question when it has words and no
 *  files */
export const retryAnswers = (q: Question | undefined, o: { text: string; files: unknown[] }) => !!q?.other && !!o.text.trim() && !o.files.length

/** each open question card's own Other, for what it shows now (a card of several takes the step that is showing):
 *  set by the card (cards.tsx), called with the box's words; false when the card has no Other showing */
export const typedInto = new Map<string, (words: string) => boolean>()

/** what Other on a card with no step showing would send, for a card that isn't on the page: a single question only
 *  (a card of several keeps its earlier steps on the card) */
export const otherBody = (q: Question, words: string) => (q.parts?.length ? undefined : { other: words.trim() })

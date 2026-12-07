import { expect, test } from 'bun:test'
import type { Question } from '@shared/types.ts'
import { COMMAND_WAIT, FILES_WAIT, boxRoute, otherBody, retryAnswers } from './box-answer.ts'

// fork: (Typed message answers an open question) while its agent's question with room for your own answer is open, the
// chat box's message is that answer (Other…), not a message refused as "It's asking you something".

const q = (x: Partial<Question> = {}): Question => ({ id: 'q1', title: 'Pay $2,213.64 to Chase?', kind: 'Question', choices: [{ label: 'Yes, pay it' }, { label: 'No' }], other: true, to: '', ...x }) as Question
const msg = (x: Partial<{ text: string; files: number; command: boolean; wait: boolean }> = {}) => ({ text: 'what is the balance?', files: 0, command: false, wait: false, ...x })

test('no open question: the box sends to the chat as before', () => {
  expect(boxRoute(undefined, msg())).toEqual({ to: 'chat' })
  // a question with no room for your own words (a permission, a terminal-only one) is not ownAsk's, nor answered here
  expect(boxRoute(q({ other: false }), msg())).toEqual({ to: 'chat' })
})

test('an open question: typed words answer it, as Other…', () => {
  expect(boxRoute(q(), msg())).toEqual({ to: 'card' })
  expect(boxRoute(q({ multi: true }), msg())).toEqual({ to: 'card' })
  expect(boxRoute(q({ parts: [{ title: 'A?', choices: [] }, { title: 'B?', choices: [] }] }), msg())).toEqual({ to: 'card' })
})

test("what can't answer it stays in the box, saying why; Ctrl/Cmd+Enter holds it for after the question", () => {
  expect(boxRoute(q(), msg({ files: 1 }))).toEqual({ to: 'box', why: FILES_WAIT })
  expect(boxRoute(q(), msg({ text: '', files: 2 }))).toEqual({ to: 'box', why: FILES_WAIT })
  expect(boxRoute(q(), msg({ text: '!ls', command: true }))).toEqual({ to: 'box', why: COMMAND_WAIT })
  expect(boxRoute(q(), msg({ wait: true }))).toEqual({ to: 'chat', hold: true })
})

test("Retry on one that didn't go answers the open question when it has words and no files", () => {
  expect(retryAnswers(q(), { text: 'what is the balance?', files: [] })).toBe(true)
  expect(retryAnswers(q(), { text: 'look', files: [{}] })).toBe(false)
  expect(retryAnswers(undefined, { text: 'what is the balance?', files: [] })).toBe(false)
})

test("a card not on the page: a single question takes the words as Other; one of several keeps its steps on the card", () => {
  expect(otherBody(q(), '  what is the balance? ')).toEqual({ other: 'what is the balance?' })
  expect(otherBody(q({ parts: [{ title: 'A?', choices: [] }] }), 'x')).toBeUndefined()
})

test("the box's hint says the box answers it, and the card's own Other feeds the box's words (cards.tsx)", async () => {
  const { readFileSync } = await import('node:fs')
  const box = readFileSync(new URL('./client.tsx', import.meta.url), 'utf8')
  expect(box).not.toContain('Answer its question above first')
  expect(box).toContain('asked ? ANSWER_HINT : placeholder')
  const cards = readFileSync(new URL('./cards.tsx', import.meta.url), 'utf8')
  expect(cards).toMatch(/typed\.current = \(o\) => \(body \? void press\(acts\.card, acts\.at, 'other'/)
})

import { expect, test } from 'bun:test'
import type { Question } from '@shared/types.ts'
import { ANSWER_MAX, COMMAND_WAIT, TOO_LONG, answerText, boxAnswer, boxRoute, otherBody, retryAnswers } from './box-answer.ts'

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
  expect(boxRoute(q(), msg({ text: '!ls', command: true }))).toEqual({ to: 'box', why: COMMAND_WAIT })
  expect(boxRoute(q(), msg({ text: '!ls', command: true, files: 1 }))).toEqual({ to: 'box', why: COMMAND_WAIT })
  expect(boxRoute(q(), msg({ wait: true }))).toEqual({ to: 'chat', hold: true })
  expect(boxRoute(q(), msg({ wait: true, files: 1 }))).toEqual({ to: 'chat', hold: true })
})

// fork: (Files answer an open question) files, with words or alone, answer it too: put first, then their paths
test('files with words or alone answer the open question (put where the agent is first); no question: the chat', () => {
  expect(boxRoute(q(), msg({ files: 1 }))).toEqual({ to: 'card', files: true })
  expect(boxRoute(q(), msg({ text: '', files: 2 }))).toEqual({ to: 'card', files: true })
  expect(boxRoute(q({ parts: [{ title: 'A?', choices: [] }, { title: 'B?', choices: [] }] }), msg({ files: 1 }))).toEqual({ to: 'card', files: true })
  expect(boxRoute(undefined, msg({ files: 1 }))).toEqual({ to: 'chat' })
})

test('the answer carries the files as a message does: the words, then each path on a line of its own', () => {
  expect(answerText(' Here it is ', ['/h/web-1-a.png', '/h/web-2-b.pdf'])).toBe('Here it is\n\n/h/web-1-a.png\n\n/h/web-2-b.pdf')
  expect(answerText('', ['/h/web-1-a.png'])).toBe('/h/web-1-a.png')
  expect(answerText('words', [])).toBe('words')
})

test('files + an open card: upload waited for, put where the agent is, then Other with the words and the paths there', async () => {
  const did: string[] = []
  const r = await boxAnswer('Here it is', {
    paths: async () => (did.push('paths'), ['/a/chat-attach/web-1-a.png', '/a/chat-attach/web-2-b.pdf']),
    put: async (p) => (did.push(`put ${p.join(' ')}`), p.map((x) => x.replace('/a/chat-attach', '/var/put/p1'))),
    answer: (t) => (did.push(`answer ${t}`), true),
  })
  expect(r).toEqual({ ok: true, text: 'Here it is\n\n/var/put/p1/web-1-a.png\n\n/var/put/p1/web-2-b.pdf' })
  expect(did).toEqual(['paths', 'put /a/chat-attach/web-1-a.png /a/chat-attach/web-2-b.pdf', 'answer Here it is\n\n/var/put/p1/web-1-a.png\n\n/var/put/p1/web-2-b.pdf'])
})

test('a copy or an upload that fails answers nothing: why, and all stays in the box', async () => {
  let answered = false
  const answer = () => ((answered = true), true)
  expect(await boxAnswer('x', { paths: async () => ['/a/web-1-a.mp4'], put: async () => { throw new Error("A file didn't reach that machine.") }, answer })).toEqual({ ok: false, why: "A file didn't reach that machine." })
  expect(await boxAnswer('x', { paths: async () => { throw new Error('The file is gone.') }, put: async (p) => p, answer })).toEqual({ ok: false, why: 'The file is gone.' })
  expect(await boxAnswer('x', { paths: async () => ['/a/web-1-a.png'], put: async () => Array(60).fill('/var/put/p1/web-1-' + 'n'.repeat(80)), answer })).toEqual({ ok: false, why: TOO_LONG })
  expect(answered).toBe(false)
  expect('x'.repeat(ANSWER_MAX + 1).length).toBeGreaterThan(ANSWER_MAX)
})

test("Retry on one that didn't go answers the open question, with its files too", () => {
  expect(retryAnswers(q(), { text: 'what is the balance?', files: [] })).toBe(true)
  expect(retryAnswers(q(), { text: 'look', files: [{}] })).toBe(true)
  expect(retryAnswers(q(), { text: '', files: [{}] })).toBe(true)
  expect(retryAnswers(q(), { text: '', files: [] })).toBe(false)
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
  // fork: (Files answer an open question) the box's files go with the answer, never refused as before
  expect(box).not.toContain("Files can't answer its question")
  expect(box).toMatch(/route\.to === 'card' && route\.files/)
  expect(box).toContain("type: 'answer-files'")
})

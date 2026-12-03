import { expect, mock, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Question } from '@shared/types.ts'
import { snapshot } from '../../demo/data.ts'

// fork: (Multi-select picks don't show) a question that takes several answers says so, and a picked choice has a look
// of its own (a check mark and the selected fill), not the hover gray a finger's last tap kept on a phone.

const snap = snapshot()
const kernel = await import('@client/kernel.ts')
mock.module('@client/kernel.ts', () => ({ ...kernel, useSnap: () => snap }))
const { QuestionCard, PickChip, PICK_ANY } = await import('./cards.tsx')

const choices = (...l: string[]) => l.map((label) => ({ label }))
const q = (x: Partial<Question>): Question => ({ id: 'q1', title: 'Which worlds?', kind: 'Question', choices: [], to: '', ...x }) as Question
const text = (html: string) => html.replace(/<[^>]+>/g, ' ')

test('a question that takes several answers says so, its choices are toggles, Send waits for a pick', () => {
  const html = renderToStaticMarkup(<QuestionCard q={q({ multi: true, choices: choices('World 1', 'World 2'), other: true })} chat="c" />)
  expect(text(html)).toContain(PICK_ANY)
  expect(html.match(/class="chip pick" aria-pressed="false"/g)?.length).toBe(2)
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Send/)
  // Other… and Chat about this stay plain chips
  expect(html).toMatch(/class="chip"[^>]*>Other…/)
})

test('a step of several that takes several answers says so on its count line', () => {
  const parts = [{ title: 'Which levels lock?', multi: true, choices: choices('Boss', 'Bonus') }, { title: 'Stars?', choices: choices('Yes', 'No') }]
  const html = renderToStaticMarkup(<QuestionCard q={q({ parts })} chat="c" />)
  expect(text(html)).toContain(`1 of 2 · ${PICK_ANY}`)
  expect(html.match(/class="chip pick"/g)?.length).toBe(2)
})

test('a one-answer question is unchanged: plain chips, no line, no toggles', () => {
  const html = renderToStaticMarkup(<QuestionCard q={q({ choices: choices('Stripe', 'Adyen') })} chat="c" />)
  expect(text(html)).not.toContain(PICK_ANY)
  expect(html).not.toContain('aria-pressed')
  expect(html).not.toContain('chip pick')
})

test('a picked choice shows a check mark, an unpicked one none', () => {
  const on = renderToStaticMarkup(<PickChip label="World 1" on busy={false} flip={() => {}} />)
  const off = renderToStaticMarkup(<PickChip label="World 1" on={false} busy={false} flip={() => {}} />)
  expect(on).toContain('aria-pressed="true"')
  expect(on).toContain('<svg')
  expect(off).not.toContain('<svg')
})

test('ds.css: a picked chip has its own look, and a chip grays on hover only where there is hover', () => {
  const css = readFileSync(new URL('../../src/ds.css', import.meta.url), 'utf8')
  expect(css).toMatch(/\.chip\[aria-pressed="true"\]\{background:/)
  expect(css).toContain('@media(hover:hover){.chip:hover{background:var(--control)}}')
  expect(css).not.toMatch(/(^|\n)\.chip:hover\{/)
})

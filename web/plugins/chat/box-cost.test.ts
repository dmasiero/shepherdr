// fork: (Typing in the chat box burns CPU) what kept each key typed from costing the whole page in a long chat: the
// box's text is never rewritten by React, the message list's min-height is a length, and a draft is kept at once
// (web/demo/perf-check.ts --guard measures it in a real Chrome)
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { getDraft, setDraft } from '@client/kernel.ts'
import { showDraft } from './client.tsx'

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8')

test('the box is written only when its text differs from the draft: what was typed is never written back', () => {
  let writes = 0, v = ''
  const box = { get value() { return v }, set value(x: string) { writes++; v = x } }
  v = 'hello' // typed: the draft follows it
  showDraft(box, 'hello')
  expect(writes).toBe(0)
  showDraft(box, '') // sent: the box empties
  expect([writes, v]).toEqual([1, ''])
  showDraft(null, 'x')
})

test('the textarea has no value prop (React would rewrite its text node on each key) and shows the draft itself', () => {
  const src = read('./client.tsx')
  const box = src.slice(src.indexOf('<textarea'), src.indexOf('/>', src.indexOf('<textarea')))
  expect(box).toContain('name="message"')
  expect(box).not.toMatch(/\bvalue=\{/)
  expect(box).not.toMatch(/\bdefaultValue=/)
  expect(src).toContain('useBoxValue(ref, text)\n  useGrow(ref, text)')
  // an echo dropped puts the draft back, as a controlled box did
  expect(box).toContain('if (echo) e.target.value = text')
})

test("the message list's min-height is the scroller's height as a length, not a percentage", () => {
  const css = read('../../src/ds.css')
  const rules = [...css.matchAll(/(?:^|\})\s*\.msgs\{min-height:([^}]+)\}/gm)].map((m) => m[1])
  expect(rules.at(-1)).toBe('var(--fill,100%)')
  const ui = read('../../src/ui.tsx')
  expect(ui).toContain("el.style.setProperty('--fill', `${e.contentRect.height}px`)")
})

test('a draft is kept the moment it is typed, so a reload right after keeps it', () => {
  const kept = new Map<string, string>()
  const g = globalThis as { localStorage?: unknown }
  const was = g.localStorage
  g.localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) }
  try {
    setDraft('perf-a', 'hel')
    setDraft('perf-a', 'hello')
    expect(JSON.parse(kept.get('shepherdr.drafts')!)['perf-a']).toBe('hello')
    expect(getDraft('perf-a')).toBe('hello')
    setDraft('perf-a', '')
    expect(JSON.parse(kept.get('shepherdr.drafts')!)).not.toHaveProperty('perf-a')
  } finally {
    g.localStorage = was
  }
})

test("a page tile's waiting pulse is an opacity the compositor runs, never a repainted background", () => {
  const css = read('../../src/styles.css')
  const frames = /@keyframes prevwait\{([^}]*\{[^}]*\})*[^}]*\}/.exec(css)?.[0] ?? ''
  expect(frames).toBe('@keyframes prevwait{to{opacity:1}}')
  expect(css).toContain('.prev.wait::before{')
  expect(css).not.toMatch(/\.prev\.wait\{animation/)
})

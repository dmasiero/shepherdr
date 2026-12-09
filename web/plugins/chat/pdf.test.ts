// fork: (Previews show in the chat) a PDF in a chat shows its first page and page count
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { pagesWord } from './pdf.tsx'

test('its page count in words', () => {
  expect(pagesWord(1)).toBe('1 page')
  expect(pagesWord(12)).toBe('12 pages')
})

test('pdf.js loads only when a PDF is in a chat, from the app itself, never a CDN', () => {
  const src = readFileSync(new URL('./pdf.tsx', import.meta.url), 'utf8')
  expect(src).not.toMatch(/^import .* from 'pdfjs-dist'$/m)
  expect(src).toContain("import('pdfjs-dist')")
  expect(src).toContain("import('pdfjs-dist/build/pdf.worker.min.mjs?url')")
  expect(src).not.toMatch(/https?:\/\//)
})

test("a file row that is a PDF the chat serves draws it; anything else is as before", () => {
  const src = readFileSync(new URL('./client.tsx', import.meta.url), 'utf8')
  expect(src).toContain("if (full && f.path && extOf(f.name) === 'pdf') return <PdfPage url={full}")
  expect(src).toContain('fallback={tile}')
})

import { expect, test } from 'bun:test'
import { makePdf, PAGE_W, scanName } from './pdf.ts'

// fork: Scan in the chat's + menu: the PDF made on the device

/** a stand-in JPEG: its start and end marks around some bytes (the PDF holds it as it is, never reads it) */
const jpeg = (n: number) => new Uint8Array([0xff, 0xd8, ...new Array(n).fill(0x41), 0xff, 0xd9])
const text = (b: Uint8Array) => new TextDecoder('latin1').decode(b)

test('one PDF, a page for each picture, in order, each the picture’s shape', () => {
  const pages = [
    { jpeg: jpeg(10), w: 1700, h: 2200 },
    { jpeg: jpeg(20), w: 2200, h: 1700 },
    { jpeg: jpeg(30), w: 1000, h: 1000 },
  ]
  const s = text(makePdf(pages, { date: new Date(2026, 11, 2, 17, 30, 5) }))
  expect(s.startsWith('%PDF-1.4\n')).toBe(true)
  expect(s.trimEnd().endsWith('%%EOF')).toBe(true)
  expect(s).toContain('/Type /Pages /Kids [4 0 R 7 0 R 10 0 R] /Count 3')
  expect(s).toContain(`/MediaBox [0 0 ${PAGE_W} ${Math.round(((PAGE_W * 2200) / 1700) * 100) / 100}]`)
  expect(s).toContain(`/MediaBox [0 0 ${PAGE_W} ${Math.round(((PAGE_W * 1700) / 2200) * 100) / 100}]`)
  expect(s).toContain(`/MediaBox [0 0 ${PAGE_W} ${PAGE_W}]`)
  expect(s).toContain('/Width 2200 /Height 1700')
  expect(s).toContain('/Filter /DCTDecode /Length 14')
  expect(s).toMatch(/\/CreationDate \(D:20261202173005[+-]\d\d'\d\d'\)/)
})

test('the cross-reference table points at every object', () => {
  const bytes = makePdf([{ jpeg: jpeg(5), w: 10, h: 20 }, { jpeg: jpeg(7), w: 20, h: 10 }], { title: 'Scan (x)' })
  const s = text(bytes)
  const xref = Number(s.match(/startxref\n(\d+)\n%%EOF/)![1])
  expect(s.slice(xref, xref + 4)).toBe('xref')
  const [, count] = s.slice(xref).match(/xref\n0 (\d+)\n/)!.map(Number)
  expect(count).toBe(4 + 2 * 3)
  const rows = s.slice(xref).split('\n').slice(3, 3 + count - 1)
  rows.forEach((r, i) => {
    const off = Number(r.slice(0, 10))
    expect(s.slice(off, off + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`)
  })
  // the title's brackets are escaped, the picture is in whole
  expect(s).toContain('/Title (Scan \\(x\\))')
  expect(s).toContain(text(jpeg(7)))
})

test('no pages, no PDF', () => {
  expect(() => makePdf([])).toThrow()
})

test('the file’s name has the date (and the time when asked)', () => {
  const d = new Date(2026, 0, 5, 9, 7)
  expect(scanName(d)).toBe('scan-2026-01-05.pdf')
  expect(scanName(d, true)).toBe('scan-2026-01-05-0907.pdf')
})

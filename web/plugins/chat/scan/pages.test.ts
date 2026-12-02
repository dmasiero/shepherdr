import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { cellAt, move, pageWords, removeAt, replaceAt, sizeWords, turn } from './pages.ts'

// fork: Scan in the chat's + menu: what the review grid does to the pages

test('a page moved earlier or later, the others closing up', () => {
  expect(move(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd'])
  expect(move(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c'])
  expect(move(['a', 'b', 'c'], 1, 9)).toEqual(['a', 'c', 'b'])
  const same = ['a', 'b']
  expect(move(same, 1, 1)).toBe(same)
  expect(move(same, 5, 0)).toBe(same)
})

test('delete, retake (replace) and turn', () => {
  expect(removeAt(['a', 'b', 'c'], 1)).toEqual(['a', 'c'])
  expect(replaceAt(['a', 'b', 'c'], 2, 'x')).toEqual(['a', 'b', 'x'])
  expect([0, 90, 180, 270].map(turn)).toEqual([90, 180, 270, 0])
})

test('the grid cell under a finger', () => {
  const g = { left: 16, top: 100, cols: 2, w: 170, h: 226, gap: 16, count: 5 }
  expect(cellAt(20, 110, g)).toBe(0)
  expect(cellAt(16 + 170 + 16 + 5, 110, g)).toBe(1)
  expect(cellAt(20, 100 + 226 + 16 + 5, g)).toBe(2)
  // past the last page: the last place
  expect(cellAt(300, 900, g)).toBe(4)
  // above or left of the grid: the first
  expect(cellAt(-50, -50, g)).toBe(0)
})

test('words for the review grid', () => {
  expect(pageWords(1)).toBe('1 page')
  expect(pageWords(4)).toBe('4 pages')
  expect(sizeWords(1_400_000)).toBe('about 1.4 MB')
  expect(sizeWords(380_000)).toBe('about 380 KB')
})

const scanner_src = () => readFileSync(new URL('./scanner.tsx', import.meta.url), 'utf8')

test('the + menu has Scan, which loads the scanner (and OpenCV) only when tapped', () => {
  const client = readFileSync(new URL('../client.tsx', import.meta.url), 'utf8')
  expect(client).toContain("{ icon: 'scan', label: 'Scan', hint: 'Pages to one PDF'")
  expect(client).toContain("await import('./scan/scanner.tsx')")
  expect(client).not.toMatch(/^import .*scan\/scanner/m)
  const detect = readFileSync(new URL('./detect.ts', import.meta.url), 'utf8')
  // vendored: the build copies the npm file beside the app, never a CDN
  expect(detect).toContain("from '@techstark/opencv-js/dist/opencv.js?url'")
  expect(detect).not.toMatch(/https?:\/\//)
  // OpenCV's module is a thenable that resolves to itself: handed over bare, the load never settles and the page hangs
  expect(detect).toContain('resolve({ cv })')
  expect(detect).not.toMatch(/resolve\(cv\)/)
  // nor may a `then` callback return it (an arrow without braces): the same endless adoption
  expect(scanner_src()).not.toMatch(/\.then\(\(\w+\) => \(\w+ = \w+\.cv\)\)/)
  // capture is a tap only: nothing takes a page but the shutter's own handler
  const scanner = readFileSync(new URL('./scanner.tsx', import.meta.url), 'utf8')
  expect(scanner.match(/shoot\(\)/g)?.length).toBe(2)
})

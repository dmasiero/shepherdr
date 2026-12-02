// fork: Scan in the chat's + menu. The scanned pages, in order: what the review grid does to them (reorder, retake,
// turn, crop, delete), as plain list changes the scanner keeps in its state. Tested in pages.test.ts.
import type { Quad } from './geom.ts'

export interface Page {
  id: number
  /** the photo as taken, kept so a crop can be redone */
  shot: Blob
  shotW: number
  shotH: number
  /** the page's corners in the photo */
  quad: Quad
  /** a quarter turn on top, in degrees: 0, 90, 180, 270 */
  rot: number
  /** the straightened page, as a JPEG */
  jpeg: Blob
  w: number
  h: number
  /** an object link to `jpeg`, for its thumbnail */
  url: string
}

/** move the page at `from` to `to` (the others close up behind it) */
export function move<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || from >= list.length) return list
  const t = Math.max(0, Math.min(to, list.length - 1))
  const out = [...list]
  const [x] = out.splice(from, 1)
  out.splice(t, 0, x)
  return out
}

export const removeAt = <T>(list: T[], i: number): T[] => list.filter((_, j) => j !== i)

export const replaceAt = <T>(list: T[], i: number, x: T): T[] => list.map((y, j) => (j === i ? x : y))

/** a quarter turn clockwise more */
export const turn = (rot: number) => (rot + 90) % 360

/** the grid cell under a point: the grid's left top, its columns, a cell's size and the gap between cells */
export function cellAt(x: number, y: number, g: { left: number; top: number; cols: number; w: number; h: number; gap: number; count: number }): number {
  const col = Math.max(0, Math.min(g.cols - 1, Math.floor((x - g.left + g.gap / 2) / (g.w + g.gap))))
  const row = Math.max(0, Math.floor((y - g.top + g.gap / 2) / (g.h + g.gap)))
  return Math.max(0, Math.min(g.count - 1, row * g.cols + col))
}

/** "about 1.4 MB": the PDF's size, near enough before it's made */
export function sizeWords(bytes: number): string {
  if (bytes < 1e6) return `about ${Math.max(1, Math.round(bytes / 1e3))} KB`
  return `about ${(bytes / 1e6).toFixed(1)} MB`
}

export const pageWords = (n: number) => (n === 1 ? '1 page' : `${n} pages`)

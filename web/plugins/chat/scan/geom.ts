// fork: Scan in the chat's + menu. The geometry of a page: its four corners, the straightening that turns the
// photographed page into a flat rectangle (a perspective warp done here in plain JS, so cropping never waits on
// OpenCV), and where the camera's picture sits on the screen. Everything here is pure and tested (geom.test.ts).

export interface Pt {
  x: number
  y: number
}
/** a page's corners in order: top left, top right, bottom right, bottom left */
export type Quad = [Pt, Pt, Pt, Pt]

/** pixels as a canvas's ImageData holds them (RGBA, row by row) */
export interface Pixels {
  data: Uint8ClampedArray
  width: number
  height: number
}

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y)

/** the whole picture, inset by `inset` of each side: where the crop starts when no page was found */
export function fullQuad(w: number, h: number, inset = 0): Quad {
  const dx = w * inset
  const dy = h * inset
  return [
    { x: dx, y: dy },
    { x: w - dx, y: dy },
    { x: w - dx, y: h - dy },
    { x: dx, y: h - dy },
  ]
}

/** four corners in any order, put in order: top left, top right, bottom right, bottom left (by their angle around
 *  the middle, which holds for a page turned up to 45° either way) */
export function orderCorners(pts: Pt[]): Quad {
  if (pts.length !== 4) throw new Error('a page has four corners')
  const cx = pts.reduce((s, p) => s + p.x, 0) / 4
  const cy = pts.reduce((s, p) => s + p.y, 0) / 4
  // clockwise from straight up-left (-135°) on screen, where y grows downwards
  const turn = (p: Pt) => {
    let a = Math.atan2(p.y - cy, p.x - cx) + (3 * Math.PI) / 4
    while (a < 0) a += 2 * Math.PI
    while (a >= 2 * Math.PI) a -= 2 * Math.PI
    return a
  }
  const s = [...pts].sort((a, b) => turn(a) - turn(b))
  return [s[0], s[1], s[2], s[3]]
}

/** the area of a quad (shoelace), whichever way round it goes */
export function area(q: Quad): number {
  let s = 0
  for (let i = 0; i < 4; i++) {
    const a = q[i]
    const b = q[(i + 1) % 4]
    s += a.x * b.y - b.x * a.y
  }
  return Math.abs(s) / 2
}

/** a quad no edge of which crosses another, every turn the same way: a page can look like that, a bow tie can't */
export function isConvex(q: Quad): boolean {
  let sign = 0
  for (let i = 0; i < 4; i++) {
    const a = q[i]
    const b = q[(i + 1) % 4]
    const c = q[(i + 2) % 4]
    const z = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)
    if (Math.abs(z) < 1e-9) return false
    const s = Math.sign(z)
    if (sign && s !== sign) return false
    sign = s
  }
  return true
}

/** the straightened page's size: its longer opposite edges, scaled down so its long side is at most `max` */
export function outSize(q: Quad, max: number): { w: number; h: number } {
  const w = Math.max(dist(q[0], q[1]), dist(q[3], q[2]))
  const h = Math.max(dist(q[0], q[3]), dist(q[1], q[2]))
  const k = Math.min(1, max / Math.max(w, h, 1))
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) }
}

/** the 3x3 projective map (row by row, the last entry 1) that takes the four points `from` to the four points `to` */
export function homography(from: Quad, to: Quad): number[] {
  // eight equations in the eight unknowns h0..h7
  const A: number[][] = []
  const B: number[] = []
  for (let i = 0; i < 4; i++) {
    const { x, y } = from[i]
    const { x: u, y: v } = to[i]
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y])
    B.push(u)
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y])
    B.push(v)
  }
  return [...solve(A, B), 1]
}

/** Gaussian elimination with partial pivoting */
function solve(A: number[][], B: number[]): number[] {
  const n = B.length
  const M = A.map((r, i) => [...r, B[i]])
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r
    if (Math.abs(M[p][c]) < 1e-12) throw new Error('these corners make no page')
    ;[M[c], M[p]] = [M[p], M[c]]
    for (let r = 0; r < n; r++) {
      if (r === c) continue
      const f = M[r][c] / M[c][c]
      if (!f) continue
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]
    }
  }
  return M.map((r, i) => r[n] / r[i])
}

export function apply(H: number[], p: Pt): Pt {
  const d = H[6] * p.x + H[7] * p.y + H[8]
  return { x: (H[0] * p.x + H[1] * p.y + H[2]) / d, y: (H[3] * p.x + H[4] * p.y + H[5]) / d }
}

/** Straighten the page inside `q` of `src` into a w×h picture: each pixel of the result looks up where it came from
 *  (the map from the rectangle back to the quad) and blends the four pixels around that spot. */
export function warp(src: Pixels, q: Quad, w: number, h: number): Uint8ClampedArray<ArrayBuffer> {
  const H = homography(fullQuad(w, h), q)
  const out = new Uint8ClampedArray(w * h * 4)
  const sw = src.width
  const sh = src.height
  const d = src.data
  for (let y = 0; y < h; y++) {
    // the pixel's middle, so a 1:1 map lands on pixel middles too
    const py = y + 0.5
    for (let x = 0; x < w; x++) {
      const px = x + 0.5
      const z = H[6] * px + H[7] * py + H[8]
      const sx = Math.min(Math.max((H[0] * px + H[1] * py + H[2]) / z - 0.5, 0), sw - 1)
      const sy = Math.min(Math.max((H[3] * px + H[4] * py + H[5]) / z - 0.5, 0), sh - 1)
      const x0 = Math.floor(sx)
      const y0 = Math.floor(sy)
      const x1 = Math.min(x0 + 1, sw - 1)
      const y1 = Math.min(y0 + 1, sh - 1)
      const fx = sx - x0
      const fy = sy - y0
      const i00 = (y0 * sw + x0) * 4
      const i10 = (y0 * sw + x1) * 4
      const i01 = (y1 * sw + x0) * 4
      const i11 = (y1 * sw + x1) * 4
      const o = (y * w + x) * 4
      for (let k = 0; k < 4; k++) {
        const top = d[i00 + k] + (d[i10 + k] - d[i00 + k]) * fx
        const bot = d[i01 + k] + (d[i11 + k] - d[i01 + k]) * fx
        out[o + k] = top + (bot - top) * fy
      }
    }
  }
  return out
}

/** where a picture w×h sits when fitted whole into a box bw×bh (object-fit: contain): its scale and offset */
export function contain(w: number, h: number, bw: number, bh: number): { k: number; ox: number; oy: number } {
  const k = Math.min(bw / w, bh / h)
  return { k, ox: (bw - w * k) / 2, oy: (bh - h * k) / 2 }
}


/** fork: Scan capture crops the wrong page. The coordinate maps, each pure so it is tested (geom.test.ts). */

/** a quad found in a small copy sw×sh of a picture w×h, in the picture's own pixels: each axis by its own ratio, as
 *  the copy's sides were rounded to whole pixels (one ratio for both put a corner several pixels off) */
export const fromSmall = (q: Quad, sw: number, sh: number, w: number, h: number): Quad =>
  q.map((p) => ({ x: (p.x * w) / sw, y: (p.y * h) / sh })) as Quad

/** a point of a picture w×h to where it shows in a box bw×bh (object-fit: contain, the camera's and the crop's) */
export function toBox(p: Pt, w: number, h: number, bw: number, bh: number): Pt {
  const f = contain(w, h, bw, bh)
  return { x: f.ox + p.x * f.k, y: f.oy + p.y * f.k }
}

/** a point in that box back to the picture's pixels, kept inside the picture */
export function fromBox(p: Pt, w: number, h: number, bw: number, bh: number): Pt {
  const f = contain(w, h, bw, bh)
  return { x: Math.min(Math.max((p.x - f.ox) / f.k, 0), w), y: Math.min(Math.max((p.y - f.oy) / f.k, 0), h) }
}

/** A steadier outline: the camera's page jumps a few pixels each look. A new quad near the last one (every corner
 *  within `near` of the long side) moves only part of the way; a far one (another page, the phone moved) is taken
 *  as it is. */
export function steady(last: Quad | null, next: Quad, long: number, near = 0.06, keep = 0.6): Quad {
  if (!last) return next
  const far = next.some((p, i) => dist(p, last[i]) > near * long)
  if (far) return next
  return next.map((p, i) => ({ x: last[i].x * keep + p.x * (1 - keep), y: last[i].y * keep + p.y * (1 - keep) })) as Quad
}

/** a picture's size after a quarter turn (rot in degrees: 0, 90, 180, 270) */
export const turned = (w: number, h: number, rot: number) => (rot % 180 ? { w: h, h: w } : { w, h })

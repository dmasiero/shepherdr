import { expect, test } from 'bun:test'
import { apply, area, contain, fromBox, fromSmall, fullQuad, homography, isConvex, orderCorners, outSize, steady, toBox, turned, warp, type Quad } from './geom.ts'

// fork: Scan in the chat's + menu: the page's corners and the straightening

const near = (a: number, b: number, d = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(d)

test('corners in any order come back top left, top right, bottom right, bottom left', () => {
  const tl = { x: 10, y: 12 }, tr = { x: 90, y: 8 }, br = { x: 95, y: 130 }, bl = { x: 5, y: 120 }
  expect(orderCorners([br, tl, bl, tr])).toEqual([tl, tr, br, bl])
  expect(orderCorners([bl, br, tr, tl])).toEqual([tl, tr, br, bl])
  // a page turned a little either way keeps its corners' names
  const t = [{ x: 30, y: 0 }, { x: 100, y: 20 }, { x: 80, y: 120 }, { x: 0, y: 100 }]
  expect(orderCorners([t[2], t[0], t[3], t[1]])).toEqual(t as Quad)
})

test('a quad: its area, and whether it could be a page', () => {
  const sq = fullQuad(100, 50)
  expect(area(sq)).toBe(5000)
  expect(isConvex(sq)).toBe(true)
  const bow: Quad = [sq[0], sq[2], sq[1], sq[3]]
  expect(isConvex(bow)).toBe(false)
  expect(fullQuad(100, 100, 0.1)[0]).toEqual({ x: 10, y: 10 })
})

test('the straightened size: the longer opposite edges, capped on the long side', () => {
  const q: Quad = [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 900, y: 2000 }, { x: 100, y: 2000 }]
  expect(outSize(q, 5000)).toEqual({ w: 1000, h: 2002 })
  const capped = outSize(q, 1005)
  expect(capped.h).toBe(1005)
  expect(capped.w).toBe(502)
})

test('the projective map takes each corner where it should go', () => {
  const from: Quad = [{ x: 12, y: 30 }, { x: 410, y: 5 }, { x: 450, y: 600 }, { x: 0, y: 560 }]
  const to = fullQuad(300, 400)
  const H = homography(from, to)
  from.forEach((p, i) => {
    const q = apply(H, p)
    near(q.x, to[i].x, 1e-6)
    near(q.y, to[i].y, 1e-6)
  })
})

/** a test picture: each pixel's red is its x, green its y */
function ramp(w: number, h: number) {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4
      data[o] = x
      data[o + 1] = y
      data[o + 2] = 7
      data[o + 3] = 255
    }
  return { data, width: w, height: h }
}

test('straightening the whole picture at its own size gives the same pixels', () => {
  const src = ramp(40, 30)
  const out = warp(src, fullQuad(40, 30), 40, 30)
  expect([...out]).toEqual([...src.data])
})

test('straightening a part of the picture picks that part out', () => {
  const src = ramp(100, 100)
  // the square from (20,40) to (60,80), as a 40×40 picture
  const q: Quad = [{ x: 20, y: 40 }, { x: 60, y: 40 }, { x: 60, y: 80 }, { x: 20, y: 80 }]
  const out = warp(src, q, 40, 40)
  const at = (x: number, y: number) => [out[(y * 40 + x) * 4], out[(y * 40 + x) * 4 + 1]]
  expect(at(0, 0)).toEqual([20, 40])
  expect(at(39, 39)).toEqual([59, 79])
  expect(at(10, 5)).toEqual([30, 45])
})

test('a slanted page comes out square: its corners land on the picture’s corners', () => {
  const src = ramp(200, 200)
  const q: Quad = [{ x: 30, y: 20 }, { x: 170, y: 40 }, { x: 160, y: 180 }, { x: 20, y: 150 }]
  const out = warp(src, q, 50, 50)
  const at = (x: number, y: number) => [out[(y * 50 + x) * 4], out[(y * 50 + x) * 4 + 1]]
  const [x0, y0] = at(0, 0)
  expect(Math.abs(x0 - 30)).toBeLessThan(3)
  expect(Math.abs(y0 - 20)).toBeLessThan(3)
  const [x1, y1] = at(49, 49)
  expect(Math.abs(x1 - 160)).toBeLessThan(4)
  expect(Math.abs(y1 - 180)).toBeLessThan(4)
})

test('a picture fitted whole in a box: scale and the bars around it', () => {
  expect(contain(1920, 1080, 390, 700)).toEqual({ k: 390 / 1920, ox: 0, oy: (700 - 1080 * (390 / 1920)) / 2 })
  expect(contain(100, 200, 400, 200)).toEqual({ k: 1, ox: 150, oy: 0 })
})

test('the camera’s outline settles instead of jumping, and follows a new page at once', () => {
  const a = fullQuad(100, 100)
  const b = a.map((p) => ({ x: p.x + 2, y: p.y })) as Quad
  const s = steady(a, b, 1000)
  near(s[0].x, 0.8)
  const far = a.map((p) => ({ x: p.x + 300, y: p.y })) as Quad
  expect(steady(a, far, 1000)).toEqual(far)
  expect(steady(null, b, 1000)).toEqual(b)
})

test('a quarter turn swaps width and height', () => {
  expect(turned(30, 40, 90)).toEqual({ w: 40, h: 30 })
  expect(turned(30, 40, 180)).toEqual({ w: 30, h: 40 })
  expect(turned(30, 40, 270)).toEqual({ w: 40, h: 30 })
})

// fork: Scan capture crops the wrong page: the picture's pixels, the small copy the page is looked for in, the screen

test('a quad found in a rounded small copy lands on the full picture’s own pixels, each axis by its own ratio', () => {
  // 1080×1920 shrunk to a 400 long side is 225×400 exactly; 1440×1920 is 300×400; 1366×1024 rounds to 400×300 (299.9)
  for (const [w, h] of [[1080, 1920], [1440, 1920], [1366, 1024], [1920, 1080], [3840, 2160]]) {
    const k = 400 / Math.max(w, h)
    const sw = Math.round(w * k)
    const sh = Math.round(h * k)
    const corners: Quad = [{ x: 0, y: 0 }, { x: sw, y: 0 }, { x: sw, y: sh }, { x: 0, y: sh }]
    expect(fromSmall(corners, sw, sh, w, h)).toEqual(fullQuad(w, h))
    const mid = fromSmall([{ x: sw / 2, y: sh / 2 }, corners[1], corners[2], corners[3]], sw, sh, w, h)[0]
    near(mid.x, w / 2)
    near(mid.y, h / 2)
  }
})

test('a point of the camera’s picture to the screen and back (contain), portrait and landscape, phone and Fold', () => {
  const cases = [
    { w: 1080, h: 1920, bw: 390, bh: 714 }, // a phone, a portrait camera: full width, bands above and below
    { w: 1920, h: 1080, bw: 390, bh: 714 }, // a phone, a landscape picture: bands above and below
    { w: 1440, h: 1920, bw: 412, bh: 670 }, // the Fold folded
    { w: 1920, h: 1080, bw: 841, bh: 571 }, // the Fold open: bands at the sides
  ]
  for (const { w, h, bw, bh } of cases) {
    const f = contain(w, h, bw, bh)
    // the picture's corners sit on the shown picture's edges, centred in the box
    const tl = toBox({ x: 0, y: 0 }, w, h, bw, bh)
    const br = toBox({ x: w, y: h }, w, h, bw, bh)
    near(tl.x, f.ox)
    near(tl.y, f.oy)
    near(br.x, bw - f.ox)
    near(br.y, bh - f.oy)
    expect(Math.min(f.ox, f.oy)).toBeLessThan(1e-9)
    // and back, for any point of the picture
    for (const p of [{ x: w * 0.22, y: h * 0.2 }, { x: w * 0.84, y: h * 0.8 }, { x: w / 2, y: h / 2 }]) {
      const back = fromBox(toBox(p, w, h, bw, bh), w, h, bw, bh)
      near(back.x, p.x, 1e-6)
      near(back.y, p.y, 1e-6)
    }
  }
  // a finger in the band outside the picture moves a corner only to the picture's edge
  expect(fromBox({ x: 195, y: 0 }, 1920, 1080, 390, 714)).toEqual({ x: 960, y: 0 })
  expect(fromBox({ x: -50, y: 900 }, 1080, 1920, 390, 714)).toEqual({ x: 0, y: 1920 })
})

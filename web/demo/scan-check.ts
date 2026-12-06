// fork: Scan capture crops the wrong page. The scanner with a fake camera: the built demo in a headless Chrome that
// says it's a phone (touch), its camera swapped for a canvas's stream showing a known page (a white sheet, skewed, its
// corners marked, on a dark table) at a camera size other than the screen's. At a phone's width, the Fold's folded and
// open sizes, the camera both ways round, it taps the shutter with real touch events and fails when:
// - the page taken isn't cropped to the page in the frame it took (each corner within TOL of the drawn corner), nor
//   to the outline shown when the finger came down, when the phone didn't move;
// - the phone moving as the finger taps (the page jumps in the picture) leaves a crop of where the page was before;
// - the review's "Find the page" disagrees with the crop taken;
// - one tap takes two pages, or two taps quicker than the page draws again take two (the second comes while the first
//   is still being taken: the shutter is off then);
// - Edit (a tap on a page in the review) and back changes the page, a tap on a corner moves it, or a drag that
//   starts off a corner's middle makes the corner jump under the finger.
// With --shots <dir> it keeps the outline at the tap and the page taken as pictures, and the PDF.
//
//   bun run build && bun web/demo/scan-check.ts [--shots <dir>] [--only <scene>]
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Page as PwPage, type CDPSession } from 'playwright-core'
import { chrome } from './tap-check.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))
const arg = (n: string) => {
  const i = process.argv.indexOf(n)
  return i > 0 ? process.argv[i + 1] : undefined
}
const shots = arg('--shots')
const only = arg('--only')
if (shots) mkdirSync(shots, { recursive: true })

/** how near a corner must be, as a share of the page's long side */
const TOL = 0.03

type Pt = { x: number; y: number }
type Quad = [Pt, Pt, Pt, Pt]
type Scene = { name: string; w: number; h: number; dpr: number; cam: { w: number; h: number }; page: Quad; jolt?: Pt }

// the drawn page, as shares of the camera's picture: a sheet turned a little, seen at a slant
const P = (cw: number, ch: number, q: [number, number][]): Quad => q.map(([x, y]) => ({ x: x * cw, y: y * ch })) as Quad
const portraitPage = (cw: number, ch: number) => P(cw, ch, [[0.22, 0.2], [0.8, 0.24], [0.84, 0.8], [0.16, 0.76]])
const landscapePage = (cw: number, ch: number) => P(cw, ch, [[0.32, 0.12], [0.7, 0.16], [0.74, 0.88], [0.27, 0.84]])

const SCENES: Scene[] = [
  { name: 'phone', w: 390, h: 844, dpr: 3, cam: { w: 1080, h: 1920 }, page: portraitPage(1080, 1920) },
  { name: 'fold-folded', w: 412, h: 800, dpr: 2.625, cam: { w: 1440, h: 1920 }, page: portraitPage(1440, 1920) },
  { name: 'fold-open', w: 841, h: 701, dpr: 2.625, cam: { w: 1920, h: 1080 }, page: landscapePage(1920, 1080) },
  { name: 'phone-landscape-cam', w: 390, h: 844, dpr: 3, cam: { w: 1920, h: 1080 }, page: landscapePage(1920, 1080) },
  // the phone moves as the finger taps: the page sits 6% further right and lower in every frame from then on
  { name: 'phone-jolt', w: 390, h: 844, dpr: 3, cam: { w: 1080, h: 1920 }, page: portraitPage(1080, 1920), jolt: { x: 0.06, y: 0.04 } },
]

/** the fake camera: getUserMedia hands back a canvas's stream that draws the page, moved by `jolt` once
 *  window.__jolt() is called (from the first touch on the shutter) */
function fakeCamera(cfg: { cam: { w: number; h: number }; page: Quad; jolt?: Pt }) {
  const c = document.createElement('canvas')
  c.width = cfg.cam.w
  c.height = cfg.cam.h
  const g = c.getContext('2d')!
  const w = window as unknown as { __jolted: boolean; __page: Quad; __frames: number }
  w.__jolted = false
  w.__frames = 0
  const page = () => {
    const d = w.__jolted && cfg.jolt ? { x: cfg.jolt.x * c.width, y: cfg.jolt.y * c.height } : { x: 0, y: 0 }
    return cfg.page.map((p) => ({ x: p.x + d.x, y: p.y + d.y })) as Quad
  }
  let seed = 1
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  const draw = () => {
    w.__frames++
    w.__page = page()
    seed = 7
    // a dark wooden table with a few darker knots and a little noise
    const gr = g.createLinearGradient(0, 0, c.width, c.height)
    gr.addColorStop(0, '#3b2a1e')
    gr.addColorStop(1, '#22170f')
    g.fillStyle = gr
    g.fillRect(0, 0, c.width, c.height)
    g.fillStyle = 'rgba(0,0,0,.25)'
    for (let i = 0; i < 30; i++) g.fillRect(rnd() * c.width, rnd() * c.height, 40 + rnd() * 160, 4 + rnd() * 10)
    const q = w.__page
    g.fillStyle = '#f4f1ea'
    g.beginPath()
    q.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)))
    g.closePath()
    g.fill()
    // lines of "text" on the page, along its slant
    const lerp = (a: Pt, b: Pt, t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
    g.strokeStyle = '#333'
    g.lineWidth = Math.max(2, c.width / 400)
    for (let i = 0; i < 14; i++) {
      const t = 0.12 + i * 0.055
      const a = lerp(lerp(q[0], q[3], t), lerp(q[1], q[2], t), 0.1)
      const b = lerp(lerp(q[0], q[3], t), lerp(q[1], q[2], t), i % 4 === 3 ? 0.55 : 0.9)
      g.beginPath()
      g.moveTo(a.x, a.y)
      g.lineTo(b.x, b.y)
      g.stroke()
    }
    // the corners marked in red
    g.fillStyle = '#d22'
    for (const p of q) {
      g.beginPath()
      g.arc(p.x, p.y, c.width / 120, 0, Math.PI * 2)
      g.fill()
    }
    // a little sensor noise, so no two frames are the same
    g.fillStyle = 'rgba(255,255,255,.04)'
    for (let i = 0; i < 200; i++) g.fillRect(Math.random() * c.width, Math.random() * c.height, 3, 3)
  }
  draw()
  setInterval(draw, 33)
  ;(window as unknown as { __jolt: () => void }).__jolt = () => {
    w.__jolted = true
    draw()
  }
  const md = navigator.mediaDevices ?? ({} as MediaDevices)
  Object.defineProperty(navigator, 'mediaDevices', { value: md, configurable: true })
  // a new stream each time, as a camera opens anew: the scanner stops its tracks when it closes
  md.getUserMedia = async () => c.captureStream(30)
  md.enumerateDevices = async () => [{ kind: 'videoinput', deviceId: 'fake', groupId: 'f', label: 'Fake camera', toJSON() {} } as MediaDeviceInfo]
  // the PDF Attach makes, kept for the check (as base64) the moment it's made
  const F = window.File
  window.File = class extends F {
    constructor(bits: BlobPart[], name: string, opts?: FilePropertyBag) {
      super(bits, name, opts)
      if (opts?.type === 'application/pdf')
        void this.arrayBuffer().then((ab) => {
          const b = new Uint8Array(ab)
          let bin = ''
          for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000))
          ;(window as unknown as { __pdf: string }).__pdf = btoa(bin)
        })
    }
  }
  // the page jumps the moment a finger lands on the shutter, before the tap ends
  addEventListener('touchstart', (e) => {
    if (cfg.jolt && (e.target as Element)?.closest?.('.sshut')) (window as unknown as { __jolt: () => void }).__jolt()
  }, { capture: true })
}

/** a real tap: touch down and up at the middle of the element, through CDP */
async function tap(cdp: CDPSession, page: PwPage, sel: string, holdMs = 60) {
  const b = await page.locator(sel).first().boundingBox()
  if (!b) throw new Error(`no ${sel}`)
  const x = b.x + b.width / 2
  const y = b.y + b.height / 2
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
  await page.waitForTimeout(holdMs)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y)
const worst = (a: Quad, b: Quad) => Math.max(...a.map((p, i) => dist(p, b[i])))
const fmt = (q: Quad | null) => (q ? q.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join(' ') : 'none')

/** the live outline, in the camera picture's pixels */
const liveQuad = (page: PwPage) =>
  page.evaluate(() => {
    const pts = document.querySelector('.scam .sq polygon')?.getAttribute('points')
    if (!pts) return null
    return pts.split(' ').map((s) => {
      const [x, y] = s.split(',').map(Number)
      return { x, y }
    })
  }) as Promise<Quad | null>

/** the crop screen's corners, in the photo's pixels (from where each handle sits over the photo) */
const cropQuad = (page: PwPage) =>
  page.evaluate(() => {
    const img = document.querySelector<HTMLImageElement>('.sbox img')!
    const ir = img.getBoundingClientRect()
    const k = img.naturalWidth / ir.width
    return [...document.querySelectorAll<HTMLElement>('.shandle')].map((h) => {
      const r = h.getBoundingClientRect()
      return { x: (r.left + r.width / 2 - ir.left) * k, y: (r.top + r.height / 2 - ir.top) * k }
    })
  }) as Promise<Quad>

const pageCount = (page: PwPage) => page.evaluate(() => Number(document.querySelector('.sstack b')?.textContent ?? 0))

async function scene(browser: Awaited<ReturnType<typeof chromium.launch>>, base: string, s: Scene, bad: string[]) {
  const no = (what: string) => bad.push(`${s.name}: ${what}`)
  const ctx = await browser.newContext({ viewport: { width: s.w, height: s.h }, deviceScaleFactor: s.dpr, hasTouch: true, isMobile: true, permissions: ['camera'] })
  await ctx.addInitScript(() => {
    try {
      localStorage.clear()
    } catch {
      /* none */
    }
  })
  await ctx.addInitScript(fakeCamera, { cam: s.cam, page: s.page, jolt: s.jolt })
  const page = await ctx.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror', (e) => no(`page error: ${e.message}`))
  const cdp = await ctx.newCDPSession(page)
  await page.goto(base, { waitUntil: 'networkidle' })
  await page.waitForTimeout(300)
  await page.locator('.cbox button[aria-label="Add"]').first().click()
  await page.getByRole('menuitem', { name: /Scan/ }).click()
  await page.locator('.sshut:not([disabled])').waitFor()
  // OpenCV starts, then the page is found
  await page.locator('.scam .sq polygon').waitFor({ timeout: 40000 })
  await page.waitForTimeout(1200)
  const drawn = s.page
  const long = Math.max(dist(drawn[0], drawn[2]), dist(drawn[1], drawn[3]))
  const tol = TOL * long
  const live = await liveQuad(page)
  console.log(`${s.name}: drawn ${fmt(drawn)}\n  live  ${fmt(live)}`)
  if (!live || worst(live, drawn) > tol) no(`the live outline is off the page by ${live ? Math.round(worst(live, drawn)) : '∞'} px`)
  if (shots) await page.screenshot({ path: join(shots, `${s.name}-1-live.png`) })

  // one tap of the shutter
  await tap(cdp, page, '.sshut')
  await page.waitForFunction(() => Number(document.querySelector('.sstack b')?.textContent ?? 0) >= 1)
  await page.waitForTimeout(700)
  const n1 = await pageCount(page)
  if (n1 !== 1) no(`one tap took ${n1} pages`)
  const now = (await page.evaluate(() => (window as unknown as { __page: Quad }).__page)) as Quad

  // the review, then the page's crop
  await tap(cdp, page, '.sdone')
  await page.locator('.stile').first().waitFor()
  if (shots) await page.screenshot({ path: join(shots, `${s.name}-2-review.png`) })
  await page.evaluate(() => {
    const w = window as unknown as { __clicks: string[] }
    w.__clicks = []
    addEventListener('click', (e) => w.__clicks.push(`${(e.target as Element).tagName}.${(e.target as Element).className}`), true)
  })
  await tap(cdp, page, '.stile')
  await page.locator('.shandle').first().waitFor()
  await page.waitForTimeout(300)
  console.log('  clicks from the tap that opened the crop:', await page.evaluate(() => (window as unknown as { __clicks: string[] }).__clicks.join(' ')))
  const taken = await cropQuad(page)
  console.log(`  frame ${fmt(now)}\n  taken ${fmt(taken)}`)
  const off = worst(taken, now)
  if (off > tol) no(`the page taken is off the page in its frame by ${Math.round(off)} px (${Math.round((off / long) * 100)}% of the page)`)
  if (shots) await page.screenshot({ path: join(shots, `${s.name}-3-crop.png`) })

  console.log('  corner tap')
  // a tap on a corner (no drag) leaves it where it was
  await tap(cdp, page, '.shandle:nth-of-type(1)')
  await page.waitForTimeout(200)
  const tapped = await cropQuad(page)
  if (worst(tapped, taken) > 0.01 * long) no(`a tap on a corner moved the crop by ${Math.round(worst(tapped, taken))} px`)

  // a finger landing off a corner's middle and dragging 30 px moves the corner 30 px, no jump to the finger
  {
    const b = (await page.locator('.shandle').nth(2).boundingBox())!
    const x = b.x + b.width / 2 + 14
    const y = b.y + b.height / 2 + 14
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    for (let i = 1; i <= 3; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + i * 10, y }] })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await page.waitForTimeout(200)
    const a = (await page.locator('.shandle').nth(2).boundingBox())!
    const moved = { x: a.x - b.x, y: a.y - b.y }
    console.log(`  drag 30,0 moved the corner ${Math.round(moved.x)},${Math.round(moved.y)}`)
    if (Math.abs(moved.x - 30) > 2 || Math.abs(moved.y) > 2) no(`a 30 px drag from off a corner's middle moved it ${Math.round(moved.x)},${Math.round(moved.y)} px`)
  }

  console.log('  find the page')
  // the review's "Find the page" agrees
  await page.locator('.sfoot button', { hasText: 'Find the page' }).waitFor({ timeout: 40000 })
  await page.locator('.sfoot button', { hasText: 'Find the page' }).click()
  await page.waitForTimeout(200)
  const fit = await cropQuad(page)
  console.log(`  fit   ${fmt(fit)}`)
  if (worst(fit, taken) > tol) no(`"Find the page" and the page taken differ by ${Math.round(worst(fit, taken))} px`)

  // back without a change, then Edit again and back: the page is as it was
  await tap(cdp, page, '.shead button[aria-label="Cancel the crop"]')
  await page.locator('.stile').first().waitFor()
  await tap(cdp, page, '.stile')
  await page.locator('.shandle').first().waitFor()
  await page.waitForTimeout(300)
  const again = await cropQuad(page)
  if (worst(again, taken) > 0.01 * long) no(`Edit a second time shows another crop (${Math.round(worst(again, taken))} px)`)
  await tap(cdp, page, '.shead button[aria-label="Cancel the crop"]')
  await page.locator('.stile').first().waitFor()

  // back to the camera
  await tap(cdp, page, '.shead button[aria-label="Back to the camera"]')
  await page.locator('.sshut:not([disabled])').waitFor()
  await page.waitForTimeout(800)
  const before = await pageCount(page)
  // two taps faster than the page draws again : the second is ignored, as the shutter is off until the first is taken
  await page.evaluate(() => {
    const b = document.querySelector<HTMLButtonElement>('.sshut')!
    b.click()
    b.click()
  })
  await page.waitForTimeout(1500)
  const after = await pageCount(page)
  console.log(`  double tap: ${before} → ${after}`)
  if (after - before !== 1) no(`a quick double tap took ${after - before} pages (one: the second comes while the first is still being taken)`)

  // the review: every page taken is a page, not a picture of nothing (a few pixels)
  await tap(cdp, page, '.sdone')
  await page.locator('.stile').first().waitFor()
  await page.waitForTimeout(300)
  const sizes = await page.evaluate(() => [...document.querySelectorAll<HTMLImageElement>('.stile img')].map((i) => [i.naturalWidth, i.naturalHeight]))
  if (sizes.some(([w, h]) => Math.min(w, h) < 200)) no(`a page taken is only ${JSON.stringify(sizes)} px`)
  if (shots) {
    // the PDF Attach makes, kept for poppler
    await page.locator('.shead .btn.pri', { hasText: 'Attach' }).click()
    const pdf = await page
      .waitForFunction(() => (window as unknown as { __pdf?: string }).__pdf, null, { timeout: 15000 })
      .then((h) => h.jsonValue() as Promise<string>)
      .catch(() => null)
    if (!pdf) no('Attach sent no PDF')
    else writeFileSync(join(shots, `${s.name}.pdf`), Buffer.from(pdf, 'base64'))
  }
  await ctx.close()
}

const probe = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() })
const port = probe.port
probe.stop(true)
const server = Bun.spawn(['bun', join(root, 'web/demo/serve.ts'), String(port)], { stdout: 'ignore', stderr: 'inherit' })
const base = `http://127.0.0.1:${port}/`
const bad: string[] = []
try {
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(base)).ok) break
    } catch {
      /* not yet */
    }
    await Bun.sleep(100)
  }
  const browser = await chromium.launch({ executablePath: chrome(), args: ['--use-fake-ui-for-media-stream'] })
  try {
    for (const s of SCENES) if (!only || s.name === only) await scene(browser, base, s, bad)
  } finally {
    await browser.close()
  }
} finally {
  server.kill()
}
if (shots) writeFileSync(join(shots, 'result.txt'), bad.join('\n') || 'ok')
if (bad.length) {
  console.error(`\nscan check failed:\n- ${bad.join('\n- ')}`)
  process.exit(1)
}
console.log('\nscan check: ok')

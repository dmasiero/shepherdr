// The Alignment Call, start to saved, in a headless Chrome with a fake microphone, at a phone's and a desktop's size. It
// fails when the recording isn't on the device as you talk, doesn't survive a reload or a failed transcription, stays
// there after its words are saved, when a screen runs out of its width, or when the call doesn't end in the memory. The
// wrap-up's list is put in order there too: dragged with the mouse or a finger (real touches, over CDP), with an answer
// coming in halfway, past the screen's edge, and by its grip's keys and menu.
//
//   bun run build && bun web/demo/call-check.ts [the address of a throwaway service's page instead of the demo]
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Browser, type Page } from 'playwright-core'
import { voiceWav } from './dict-check.ts'
import { chrome } from './tap-check.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))
const real = process.argv[2]
const shots = process.env.CALL_CHECK_SHOTS
if (shots) mkdirSync(shots, { recursive: true })

/** what this device holds of the recording */
const kept = (page: Page) => page.evaluate(() => new Promise<{ calls: { secs: number; pieces: number; notes: { text: string }[] }[]; sound: number }>((ok, no) => {
  const r = indexedDB.open('shepherdr-momentum', 1)
  r.onerror = () => no(r.error)
  r.onsuccess = () => {
    const t = r.result.transaction(['calls', 'sound'])
    const c = t.objectStore('calls').getAll(), s = t.objectStore('sound').count()
    t.oncomplete = () => { r.result.close(); ok({ calls: c.result, sound: s.result }) }
  }
}))

/** the list as it shows, top to bottom (while one is dragged: by the numbers), and as the service holds it */
const shown = (page: Page) => page.evaluate(() => [...document.querySelectorAll('.mcord .mcfo')].map((r) => ({ n: Number(r.querySelector('.mcrk')!.textContent), t: r.querySelector('.n')!.firstChild!.textContent! })).sort((a, b) => a.n - b.n).map((x) => x.t))
const heldList = (page: Page) => page.evaluate(async () => { const c = (await (await fetch('api/momentum/call')).json()).call; return { busy: c.busy as string | null, list: c.focuses.map((f: any) => f.text.split('\n')[0]) as string[] } })
/** the same finger or mouse, held down between steps */
async function pointer(page: Page, touch: boolean) {
  if (!touch) return { down: async (x: number, y: number) => { await page.mouse.move(x, y); await page.mouse.down() }, to: (x: number, y: number) => page.mouse.move(x, y), up: () => page.mouse.up() }
  const cdp = await page.context().newCDPSession(page)
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', p: { x: number; y: number }[]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p })
  return { down: (x: number, y: number) => send('touchStart', [{ x, y }]), to: (x: number, y: number) => send('touchMove', [{ x, y }]), up: () => send('touchEnd', []) }
}

async function order(page: Page, touch: boolean, no: (what: string) => void, look: (shot: string) => Promise<void>) {
  const row = (t: string) => page.locator('.mcord .mcfo').filter({ hasText: t })
  const middle = async (l: ReturnType<typeof row>) => { const b = (await l.boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 } }
  const p = await pointer(page, touch), full = page.viewportSize()!
  const glide = async (x: number, from: number, to: number) => { for (let i = 1; i <= 12; i++) { await p.to(x, from + ((to - from) * i) / 12); await page.waitForTimeout(16) } }
  const same = async (what: string, want: string[]) => {
    const now = await shown(page)
    if (now.join('|') !== want.join('|')) no(`${what}: it shows ${now.join(', ')}, not ${want.join(', ')}`)
    for (let i = 0; i < 40; i++) { if ((await heldList(page)).list.join('|') === want.join('|')) return; await page.waitForTimeout(25) }
    no(`${what}: the service holds ${(await heldList(page)).list.join(', ')}`)
  }
  const put = (l: string[], t: string, at: number) => { const o = l.filter((x) => x !== t); o.splice(at, 0, t); return o }
  // it is right there: the whole grip and the newest words in sight, and big enough for a finger
  const grips = await page.locator('.mcord .grip').evaluateAll((g) => g.map((e) => { const r = e.getBoundingClientRect(); return Math.min(r.width, r.height) }))
  if (grips.some((g) => g < 44)) no(`a grip is ${Math.min(...grips)} px`)
  const sees = await page.evaluate(() => { const s = document.querySelector('.mc .scroll')!.getBoundingClientRect(), b = [...document.querySelectorAll('.mcmsgs > .b')].at(-1)!.getBoundingClientRect(), l = document.querySelector('.mcord .mcfo')!.getBoundingClientRect(); return b.top >= s.top - 1 && l.bottom <= s.bottom + 1 })
  if (!sees) no("the newest words and the list's top aren't in sight together")
  let list = await shown(page)
  const last = list.at(-1)!, first = list[0]!
  // a finger that swipes over the rows scrolls, and moves nothing
  if (touch) {
    const m = await middle(row(list[2]!).locator('.n'))
    const was = await page.evaluate(() => document.querySelector('.mc .scroll')!.scrollTop)
    await p.down(m.x, m.y); await glide(m.x, m.y, m.y - 90); await p.up()
    await page.waitForTimeout(300)
    const room = await page.evaluate(() => { const s = document.querySelector('.mc .scroll')!; return { at: s.scrollTop, most: s.scrollHeight - s.clientHeight } })
    if (room.at === was && was < room.most - 1) no('a swipe over the list does not scroll')
    await same('a swipe', list)
  }
  // the third to the top; an answer asked for just before comes in while it is held, and neither undoes the other
  await page.locator('.mc textarea').fill('The photos are their own focus')
  if (page.viewportSize()!.width < 600) await page.getByRole('button', { name: 'Send', exact: true }).last().click()
  else await page.locator('.mc textarea').press('Enter')
  await page.locator('.mcmsgs > .b[aria-label="Thinking"]').waitFor()
  const it = list[2]!
  await row(it).scrollIntoViewIfNeeded()
  const g = await middle(touch ? row(it).locator('.grip') : row(it).locator('.n')), top = await middle(row(first))
  await p.down(g.x, g.y)
  await glide(g.x, g.y, top.y - 12)
  await look('7-dragging')
  if ((await shown(page))[0] !== it) no("the numbers don't follow the drag")
  const at = () => page.evaluate(() => { const r = document.querySelector('[data-dragging]')?.getBoundingClientRect(); return r ? Math.round(r.top) : null })
  const y0 = await at(), lines = await page.locator('.mcmsgs > .b').count()
  for (let i = 0; i < 200 && (await heldList(page)).busy; i++) await page.waitForTimeout(25)
  await page.waitForTimeout(1300)
  if ((await at()) !== y0 || y0 === null) no(`the dragged row moved by itself as the answer came in (${y0} to ${await at()})`)
  if ((await page.locator('.mcmsgs > .b').count()) !== lines) no('words came in under the finger')
  await p.up()
  await page.getByText('The recipe photos are on the list').waitFor()
  await row('Recipe photos').waitFor()
  list = [...put(list, it, 0), 'Recipe photos with their real colours']
  await same('a drag with an answer halfway', list)
  await page.waitForTimeout(400)
  await look('7-wrap-up-answered')
  // the last to the top in one go: at the edge the list scrolls along, as far as its first row
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 620 })
  await page.evaluate(() => { const s = document.querySelector('.mc .scroll')!; s.scrollTop = s.scrollHeight })
  await page.waitForTimeout(200)
  const tail = list.at(-1)!, e = await middle(row(tail).locator('.grip')), box = (await page.locator('.mc .scroll').boundingBox())!
  await p.down(e.x, e.y)
  await glide(e.x, e.y, box.y + 6)
  await page.waitForFunction((t) => [...document.querySelectorAll('.mcord .mcfo')].find((r) => r.textContent!.includes(t))?.querySelector('.mcrk')!.textContent === '1', tail).catch(() => no('held at the edge, the list does not scroll to its top'))
  await page.waitForTimeout(300)
  const past = await page.evaluate(() => document.querySelector('.mcord')!.getBoundingClientRect().top - document.querySelector('.mc .scroll')!.getBoundingClientRect().top)
  if (past > 40) no(`the list scrolled ${Math.round(past)} px past its first row`)
  await p.up()
  list = put(list, tail, 0)
  await same('a drag past the edge', list)
  await page.setViewportSize(full)
  await page.waitForTimeout(250)
  // without dragging: the grip's keys, then its menu
  const grip = row(last).locator('.grip')
  await grip.focus()
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  list = put(list, last, list.length - 3)
  await same('the arrow keys', list)
  if (!(await grip.evaluate((x) => x === document.activeElement))) no('a moved row loses the focus')
  if (!(await page.locator('.mcnow [role=status]').textContent())?.includes(`now ${list.length - 2} of ${list.length}`)) no('a move is not said to a screen reader')
  if (touch) await grip.tap()
  else await grip.click()
  await page.getByText('Move to the top', { exact: true }).click()
  list = put(list, last, 0)
  await same("the grip's menu", list)
  await page.waitForTimeout(500)
}

async function scene(browser: Browser, base: string, name: string, w: number, h: number, bad: string[]) {
  const phone = w < 600, touch = phone || name === 'ipad'
  const no = (what: string) => bad.push(`${name}: ${what}`)
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, hasTouch: touch, isMobile: phone, permissions: ['microphone'], colorScheme: 'dark' })
  const page = await ctx.newPage()
  page.setDefaultTimeout(15_000)
  page.on('pageerror', (e) => no(`the page threw: ${e.message}`))
  const mc = page.locator('.mc')
  const btn = (t: string | RegExp) => mc.getByRole('button', { name: t, exact: typeof t === 'string' })
  const look = async (shot: string) => {
    const out = await page.evaluate(() => {
      const box = document.querySelector('.mc')!.getBoundingClientRect()
      return [...document.querySelectorAll('.mc *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > box.right + 1 || r.left < box.left - 1) }).map((e) => e.className || e.tagName).slice(0, 4)
    })
    if (out.length) no(`${shot}: runs out of the screen's width (${out.join(', ')})`)
    if (shots) await page.screenshot({ path: join(shots, `${name}-${shot}.png`) })
  }
  await page.goto(base, { waitUntil: 'load' })
  if (!real) {
    // (a run that stopped half way left its call)
    await page.evaluate(async () => { const r = await (await fetch('api/momentum/call')).json(); if (r.call) await fetch(`api/momentum/call/${r.call.id}`, { method: 'POST', headers: { 'x-shepherdr': '1' }, body: '{"action":"drop"}' }) })
    await page.reload({ waitUntil: 'load' })
  }
  const palette = async (row: string) => {
    await page.locator('.cbox textarea').first().waitFor()
    await page.keyboard.press('Control+k')
    await page.locator('[role=dialog] input').first().waitFor()
    await page.keyboard.type('alignment call')
    await page.getByText(row).first().click()
  }
  await page.locator('.cbox textarea').first().waitFor()
  // a desktop keeps its tasks beside the call
  if (!phone) await page.locator('button[aria-label*="Tasks" i]').first().click()
  await palette('Start an Alignment Call')
  await btn('Start recording').waitFor()
  await look('1-start')
  await btn('Start recording').click()
  await mc.getByText('Recording', { exact: true }).waitFor()
  await page.waitForFunction(() => /0:0[3-9]/.test(document.querySelector('.mcbig')?.textContent ?? ''))
  const k1 = await kept(page)
  if (k1.sound < 2) no(`while talking only ${k1.sound} seconds are on the device`)
  await mc.locator('textarea').fill('Phone first, everywhere')
  if (phone) await btn('Send').click()
  else await mc.locator('textarea').press('Enter')
  await mc.locator('.mcnote').waitFor()
  // on the device as good as at once (a reload within the same few milliseconds is no person's)
  const typed = Date.now()
  while (!(await kept(page)).calls[0]?.notes.length && Date.now() - typed < 2000) await page.waitForTimeout(5)
  const took = Date.now() - typed
  if (process.env.CALL_CHECK_TIMES) console.log(`${name}: a typed note is on the device after ${took} ms`)
  if (took > 500) no(`a typed note is on the device only after ${took} ms`)
  await look('2-recording')
  // a reload in the middle of talking: the call is back, paused, with its time and its note
  await page.reload({ waitUntil: 'load' })
  await mc.getByText('Paused', { exact: true }).waitFor()
  const back = await mc.locator('.mcbig').textContent()
  if (!/0:0[2-9]/.test(back ?? '')) no(`after a reload its time is ${back}`)
  if (!(await mc.locator('.mcnote').count())) no('after a reload the typed note is gone')
  await look('3-after-a-reload')
  await btn('Resume').click()
  await mc.getByText('Recording', { exact: true }).waitFor()
  await page.waitForTimeout(2200)
  await btn('Pause').click()
  await mc.getByText('Paused', { exact: true }).waitFor()
  // left and opened again: kept
  await btn('Leave the call, it is kept').click()
  await mc.waitFor({ state: 'detached' })
  await palette('Continue your Alignment Call')
  await mc.getByText('Paused', { exact: true }).waitFor()
  const k2 = await kept(page)
  if (k2.calls[0]?.pieces !== 2) no(`the recording has ${k2.calls[0]?.pieces} pieces after one reload, not 2`)
  await btn('I’m done').click()
  if (process.env.CALL_CHECK_FAIL && !phone) {
    await btn('Try again').waitFor()
    if (!(await kept(page)).sound) no('a failed transcription lost the recording')
    await look('4-failed')
    await btn('Try again').click()
  }
  await mc.getByText('Reading what you said').waitFor()
  await look('4-reading')
  await btn('Answer and wrap up').waitFor({ timeout: 30_000 })
  const k3 = await kept(page)
  if (k3.sound || k3.calls.length) no(`its words are saved and the sound is still on the device (${k3.sound})`)
  // written, without being asked; the voice only once it is wanted
  if (await mc.locator('.mcplayer').count()) no('the recap started out loud by itself')
  await look('5-recap-written')
  await btn('Hear it instead').click()
  await mc.locator('.mcsay .now').waitFor()
  await page.waitForTimeout(1500)
  await look('5-recap-spoken')
  await btn('Read it instead').click()
  await btn('Answer and wrap up').click()
  await mc.locator('textarea').waitFor()
  await look('6-wrap-up')
  if (!real) await order(page, touch, no, look)
  else {
    await mc.locator('textarea').fill('The photos are their own focus')
    if (phone) await btn('Send').click()
    else await mc.locator('textarea').press('Enter')
    await mc.locator('.b').nth(2).waitFor()
  }
  const settled = await mc.locator('.mcfo .n').allTextContents()
  // the voice wrap-up
  await btn('Talk').click()
  await mc.locator('.mcline').waitFor()
  if (real) await mc.locator('.b.mine').nth(1).waitFor()
  await page.waitForTimeout(700)
  await look('8-wrap-up-by-voice')
  await btn('End call').click()
  await mc.getByText('Saved to Momentum’s memory').waitFor({ timeout: 30_000 })
  const saved = await mc.locator('.mccard').first().locator('.mcfo .n').allTextContents()
  if (!real && saved.join('|') !== settled.join('|')) no(`saved ${saved.join(', ')}, not the order on screen ${settled.join(', ')}`)
  await look('9-saved')
  // and the memory page has it, in that order
  const there = await page.evaluate(async () => { const m = (await (await fetch('api/momentum/memory')).json()).memory; return m.focuses.filter((f: any) => f.status === 'open').map((f: any) => [f.text.split('\n')[0], f.space].filter(Boolean).join(' ')) })
  if (there.join('|') !== saved.map((s) => s.trim()).join('|')) no(`the memory holds ${there.join(', ')}, not what was saved (${saved.join(', ')})`)
  await btn('Open the memory').click()
  await mc.waitFor({ state: 'detached' })
  await page.getByText(there[0]!.replace(/ shop$/, '')).first().waitFor()
  await page.waitForTimeout(400)
  if (shots) await page.screenshot({ path: join(shots, `${name}-10-memory.png`) })
  await ctx.close()
}

if (import.meta.main) {
  const tmp = mkdtempSync(join(tmpdir(), 'call-check-'))
  const wav = join(tmp, 'voice.wav')
  writeFileSync(wav, voiceWav())
  let base = real, server: ReturnType<typeof Bun.spawn> | null = null
  if (!base) {
    const probe = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() })
    const port = probe.port
    await probe.stop(true)
    server = Bun.spawn(['bun', join(root, 'web/demo/serve.ts'), String(port)], { stdout: 'ignore', stderr: 'inherit', env: { ...process.env, SHEPHERDR_DEMO_CALL_FAIL: process.env.CALL_CHECK_FAIL ? '1' : '' } })
    base = `http://127.0.0.1:${port}/`
    for (let i = 0; i < 50; i++) { try { if ((await fetch(base)).ok) break } catch { /* not yet */ } await Bun.sleep(100) }
  }
  const bad: string[] = []
  const browser = await chromium.launch({ executablePath: chrome(), args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`, '--autoplay-policy=no-user-gesture-required'] })
  try {
    for (const [name, w, h] of [['desktop', 1440, 900], ['phone', 390, 844], ['ipad', 1376, 1032]] as const) {
      try { await scene(browser, base, name, w, h, bad) } catch (e) {
        bad.push(`${name}: ${(e as Error).message.split('\n').slice(0, 4).join(' ')}`)
        for (const c of browser.contexts()) { for (const p of c.pages()) if (shots) await p.screenshot({ path: join(shots, `${name}-stuck.png`) }).catch(() => undefined); await c.close() }
      }
    }
  } finally { await browser.close(); server?.kill(); rmSync(tmp, { recursive: true, force: true }) }
  console.log(`alignment call check: ${bad.length ? `${bad.length} wrong` : 'all right'}`)
  for (const b of bad) console.log(`  ${b}`)
  if (bad.length) process.exit(1)
}

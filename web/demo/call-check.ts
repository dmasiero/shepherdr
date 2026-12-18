// The Alignment Call, start to saved, in a headless Chrome with a fake microphone, at a phone's and a desktop's size. It
// fails when the recording isn't on the device as you talk, doesn't survive a reload or a failed transcription, stays
// there after its words are saved, when a screen runs out of its width, or when the call doesn't end in the memory.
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

async function scene(browser: Browser, base: string, name: string, w: number, h: number, bad: string[]) {
  const phone = w < 600
  const no = (what: string) => bad.push(`${name}: ${what}`)
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, hasTouch: phone, isMobile: phone, permissions: ['microphone'], colorScheme: 'dark' })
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
  await mc.getByText('How do you want the recap?').waitFor()
  await look('4-reading')
  await btn('Answer and wrap up').waitFor({ timeout: 30_000 })
  const k3 = await kept(page)
  if (k3.sound || k3.calls.length) no(`its words are saved and the sound is still on the device (${k3.sound})`)
  await mc.locator('.mcsay .now').waitFor()
  await page.waitForTimeout(1500)
  await look('5-recap-spoken')
  await btn('Read it instead').click()
  await look('5-recap-written')
  await btn('Answer and wrap up').click()
  await mc.locator('textarea').waitFor()
  await look('6-wrap-up')
  await mc.locator('textarea').fill('The photos are their own focus')
  if (phone) await btn('Send').click()
  else await mc.locator('textarea').press('Enter')
  await mc.locator('.mcfo').filter({ hasText: 'Recipe photos' }).waitFor()
  await btn(/^Move up/).nth(1).click()
  await page.waitForTimeout(400)
  const order = await mc.locator('.mcfo .n').allTextContents()
  await look('7-wrap-up-answered')
  // the voice wrap-up
  await btn('Talk').click()
  await mc.locator('.mcline').waitFor()
  if (real) await mc.locator('.b.mine').nth(1).waitFor()
  await page.waitForTimeout(700)
  await look('8-wrap-up-by-voice')
  await btn('End call').click()
  await mc.getByText('Saved to Momentum’s memory').waitFor({ timeout: 30_000 })
  const saved = await mc.locator('.mccard').first().locator('.mcfo .n').allTextContents()
  if (!real && saved.join('|') !== order.join('|')) no(`saved ${saved.join(', ')}, not the order on screen ${order.join(', ')}`)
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
    for (const [name, w, h] of [['desktop', 1440, 900], ['phone', 390, 844]] as const) {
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

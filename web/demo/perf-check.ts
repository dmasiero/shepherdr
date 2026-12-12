// fork: (Typing in the chat box burns CPU) what each letter typed in the chat box costs the page, on the demo's
// heaviest day (?case=heavy: a ~500-message chat with pictures, clips and PDFs, ~150 tasks and ~670 pages).
// Run with a built app: bun run build && bun web/demo/perf-check.ts [demo URL] [--width 2560 --height 1440]
//   [--keys 200] [--gap 100] [--trace <file.json>] [--extension <unpacked folder>] [--max-ms <per key>]
// It types at a person's pace through CDP (one key event per letter, as a keyboard sends them) and reports the
// main thread's time per key, long tasks, layouts and style recalcs, and how many elements each layout touched.
// --max-ms fails the run when a key costs more than that on average; --guard fails it on what makes typing cost the
// whole page, the same on any machine (CI runs it); --idle waits the same time with nothing typed.
// --tiles SHOP-14,NOTES-6,EV-13 opens those tasks side by side (Task tiles on desktop); --in-tile types in the first one's
// box instead of the space's.
import { chromium } from 'playwright-core'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chrome } from './tap-check.ts'

const arg = (name: string, d?: string) => {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 ? process.argv[i + 1] : d
}
const url = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : null
const width = Number(arg('width', '2560')), height = Number(arg('height', '1440'))
const keys = Number(arg('keys', '200')), gap = Number(arg('gap', '100'))
const ext = arg('extension')
// --idle: the same wait with nothing typed, the page's own cost at rest to compare with
const idle = process.argv.includes('--idle')
const tiles = arg('tiles')
const sel = process.argv.includes('--in-tile') ? '.ttile textarea[name="message"]' : 'textarea[name="message"]'

const demo = url ? null : await startDemo()
const base = url ?? demo!.url
async function startDemo() {
  const probe = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() })
  const port = probe.port
  probe.stop(true)
  const server = Bun.spawn(['bun', new URL('./serve.ts', import.meta.url).pathname, String(port)], { stdout: 'ignore', stderr: 'inherit' })
  const u = `http://127.0.0.1:${port}/`
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(u)).ok) return { server, url: u } } catch { /* still starting */ }
    await Bun.sleep(100)
  }
  server.kill()
  throw new Error('The built demo did not start')
}

const profile = mkdtempSync(join(tmpdir(), 'perf-check-'))
// an unpacked extension (the app window's own), loaded over CDP: branded Chrome ignores --load-extension
const extArgs = ext ? ['--enable-unsafe-extension-debugging'] : []
const ctx = await chromium.launchPersistentContext(profile, {
  executablePath: chrome(), headless: true, viewport: { width, height },
  args: ['--headless=new', '--use-mock-keychain', '--password-store=basic', ...extArgs], ignoreDefaultArgs: ext ? ['--disable-extensions'] : [],
})
if (ext) await (await ctx.browser()!.newBrowserCDPSession()).send('Extensions.loadUnpacked' as never, { path: ext } as never)
const page = ctx.pages()[0] ?? (await ctx.newPage())
const cdp = await ctx.newCDPSession(page)
try {
  await page.goto(`${base}?case=heavy&place=${encodeURIComponent('p:mac-mini:shop')}${tiles ? `&task=${tiles.split(',')[0]}&tiles=${tiles}` : ''}`)
  const box = page.locator(sel).first()
  await box.waitFor()
  await page.waitForFunction(() => document.querySelectorAll('[data-msg]').length > 400, null, { timeout: 20_000 })
  // let pictures, clips and PDF previews load and settle
  await page.waitForTimeout(4000)
  const msgs = await page.evaluate(() => document.querySelectorAll('[data-msg]').length)
  // the extension's page script wraps window.open: loaded when it is no longer the browser's own
  const extOn = ext ? await page.evaluate(() => !/\[native code\]/.test(String(window.open))) : false
  await box.click()
  await page.waitForTimeout(500)

  await cdp.send('Performance.enable', { timeDomain: 'timeTicks' })
  await page.evaluate((sel) => {
    const w = window as unknown as { __long: number[] }
    w.__long = []
    new PerformanceObserver((l) => l.getEntries().forEach((e) => w.__long.push(e.duration))).observe({ type: 'longtask' })
    // the box's own text node rewritten (a controlled textarea's defaultValue): what made Chrome restyle on each key
    const t = document.querySelector(sel)!
    const m = window as unknown as { __boxText: number }
    m.__boxText = 0
    new MutationObserver((l) => void (m.__boxText += l.length)).observe(t, { childList: true, characterData: true, subtree: true })
  }, sel)
  const trace: unknown[] = []
  cdp.on('Tracing.dataCollected', (e: { value: unknown[] }) => void trace.push(...e.value))
  const done = new Promise<void>((r) => cdp.once('Tracing.tracingComplete', () => r()))
  await cdp.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'blink.user_timing', 'v8.execute', 'disabled-by-default-devtools.timeline.stack'] } })
  const metric = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m: { name: string; value: number }) => [m.name, m.value]))
  const m0 = await metric()
  const t0 = Date.now()
  const text = 'the quick brown fox jumps over the lazy dog and then checks the order summary on a small phone '
  for (let i = 0; i < keys; i++) {
    const ch = text[i % text.length]!
    const code = ch === ' ' ? 'Space' : `Key${ch.toUpperCase()}`
    if (!idle) await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', text: ch, unmodifiedText: ch, key: ch, code, windowsVirtualKeyCode: ch.toUpperCase().charCodeAt(0) })
    if (!idle) await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch, code, windowsVirtualKeyCode: ch.toUpperCase().charCodeAt(0) })
    await Bun.sleep(gap)
  }
  await page.waitForTimeout(1000)
  const wall = (Date.now() - t0) / 1000
  const m1 = await metric()
  await cdp.send('Tracing.end')
  await done
  const typed = await box.inputValue()
  const long = await page.evaluate(() => (window as unknown as { __long: number[] }).__long)
  const boxText = await page.evaluate(() => (window as unknown as { __boxText: number }).__boxText)
  // a layout after the box's text changes, against one after the message list changes, on this same machine: the
  // first must not cost what laying out every message does (it did while the list's min-height was a percentage)
  const ratio = await page.evaluate((sel) => {
    const t = document.querySelector(sel) as HTMLTextAreaElement
    const list = document.querySelector('.msgs') as HTMLElement
    const time = (f: (i: number) => void) => { let s = 0; for (let i = 0; i < 30; i++) { void document.body.offsetHeight; const a = performance.now(); f(i); void document.body.offsetHeight; s += performance.now() - a } return s / 30 }
    const was = t.value
    const box = time((i) => { t.value = was + 'x'.repeat(i % 2) })
    t.value = was
    const all = time((i) => { list.style.paddingTop = `${8 + (i % 2)}px` })
    list.style.paddingTop = ''
    return { box: +box.toFixed(3), list: +all.toFixed(3) }
  }, sel)
  const d = (k: string) => (m1[k] ?? 0) - (m0[k] ?? 0)
  // the renderer's main thread in the trace: each Layout's objects, each RunTask's time
  const ev = trace as { name: string; ph: string; dur?: number; tid: number; pid: number; args?: any }[]
  const main = ev.find((e) => e.name === 'thread_name' && e.args?.name === 'CrRendererMain')
  const onMain = ev.filter((e) => main && e.tid === main.tid && e.pid === main.pid)
  const layouts = onMain.filter((e) => e.name === 'Layout' && e.ph === 'X')
  const objs = layouts.map((e) => e.args?.beginData?.totalObjects ?? 0).filter(Boolean)
  const dirty = layouts.map((e) => e.args?.beginData?.dirtyObjects ?? 0).filter(Boolean)
  const styles = onMain.filter((e) => (e.name === 'UpdateLayoutTree' || e.name === 'RecalculateStyles') && e.ph === 'X')
  const elems = styles.map((e) => e.args?.elementCount ?? e.args?.beginData?.elementCount ?? 0)
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0)
  const avg = (a: number[]) => (a.length ? sum(a) / a.length : 0)
  const result = {
    viewport: `${width}x${height}`, tiles: await page.locator('.ttile').count(), messages: msgs, extension: ext ? (extOn ? 'loaded' : 'not loaded') : 'none', keys, typedOk: idle || typed.length === keys,
    perKeyMs: +((d('TaskDuration') * 1000) / keys).toFixed(2),
    scriptPerKeyMs: +((d('ScriptDuration') * 1000) / keys).toFixed(2),
    layoutPerKeyMs: +((d('LayoutDuration') * 1000) / keys).toFixed(2),
    stylePerKeyMs: +((d('RecalcStyleDuration') * 1000) / keys).toFixed(2),
    cpuPct: +((d('TaskDuration') / wall) * 100).toFixed(1),
    layouts: d('LayoutCount'), styleRecalcs: d('RecalcStyleCount'),
    longTasks: long.length, longestMs: +Math.max(0, ...long).toFixed(1),
    boxTextRewrites: boxText, layoutAfterBoxMs: ratio.box, layoutAfterListMs: ratio.list,
    avgLayoutObjects: Math.round(avg(objs)), avgDirtyObjects: Math.round(avg(dirty)), avgStyleElements: Math.round(avg(elems)),
  }
  console.log(JSON.stringify(result, null, 2))
  const out = arg('trace')
  if (out) writeFileSync(out, JSON.stringify({ traceEvents: trace }))
  const max = arg('max-ms')
  if (max && result.perKeyMs > Number(max)) throw new Error(`a key costs ${result.perKeyMs} ms of the main thread, over ${max} ms`)
  // --guard: what CI checks, the same on any machine: typing never rewrites the box's text node, and a layout after
  // the box changes costs a small part of laying out the whole message list
  if (process.argv.includes('--guard')) {
    if (!idle && boxText > 0) throw new Error(`the box's text was rewritten ${boxText} times while typing`)
    if (ratio.box * 4 > ratio.list) throw new Error(`a layout after a key costs ${ratio.box} ms, near laying out every message (${ratio.list} ms)`)
  }
  if (!result.typedOk) throw new Error(`typed ${typed.length} letters of ${keys}`)
  if (process.argv.includes('--show')) console.log(JSON.stringify(typed))
} finally {
  await ctx.close()
  demo?.server.kill()
}

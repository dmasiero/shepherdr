// fork: (Task pane broken on a fold) nothing in a chat sticks out sideways, however narrow its column; the pane beside
// the chat keeps a sensible width through folding and unfolding; an open task's title stays readable beside Next.
// scroll-check.ts runs it with its own demo (no CI step of its own). By itself, against a demo that is up:
//   bun web/demo/fold-check.ts http://127.0.0.1:7799/
import assert from 'node:assert/strict'
import { chromium, type Browser, type Page } from 'playwright-core'
import { chrome } from './tap-check.ts'
import type { Message } from '../shared/types.ts'

const shop = 'p:mac-mini:shop'
const task = 'SHOP-15'
/** an unfolded fold, the same one folded, a desktop */
export const OPEN = { width: 830, height: 860 }
export const SHUT = { width: 390, height: 860 }
const DESK = { width: 1280, height: 860 }

const LONG = '/repos/example/shop/commits/0123456789abcdef0123456789abcdef01234567/checkout/status'
const BRIEF = [
  '# Checkout alert repeats', '',
  'A task whose pull request is already merged stops nagging; when there is something to do, it is said once.', '',
  '## What we know', '',
  `- Seen twice (\`gh issue view 214 --repo example/${'shop-checkout-'.repeat(4)}web\`, read only).`,
  `- "<task title> is already merged, and <branch> has commits since": see web/plugins/checkout/${'very-long-folder-name/'.repeat(3)}button.tsx`,
  `- ${LONG}`, '',
  '```sh', `curl -s https://shop.example.com${LONG}?with=every&field=there&is=1 | jq '.state, .total_count' | sort | uniq -c`, '```', '',
  '| File | What | Owner | When |', '| --- | --- | --- | --- |', '| checkout.css | the button spans the whole width | shop | today |',
].join('\n')
const SCREEN = `Codex is waiting for an answer\nEnvironment: local\n\nReason: May I check the latest commit before the release?\n\n$ tea api ${LONG} | jq '{state,total_count}'; git ls-remote origin refs/heads/main`
export const NARROW: Message[] = [
  { id: 'fold-brief', who: 'you', text: BRIEF, taskBrief: { title: 'Checkout alert repeats', text: BRIEF, settings: [`Proof: ${LONG}`, 'Review: off'], from: 'Assistant', state: 'read' } },
  { id: 'fold-you', who: 'you', text: BRIEF },
  { id: 'fold-agent', who: 'agent', text: BRIEF },
  { id: 'ask:fold', who: 'agent', question: { id: 'fold', title: 'Codex is waiting for an answer', kind: 'Question', to: '', press: true, terminal: true, screen: SCREEN, choices: [{ label: 'Yes, proceed (y)' }, { label: `Yes, and don't ask again for commands that start with \`tea api ${LONG}\` (p)` }, { label: 'No, and tell Codex what to do differently (esc)' }] } },
  { id: 'ask:fold-cmd', who: 'agent', question: { id: 'fold-cmd', title: 'Run this command?', kind: 'Question', to: '', command: `tea api ${LONG}`, choices: [{ label: 'Allow once' }, { label: `Always allow ${LONG}` }, { label: 'Deny' }] } },
]

/** the demo's chats with NARROW's messages in them */
export async function narrowChats(page: Page) {
  await page.routeWebSocket('**/api/ws', (ws) => {
    const demo = ws.connectToServer()
    demo.onMessage((data) => {
      const m = JSON.parse(String(data))
      if (m.type === 'chat' && [shop, `${task}/worker`].includes(m.chat.key)) ws.send(JSON.stringify({ ...m, chat: { ...m.chat, messages: NARROW, earlier: false, top: true } }))
      else ws.send(data)
    })
  })
}

export const frames = (page: Page) => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))

/** what sticks out sideways in every chat on screen: the list itself, or words and buttons past their bubble or card
 *  (a table or code block that scrolls in its own box may hold more than it shows) */
export const sticksOut = (page: Page) => page.evaluate(() => {
  const out: string[] = []
  for (const sc of document.querySelectorAll<HTMLElement>('.scroll:has(>.msgs)')) {
    if (!sc.clientWidth) continue
    const name = sc.closest('.pane') ? 'pane' : 'chat'
    if (sc.scrollWidth > sc.clientWidth) out.push(`${name} list is ${sc.scrollWidth - sc.clientWidth}px wider than its ${sc.clientWidth}px column`)
    for (const box of sc.querySelectorAll<HTMLElement>('.msgs .b, .msgs .card')) {
      const b = box.getBoundingClientRect()
      for (const el of box.querySelectorAll<HTMLElement>('*')) {
        let p = el.parentElement
        while (p && p !== box && !/(auto|scroll)/.test(getComputedStyle(p).overflowX)) p = p.parentElement
        if (p !== box) continue
        const r = el.getBoundingClientRect()
        if (r.width && (r.right > b.right + 1 || r.left < b.left - 1)) out.push(`${name} ${box.dataset.msg ?? box.dataset.card}: ${el.tagName.toLowerCase()}.${el.className} is ${Math.round(Math.max(r.right - b.right, b.left - r.left))}px past its edge`)
      }
    }
  }
  return out
})

const paneWidth = (page: Page) => page.locator('.shell > .pane').evaluate((el) => Math.round(el.getBoundingClientRect().width))
const kept = (page: Page) => page.evaluate(() => localStorage.getItem('shepherdr.sizes'))

/** a page with a task open in its pane, its brief unfolded, `sizes` as this device remembers them */
export async function openTask(browser: Browser, base: string, viewport: { width: number; height: number }, touch: boolean, sizes: Record<string, number> = {}) {
  const page = await browser.newPage({ viewport, hasTouch: touch, isMobile: touch, colorScheme: 'dark' })
  page.setDefaultTimeout(8000)
  await page.addInitScript((s) => { if (!localStorage.getItem('shepherdr.sizes')) localStorage.setItem('shepherdr.sizes', s) }, JSON.stringify(sizes))
  await narrowChats(page)
  await page.goto(`${base}?place=${encodeURIComponent(shop)}&task=${task}`)
  const brief = page.locator('.pane .b.brief')
  await brief.waitFor()
  await brief.getByRole('button', { name: 'Show all' }).click()
  await brief.getByRole('button', { name: 'Settings' }).click()
  await frames(page)
  return page
}

export async function foldChecks(browser: Browser, base: string) {
  const bad: string[] = []
  const check = (ok: boolean, why: string) => { if (!ok) bad.push(why) }
  const inside = async (page: Page, where: string) => { for (const s of await sticksOut(page)) bad.push(`${where}: ${s}`) }

  // the open task's title and its status words beside Next, each wide enough to read
  const readable = async (page: Page, where: string) => {
    await page.locator('.pane .hd .nextw').waitFor()
    const [title, status] = await page.locator('.pane .hd .ttl').evaluate((el) => [el.clientWidth, Math.round(el.querySelector('.hline > span:nth-of-type(2)')!.getBoundingClientRect().width)])
    check(title! >= 96 && status! >= 64, `${where}: the task's title has ${title}px, its status ${status}px`)
  }

  for (const touch of [false, true]) {
    for (const pane of [280, 320, 360, 400, 470]) {
      const page = await openTask(browser, base, DESK, touch, { pane })
      const where = `${touch ? 'touch' : 'desktop'}, ${pane}px pane`
      check((await paneWidth(page)) === pane, `${where}: the pane is ${await paneWidth(page)}px`)
      await inside(page, where)
      await readable(page, where)
      await page.close()
    }
  }

  // the remembered desktop width, fitted to what is on screen: the chat keeps 360 px, and the list counts only where it
  // shows (beside an open pane it is hidden under 1024 px)
  const page = await openTask(browser, base, OPEN, true, { pane: 600 })
  const was = await kept(page)
  for (const [size, want] of [[OPEN, 470], [SHUT, 390], [OPEN, 470], [{ width: 860, height: 830 }, 500], [OPEN, 470], [DESK, 600], [OPEN, 470]] as const) {
    await page.setViewportSize(size)
    await frames(page)
    const w = await paneWidth(page)
    check(w === want, `${size.width}px wide screen: the pane is ${w}px, not ${want}px`)
    await inside(page, `${size.width}px wide screen`)
    await readable(page, `${size.width}px wide screen`)
    check((await kept(page)) === was, `${size.width}px wide screen: the remembered sizes changed to ${await kept(page)}`)
  }
  await page.close()
  assert.deepEqual(bad, [], 'chats and panes fit a fold')
  console.log('fold: chats stay inside their column at every width, the pane keeps its width through fold and unfold')
}

if (import.meta.main) {
  const browser = await chromium.launch({ executablePath: chrome() })
  try { await foldChecks(browser, process.argv[2] ?? 'http://127.0.0.1:7799/') } finally { await browser.close() }
}

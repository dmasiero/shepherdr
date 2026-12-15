// fork: One box for the tiles, in a real page: every message lands in the chat the box named, and nothing but the person
// changes who that is while there are words in it. Every send the page makes is read off the wire.
// Run with a built app: bun run build && bun web/demo/serve.ts 7799 & then
//   bun web/demo/onebox-check.ts http://127.0.0.1:7799/ [a demo of a build without it, to compare one task, 830 and 390 px]
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Page } from 'playwright-core'
import { chrome } from './tap-check.ts'

const base = process.argv[2] ?? 'http://127.0.0.1:7799/', old = process.argv[3]
const SHOP = 'p:mac-mini:shop', A = 'SHOP-14', B = 'NOTES-6', C = 'EV-13', D = 'SHOP-12'
const chat = (id: string) => `${id}/worker`
const browser = await chromium.launch({ executablePath: chrome(), headless: true, args: ['--headless=new', '--use-mock-keychain', '--password-store=basic'] })

const sent: { chat: string; text: string }[] = []
async function open(tiles: string[], o: { url?: string; size?: [number, number]; touch?: boolean; at?: string; off?: boolean } = {}): Promise<Page> {
  const [width, height] = o.size ?? [2560, 1440]
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: o.touch, isMobile: o.touch, colorScheme: 'dark' })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => { throw e })
  page.on('request', (r) => {
    if (!r.url().endsWith('/api/action')) return
    const b = r.postDataJSON() as { type: string; chat: string; text?: string; other?: string }
    if (b.type === 'send' || b.type === 'answer') sent.push({ chat: b.chat, text: b.text ?? b.other ?? '' })
  })
  // switched off in Settings › Plugins, as the service tells the page when it starts (the demo forgets a switch on each
  // load, and would have the page start again over the difference)
  if (o.off) {
    await page.addInitScript(() => Object.defineProperty(window, 'shepherdrOff', { get: () => undefined, set: () => undefined }))
    await page.route('**/api/me', (r) => r.fulfill({ json: { login: 'sam', off: ['onebox'] } }))
  }
  const q = new URLSearchParams({ place: o.at ?? SHOP, ...(tiles.length ? { task: tiles[0]!, pane: 'tasks' } : {}), ...(tiles.length > 1 ? { tiles: tiles.join(',') } : {}) })
  await page.goto(`${o.url ?? base}?${q}`)
  await page.waitForSelector(o.size && o.size[0] < 600 ? '.pane' : '.col.chat>.foot textarea')
  await page.waitForTimeout(700)
  return page
}
const now = (page: Page) => page.evaluate(() => ({
  to: document.querySelector('.ob-c.on .ob-n')?.textContent ?? null,
  send: document.querySelector('.ob-to .ob-n')?.textContent ?? null,
  box: document.querySelector<HTMLTextAreaElement>('.col.chat>.foot textarea[data-box]')?.dataset.box ?? null,
  words: document.querySelector<HTMLTextAreaElement>('.col.chat>.foot textarea')?.value ?? null,
  mark: document.querySelector<HTMLElement>('.ttile.to')?.dataset.tile ?? null,
  ring: document.querySelector<HTMLElement>('.ttile.on')?.dataset.tile ?? null,
  tiles: [...document.querySelectorAll<HTMLElement>('.ttile')].map((t) => t.dataset.tile),
  tileBoxes: document.querySelectorAll('.ttile textarea[data-box]').length,
  inBox: !!document.activeElement?.closest('.col.chat>.foot'),
  drafts: [...document.querySelectorAll('.ob-c:has(.ob-d) .ob-n')].map((n) => n.textContent),
  note: document.querySelector('.ob .ob-note')?.textContent ?? null,
}))
const tile = (page: Page, id: string) => page.locator(`.ttile[data-tile="${id}"]`)
const chip = (page: Page, name: string) => page.locator('.ob-c', { hasText: name })
const is = async (page: Page, want: Partial<Awaited<ReturnType<typeof now>>>, why: string) => {
  await page.waitForTimeout(120)
  const s = await now(page)
  for (const [k, v] of Object.entries(want)) assert.deepEqual(s[k as keyof typeof s], v, `${why}: ${k} is ${JSON.stringify(s[k as keyof typeof s])}, not ${JSON.stringify(v)}\n${JSON.stringify(s)}`)
}
const last = (chat: string, text: string, why: string) => assert.deepEqual(sent.at(-1), { chat, text }, why)
const check = async (name: string, run: () => Promise<void>) => { await run(); console.log(`ok  ${name}`) }
const NAME = { [A]: 'Switch payment provider', [B]: 'Reply to a refund request', [C]: '', [D]: 'Faster product search' } as Record<string, string>
/** fork: (Suggested replies in tiles) the bubbles drawn in each tile, and over the one box */
const bubbles = (page: Page) => page.evaluate(() => ({
  tiles: Object.fromEntries([...document.querySelectorAll<HTMLElement>('.ttile')].map((t) => [t.dataset.tile, [...t.querySelectorAll('.sugs .sug')].map((b) => b.textContent)])),
  middle: [...document.querySelectorAll('.col.chat>.foot .sugs .sug')].map((b) => b.textContent),
}))
const bubble = (page: Page, id: string, text: string) => tile(page, id).locator('.sugs .sug', { hasText: text })

// first, on fresh demos: the messages sent below would be the difference
if (old) {
  const same = async (name: string, tiles: string[], size: [number, number], touch: boolean, off = false) => {
    await check(`${name}: the same page as without it`, async () => {
      const html: string[] = [], shots: Buffer[] = []
      for (const url of [base, old]) {
        const page = await open(tiles, { url, size, touch, off })
        await page.addStyleTag({ content: '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}' })
        await page.waitForTimeout(600)
        html.push(await page.evaluate(() => document.querySelector('.shell')!.outerHTML.replace(/blob:[^"]+/g, '').replace(/id="[^"]*"/g, '')))
        shots.push(await page.screenshot({ path: process.env.SHOTS ? join(process.env.SHOTS, `${name.replace(/\W+/g, '-')}-${url === base ? 'after' : 'before'}.png`) : undefined }))
        await page.context().close()
      }
      const at = html[0]!.split('').findIndex((c, i) => c !== html[1]![i])
      assert.ok(html[0] === html[1], `the page differs at: ${html[0]!.slice(at - 60, at + 120)}\n  without it: ${html[1]!.slice(at - 60, at + 120)}`)
      console.log(`    pixels ${shots[0]!.equals(shots[1]!) ? 'identical' : 'DIFFER (see the shots)'}`)
    })
  }
  await same('one task', [A], [2560, 1440], false)
  await same('switched off, two tiles', [A, B], [2560, 1440], false, true)
  await same('830 px touch', [A, B], [830, 900], true)
  await same('a wide touch screen', [A, B], [1500, 950], true)
  await same('390 px', [A], [390, 844], true)
}

// fork: (Suggested replies in tiles) first, while the demo's two tasks still have their bubbles
await check('a held bubble in a tile goes in the one box, that task chosen, nothing sent', async () => {
  const page = await open([A, D])
  const n = sent.length
  const b = await bubble(page, D, 'Show me the diff').boundingBox()
  await page.mouse.move(b!.x + b!.width / 2, b!.y + b!.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(700)
  await page.mouse.up()
  await is(page, { to: NAME[D], send: NAME[D], box: chat(D), mark: D, words: 'Show me the diff', inBox: true }, 'held')
  assert.equal(sent.length, n, 'nothing sent')
  // emptied again, so the next check finds the set unused
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Backspace')
  await is(page, { words: '' }, 'emptied')
  await page.context().close()
})

await check('suggested replies in tiles: each tile shows its own, a tap sends exactly that one to that task, whoever the box writes to', async () => {
  const page = await open([A, D])
  const shop = (await bubbles(page)).middle
  assert.ok(shop.length, 'the space’s chat has bubbles over the box')
  assert.deepEqual(await bubbles(page), { tiles: { [A]: ['Go with Stripe', 'Compare the fees again'], [D]: ['Looks good, merge it', 'Show me the diff', 'status?'] }, middle: shop }, 'each its own')
  // the box writes to the first task with words in it; a bubble in the other tile goes to the other task, alone
  await chip(page, NAME[A]!).click()
  await is(page, { to: NAME[A], box: chat(A) }, 'the first task picked')
  assert.deepEqual((await bubbles(page)).middle, [], 'the chosen task’s bubbles show once, in its tile')
  assert.deepEqual((await bubbles(page)).tiles[A], ['Go with Stripe', 'Compare the fees again'], 'still in its tile')
  await page.keyboard.type('a half-written note')
  const n = sent.length
  await bubble(page, D, 'Show me the diff').click()
  await page.waitForTimeout(400)
  assert.equal(sent.length, n + 1, 'one message')
  last(chat(D), 'Show me the diff', 'the tapped tile’s task, exactly its text')
  await chip(page, NAME[A]!).click()
  await is(page, { to: NAME[A], words: 'a half-written note' }, 'the other’s draft untouched')
  // a tap in the chosen tile: to that task, its draft stays in the box
  await bubble(page, A, 'Compare the fees again').click()
  await page.waitForTimeout(400)
  assert.equal(sent.length, n + 2, 'one message more')
  last(chat(A), 'Compare the fees again', 'the chosen tile’s task')
  await is(page, { to: NAME[A], words: 'a half-written note' }, 'its draft stays')
  // the box on the space's chat: a tile's bubble still goes to its task, the space's bubble to the space
  await chip(page, 'shop').click()
  await page.locator('.col.chat>.foot .sugs .sug').first().click()
  await page.waitForTimeout(400)
  last(SHOP, shop[0]!, 'the space’s bubble to the space')
  assert.equal(sent.filter((s) => s.chat === chat(D)).length, 1, 'a used set is gone')
  assert.deepEqual((await bubbles(page)).tiles[D] ?? [], [], 'the tapped tile’s set is used up')
  await page.context().close()
})

await check('two tiles: no box in them, the one box is the space’s; each message lands where the box said', async () => {
  const page = await open([A, B])
  await is(page, { to: 'shop', send: 'shop', box: SHOP, tileBoxes: 0, mark: null }, 'as it loads')
  await chip(page, NAME[A]!).click()
  await is(page, { to: NAME[A], send: NAME[A], box: chat(A), mark: A, ring: A, inBox: true }, 'a name clicked')
  await page.keyboard.type('Go with Stripe, please')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(300)
  last(chat(A), 'Go with Stripe, please', 'the first task')
  // a click into the other tile, on its words
  await tile(page, B).locator('.msgs').click({ position: { x: 300, y: 900 } })
  await is(page, { to: NAME[B], box: chat(B), mark: B, ring: B, inBox: true, words: '' }, 'a click into a tile')
  // its agent asks a question: the words are its answer, as from its own box
  await page.keyboard.type('Say sorry once more')
  await page.locator('.col.chat>.foot [aria-label="Send"]').click()
  await page.waitForTimeout(300)
  last(chat(B), 'Say sorry once more', 'the second task, by Send')
  await page.mouse.click(1170, 1000)
  await is(page, { to: 'shop', box: SHOP, mark: null, inBox: true }, 'a click into the space’s chat')
  await page.keyboard.type('How is it going?')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(300)
  last(SHOP, 'How is it going?', 'the space')
  await page.context().close()
})

await check('each keeps its own draft', async () => {
  const page = await open([A, B])
  await chip(page, NAME[A]!).click()
  await page.keyboard.type('for A')
  await chip(page, NAME[B]!).click()
  await is(page, { words: '', drafts: [NAME[A]!] }, 'the other is empty')
  await page.keyboard.type('for B')
  await chip(page, 'shop').click()
  await is(page, { words: '', drafts: [NAME[A]!, NAME[B]!] }, 'the space is empty')
  await chip(page, NAME[A]!).click()
  await is(page, { words: 'for A', drafts: [NAME[B]!] }, 'back with its words')
  await page.context().close()
})

await check('with words in it: its tile closing, Next waiting and one left never change who gets them', async () => {
  const page = await open([A, B])
  await chip(page, NAME[A]!).click()
  await page.keyboard.type('half a thou')
  await tile(page, A).getByLabel('Close').click()
  await is(page, { tiles: [B], to: NAME[A], send: NAME[A], box: chat(A), words: 'half a thou', tileBoxes: 1, mark: null, inBox: true }, 'its tile closed, one left')
  assert.match((await now(page)).note ?? '', /chat is closed/)
  await page.screenshot({ path: process.env.SHOTS ? join(process.env.SHOTS, 'closed-with-draft.png') : join(mkdtempSync(join(tmpdir(), 'onebox-')), 'x.png') })
  await page.getByRole('button', { name: 'Show it' }).click()
  await is(page, { tiles: [B, A], to: NAME[A], mark: A, words: 'half a thou', inBox: true, note: null }, 'shown again')
  await page.keyboard.type('ght')
  await page.keyboard.press('Escape')
  await is(page, { inBox: false, to: NAME[A] }, 'Escape leaves the box')
  await page.keyboard.press('n')
  const after = await now(page)
  assert.ok(!after.tiles.includes(A), `N took its place: ${after.tiles}`)
  await is(page, { to: NAME[A], box: chat(A), words: 'half a thought' }, 'Next waiting')
  await page.keyboard.press('r')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(300)
  last(chat(A), 'half a thought', 'to the one it was written for')
  await page.context().close()
})

await check('the cursor in an empty box, its tile closing: no change until the cursor leaves', async () => {
  const page = await open([A, B, C])
  await chip(page, NAME[A]!).click()
  // closed without a click (a script here; a task ending does it too)
  await page.evaluate((id) => document.querySelector<HTMLElement>(`.ttile[data-tile="${id}"] [aria-label="Close"]`)!.click(), A)
  await is(page, { tiles: [B, C], to: NAME[A], inBox: true }, 'still in the box')
  await page.keyboard.press('Escape')
  await is(page, { to: 'shop', box: SHOP }, 'left')
  await page.context().close()
})

await check('[ and ] step through the space’s chat and the tiles, and can be pressed again', async () => {
  const page = await open([A, B])
  await page.keyboard.press('Escape')
  for (const [k, to] of [[']', NAME[A]], [']', NAME[B]], [']', NAME[B]], ['[', NAME[A]], ['[', 'shop'], ['[', 'shop']] as const) {
    await page.keyboard.press(k)
    await is(page, { to, inBox: false, words: '' }, k)
  }
  await page.keyboard.press(']')
  await page.keyboard.press('r')
  await is(page, { to: NAME[A], inBox: true }, 'R writes to it')
  await page.context().close()
})

await check('an empty box follows Next waiting, the keys and a task opened beside; a draft for the space holds it', async () => {
  const page = await open([A, B])
  await chip(page, NAME[A]!).click()
  await page.keyboard.press('Escape')
  await page.keyboard.press('n')
  const s = await now(page)
  assert.equal(s.mark, s.ring)
  assert.equal(s.box, chat(s.ring!))
  await chip(page, 'shop').click()
  await page.keyboard.type('for the space')
  await page.keyboard.press('Escape')
  await page.keyboard.press('n')
  await is(page, { to: 'shop', send: 'shop', box: SHOP, words: 'for the space' }, 'held, though Next went to another space')
  await page.keyboard.press('r')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(300)
  last(SHOP, 'for the space', 'to the space it was written for')
  await page.context().close()
})

await check('the Alt keys, typed in the box: words stay with their chat through Alt+N, an empty box goes along, Alt+] picks', async () => {
  const page = await open([A, B])
  await chip(page, NAME[A]!).click()
  await page.keyboard.type('mid sen')
  await page.keyboard.press('Alt+n')
  const s = await now(page)
  assert.ok(!s.tiles.includes(A), `Alt+N took its place: ${s.tiles}`)
  await page.keyboard.type('tence')
  await is(page, { to: NAME[A], send: NAME[A], box: chat(A), words: 'mid sentence', inBox: true }, 'Alt+N with words')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(300)
  last(chat(A), 'mid sentence', 'to the one it was written for')
  await page.keyboard.press('Alt+n')
  const n = await now(page)
  assert.deepEqual([n.box, n.mark, n.inBox, n.words], [chat(n.ring!), n.ring, true, ''], 'an empty box goes along')
  await page.keyboard.type('for this one')
  const from = (await now(page)).box!
  await page.keyboard.press(n.ring === n.tiles[0] ? 'Alt+]' : 'Alt+[')
  await page.waitForTimeout(150)
  const m = await now(page)
  assert.ok(m.box !== from && m.inBox && m.words === '' && m.mark === m.ring, `the key picks: ${JSON.stringify(m)}`)
  await page.context().close()
})

await check('down to one task with nothing written: each its own box, as without this', async () => {
  const page = await open([A, B])
  await chip(page, NAME[A]!).click()
  await tile(page, A).getByLabel('Close').click()
  await is(page, { to: null, send: null, box: SHOP, tileBoxes: 1 }, 'one left')
  await page.context().close()
})

await check('a maximized task: its own box in the middle, the others theirs', async () => {
  const page = await open([A, B])
  await tile(page, A).getByLabel('Maximize').click()
  await is(page, { to: null, box: chat(A), tileBoxes: 1 }, 'maximized')
  await page.context().close()
})

await check('a click on a card’s button answers there and is no message', async () => {
  const page = await open([A, B])
  await tile(page, B).getByRole('button', { name: 'Other…' }).click()
  await is(page, { to: NAME[B], inBox: false }, 'a card')
  await page.context().close()
})

await browser.close()
console.log('one box: all ok')

// fork: (Pick several photos at once) many big pictures at once: they stay in the order picked, and only a few go up at a time, so the
// ones waiting don't spend their time limit in line; one the server refuses lets the next go
import { afterEach, expect, test } from 'bun:test'
import { getState } from './kernel.ts'
import { attach, UPLOADS_AT_ONCE } from './send.ts'

const real = globalThis.fetch
afterEach(() => void (globalThis.fetch = real))
const tick = () => new Promise((r) => setTimeout(r, 0))

test('twelve pictures of 10 MB: in order, a few at a time, all up but the refused one', async () => {
  let now = 0
  let most = 0
  const waiting: (() => void)[] = []
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    const name = ((init.body as FormData).get('file') as File).name
    most = Math.max(most, ++now)
    await new Promise<void>((go) => waiting.push(go))
    now--
    return name === 'p2.heic' ? Response.json({ error: 'No.' }, { status: 400 }) : Response.json({ path: `/up/${name}` })
  }) as unknown as typeof fetch
  const pics = Array.from({ length: 12 }, (_, i) => new File([new Uint8Array(10 * 1024 * 1024)], `p${i}.heic`, { type: 'image/heic' }))
  attach('p:many', 'p:many', pics)
  const box = () => getState().ui.files['p:many']!
  expect(box().map((f) => f.name)).toEqual(pics.map((p) => p.name))
  for (let i = 0; i < 200 && box().some((f) => !f.path && !f.failed); i++) {
    await tick()
    // the last one in finishes first: the order of the box must not follow the uploads'
    waiting.pop()?.()
  }
  expect(most).toBe(UPLOADS_AT_ONCE)
  expect(box().map((f) => f.path ?? f.failed)).toEqual(pics.map((p, i) => (i === 2 ? 'No.' : `/up/${p.name}`)))
})

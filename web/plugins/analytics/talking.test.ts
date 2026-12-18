// fork: (Shepherdr review, part two) someone talking, hands off, is not away: the plugin's own page events, with the clock and the timers here
import { expect, test } from 'bun:test'
import { registry, setUI } from '@client/kernel.ts'
import { keepAwake } from '@client/awake.ts'
import plugin from './client.tsx'

const MIN = 60_000
test('a long talk without a touch says "still here" all along; nobody talking says nothing', async () => {
  const g = globalThis as any
  const was = { window: g.window, document: g.document, fetch: g.fetch, setInterval: g.setInterval, now: Date.now }
  let now = 10_000_000
  const every: { f: () => void; ms: number; next: number }[] = [], seen: number[] = []
  const pass = (ms: number) => { for (const end = now + ms; now < end;) { now += 1000; for (const t of every) if (now >= t.next) { t.next = now + t.ms; t.f() } } }
  try {
    g.window = { addEventListener() {} }
    g.document = { visibilityState: 'visible' }
    g.fetch = async (_: string, i?: RequestInit) => { if (String(i?.body).includes('app.seen')) seen.push(now); return Response.json({ ok: true }) }
    g.setInterval = (f: () => void, ms: number) => { every.push({ f, ms, next: now + ms }); return 0 }
    Date.now = () => now
    plugin.setup(registry)
    g.window = was.window
    pass(30 * MIN)
    expect(seen).toEqual([])
    const from = now, done = keepAwake() // what the Alignment Call holds while it records
    pass(40 * MIN)
    done()
    const gaps = [from, ...seen, now].map((t, i, l) => (i ? t - l[i - 1]! : 0))
    expect(Math.max(...gaps)).toBeLessThan(15 * MIN) // the shortest "away"
    seen.length = 0
    pass(30 * MIN)
    expect(seen).toEqual([])
    setUI({ call: true })
    pass(20 * MIN)
    expect(seen.length).toBeGreaterThan(2)
    g.document.visibilityState = 'hidden'
    seen.length = 0
    pass(20 * MIN)
    expect(seen).toEqual([])
  } finally {
    setUI({ call: false })
    for (const k of ['window', 'document', 'fetch', 'setInterval'] as const) if (was[k] === undefined) delete g[k]; else g[k] = was[k]
    Date.now = was.now
  }
})

// fork: (Dialog behind Momentum) "Remove this line?" opened behind Momentum's window: a plugin's window was drawn after the
// dialogs. In the page, later is on top: the shell draws a window first, then Settings and Search, then the dialogs.
import { afterEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Snapshot } from '@shared/types.ts'
import memory from '@plugins/momentum-memory/client.tsx'
import call from '@plugins/momentum-call/client.tsx'
import { App } from './App.tsx'
import { getState, registry, setUI, type Registry } from './kernel.ts'
import { closeAll, confirm, openMenu } from './overlay.tsx'

const place = { id: 'home', name: 'home', machine: 'mini', level: 0, status: 'idle', mode: 'regular', chat: 'home', home: true }
const snap = { name: '', host: 'mini', user: '', everything: 'home', places: [place], machines: [], tasks: [], sections: [], artifacts: [], schedules: [] } as unknown as Snapshot

const was = { snap: getState().snap, phone: getState().ui.phone, at: getState().ui.at }
const lists = Object.entries(registry).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, [...(v as unknown[])]] as const)
afterEach(() => {
  closeAll()
  Object.assign(getState(), { snap: was.snap })
  setUI({ momentum: null, mcall: false, search: false, phone: was.phone, at: was.at })
  for (const [k, v] of lists) (registry as unknown as Record<string, unknown[]>)[k] = [...v]
})

/** the page with one plugin's places filled and this on screen */
function draw(plugin: { setup(r: Registry): void }, ui: Parameters<typeof setUI>[0]) {
  for (const k of ['windows', 'overlays', 'header', 'aboveBox', 'commands'] as const) (registry as unknown as Record<string, unknown[]>)[k] = []
  plugin.setup(registry)
  Object.assign(getState(), { snap })
  setUI({ at: 'home', ...(ui as object) })
  return () => renderToStaticMarkup(<App />)
}
const inOrder = (html: string, ...marks: string[]) => {
  const at = marks.map((m) => html.indexOf(m))
  expect(at).not.toContain(-1)
  expect(at).toEqual([...at].sort((a, b) => a - b))
}

for (const phone of [false, true])
  test(`a confirmation and a menu are drawn over Momentum's window, the toasts over both (${phone ? 'phone' : 'desktop'})`, () => {
    const html = draw(memory, { phone, momentum: { view: 'memory', run: null } })
    confirm({ title: 'Remove this line?', body: '', ok: 'Remove', run: () => {} })
    inOrder(html(), 'aria-label="Momentum"', 'aria-label="Remove this line?"', 'class="toasts"')
    closeAll()
    openMenu(null, [{ label: 'Move up' }], { label: 'Its menu' })
    inOrder(html(), 'aria-label="Momentum"', 'aria-label="Its menu"', 'class="toasts"')
  })

test("the call's whole screen on a phone is one of those windows, not an overlay", () => {
  draw(call, {})
  expect([registry.windows.length, registry.overlays.length]).toEqual([1, 0])
})

test("the Screen view's full screen lies under the dialogs' layer", () => {
  const z = (file: string, rule: string) => Number(readFileSync(new URL(file, import.meta.url), 'utf8').split('\n').find((l) => l.startsWith(rule))!.match(/z-index:(-?\d+)/)![1])
  expect(z('./styles.css', '.scrfull{')).toBeLessThan(z('./ds.css', '.layer{'))
})

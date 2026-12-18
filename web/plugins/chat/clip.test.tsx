// SHEP-345: + › Photos opens the phone's photo picker (an image-only file input; fork: several at once); a picture on the
// clipboard goes in as any paste does. The menu has no Paste image item.
import { expect, mock, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { pasted } from './paste.ts'

// the formatted words need a browser (DOMPurify): drawn as they are here; every other export stays the real one
const realMarkdown = await import('./markdown.tsx')
mock.module('./markdown.tsx', () => ({ ...realMarkdown, Markdown: ({ text }: { text: string }) => <div className="md">{text}</div>, toHtml: (t: string) => t, linked: (t: string) => t }))
const { AddButtons } = await import('./client.tsx')
const { ANY_FILE, appleTouch } = await import('./clip.ts')

test('a pasted screenshot (long-press, Paste) attaches as a picture', () => {
  const f = new File([new Uint8Array(4)], 'image.png', { type: 'image/png' })
  const dt = { files: [f] as unknown as FileList, types: ['Files'], getData: () => '' }
  const got = pasted(dt, new Date(2026, 10, 23, 10, 15, 0))
  expect(got.map((x) => x.name)).toEqual(['screenshot-2026-11-23-101500.png'])
})

test('no photo button: on a phone + is the only button, and its Photos opens an image-only picker that takes several', () => {
  const phone = renderToStaticMarkup(<AddButtons finger onFiles={() => undefined} />)
  expect(phone).not.toContain('Add photos')
  expect(phone.match(/<button/g)?.length).toBe(1)
  expect(phone).toContain('aria-label="Add"')
  // fork: (Pick several photos at once) + › Photos takes several; on Android that costs an Add tap
  expect(phone).toMatch(/<input type="file" accept="image\/\*" multiple="" hidden="" data-photo=""/)
  expect(phone).not.toContain('data-photos')
  // a desktop: + opens files straight away
  const desk = renderToStaticMarkup(<AddButtons finger={false} onFiles={() => undefined} />)
  expect(desk).toContain('aria-label="Add files"')
  expect(desk).not.toContain('accept=')
})

test('the plus menu is Photos then Files: no Paste image item, and no chip that reads the clipboard by itself', async () => {
  const src = await Bun.file(new URL('./client.tsx', import.meta.url)).text()
  expect(src).not.toContain('Paste image')
  expect(src).not.toContain('Paste copied picture')
  expect(src).not.toContain('clipboard.read')
  const menu = src.slice(src.indexOf('export function AddButtons'), src.indexOf("{ label: 'Add' }"))
  // fork: Scan's row is defined first and comes third, after Files (scan/)
  expect([...menu.matchAll(/label: '([^']+)'/g)].map((m) => m[1])).toEqual(['Scan', 'Photos', 'Files'])
  expect(menu).toMatch(/label: 'Files'[^\n]*\n\s*scan,/)
})

// fork: (Pick several photos at once) as each browser names itself
const DEVICES = {
  iphone: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 Version/27.2 Mobile/15E148 Safari/604.1', platform: 'iPhone', maxTouchPoints: 5 },
  ipad: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/27.2 Safari/605.1.15', platform: 'MacIntel', maxTouchPoints: 5 },
  mac: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/27.2 Safari/605.1.15', platform: 'MacIntel', maxTouchPoints: 0 },
  pixel: { userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/143.0.0.0 Mobile Safari/537.36', platform: 'Linux armv81', maxTouchPoints: 5 },
  windowsTouch: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36', platform: 'Win32', maxTouchPoints: 10 },
}

test('an iPad is told from a Mac by its touch points, not by its name', () => {
  expect(Object.entries(DEVICES).filter(([, d]) => appleTouch(d as Navigator)).map(([k]) => k)).toEqual(['iphone', 'ipad'])
})

test('Files opens the file browser straight away on an iPhone and iPad only; elsewhere it names no type', () => {
  const was = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const files = (d: (typeof DEVICES)['mac']) => {
    Object.defineProperty(globalThis, 'navigator', { value: d, configurable: true, writable: true })
    return renderToStaticMarkup(<AddButtons finger onFiles={() => undefined} />).match(/<input[^>]*>/)![0]
  }
  try {
    for (const d of [DEVICES.iphone, DEVICES.ipad]) expect(files(d)).toContain(`accept="${ANY_FILE}"`)
    for (const d of [DEVICES.pixel, DEVICES.mac, DEVICES.windowsTouch]) expect(files(d)).not.toContain('accept=')
    expect(files(DEVICES.ipad)).toContain('multiple=""')
  } finally {
    if (was) Object.defineProperty(globalThis, 'navigator', was)
  }
})

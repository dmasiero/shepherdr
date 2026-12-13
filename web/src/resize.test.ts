import { expect, test } from 'bun:test'
import { CHAT_MIN, fit, limit } from './resize.ts'

test("a wide pane (a view beside the chat) drags from 320 px to 70% of the window, apart from the other panes' share", () => {
  expect(limit('app', 100, 1280, 800)).toBe(320)
  expect(limit('app', 1200, 1280, 800)).toBe(896)
  // fork: (Tasks pane up to 80%) the pane's 80% (1024) gives way to the chat's least width here
  expect(limit('pane', 1200, 1280, 800)).toBe(920)
})

// fork: (Wider tasks pane on big screens) no fixed pixel caps, only the window's share and the chat's least width
// fork: (Tasks pane up to 80%) the pane's share is 80%, not upstream's 60%
test('on a 5120 px window the pane drags to 80% and the list to 40%, past the old 820 and 440 px caps', () => {
  expect(limit('pane', 5000, 5120, 1800)).toBe(4096)
  expect(limit('pane', 4000, 5120, 1800)).toBe(4000)
  expect(limit('side', 4000, 5120, 1800)).toBe(2048)
  expect(limit('pane', 3000, 5120, 1800, 240)).toBe(3000)
  // with an 800 px list the chat's 360 px wins over 80%: 5120 - 800 - 360
  expect(limit('pane', 5000, 5120, 1800, 800)).toBe(3960)
})

test('a 1920 px window lets the pane reach 80%', () => {
  expect(limit('pane', 3000, 1920, 1000)).toBe(1536)
})

test('a 1400 px window caps the pane where the chat keeps 360 px and the list at 40%, and keeps their minimums', () => {
  expect(limit('pane', 2000, 1400, 800)).toBe(1040)
  expect(limit('side', 2000, 1400, 800)).toBe(560)
  expect(limit('pane', 100, 1400, 800)).toBe(280)
  expect(limit('side', 100, 1400, 800)).toBe(180)
})

test('the list and the pane dragged wide leave the chat at least CHAT_MIN', () => {
  expect(CHAT_MIN).toBe(360)
  // a 240 px list: the pane stops where the chat would go under 360 px
  expect(limit('pane', 2000, 1400, 800, 240)).toBe(800)
  // an 840 px pane: the list stops at 1400 - 840 - 360
  expect(limit('side', 2000, 1400, 800, 840)).toBe(200)
  expect(limit('app', 2000, 1400, 800, 240)).toBe(800)
  // a window too narrow for both: each keeps its own minimum
  expect(limit('pane', 2000, 800, 800, 440)).toBe(280)
  expect(limit('side', 2000, 800, 800, 500)).toBe(180)
})

// fork: (Tasks pane up to 80%) remembered sizes fitted to a narrower window, as when the browser zooms in
test('a wide pane remembered on a 5120 px window fits a zoomed-in window and leaves the chat CHAT_MIN', () => {
  const kept = { side: 300, pane: 4096, term: 200 }
  // 100%: as remembered
  expect(fit(kept, 5120, 240)).toEqual(kept)
  // 250% (2048 CSS px): the list keeps its 300, the pane gets the rest less the chat's 360
  expect(fit(kept, 2048, 240)).toEqual({ side: 300, pane: 2048 - 300 - CHAT_MIN, term: 200 })
  // 400% (1280 CSS px): 80% of it would still squeeze the chat; it stops at 1280 - 300 - 360
  expect(fit(kept, 1280, 240)).toEqual({ side: 300, pane: 620, term: 200 })
  // the remembered object is untouched, so zooming back out gives the wide pane back
  expect(kept.pane).toBe(4096)
  // a wide list shrinks to 40% first, and the default list width counts when none is remembered
  expect(fit({ side: 1500, pane: 4096 }, 1280, 240)).toEqual({ side: 512, pane: 1280 - 512 - CHAT_MIN })
  expect(fit({ pane: 4096, app: 4096 }, 1280, 240)).toEqual({ pane: 680, app: 680 })
  for (const w of [5120, 2048, 1280]) {
    const f = fit({ side: 2000, pane: 4096 }, w, 240)
    expect(w - f.side! - f.pane!).toBeGreaterThanOrEqual(CHAT_MIN)
  }
})

// fork: (Task pane broken on a fold) the list hides beside an open pane under 1024 px, so it takes no room from it
test('an unfolded phone, its list hidden, gives the pane all but the chat CHAT_MIN', () => {
  const kept = { side: 300, pane: 600 }
  expect(fit(kept, 830, 288, true).pane).toBe(830 - CHAT_MIN)
  expect(fit({ pane: 600 }, 830, 288, true).pane).toBe(830 - CHAT_MIN)
  // a width that fits is kept as it is
  expect(fit({ pane: 396 }, 830, 288, true).pane).toBe(396)
  // beside a list that shows, its room is still taken off
  expect(fit(kept, 1100, 288).pane).toBe(1100 - 300 - CHAT_MIN)
  expect(kept).toEqual({ side: 300, pane: 600 })
})

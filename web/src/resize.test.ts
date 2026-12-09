import { expect, test } from 'bun:test'
import { CHAT_MIN, limit } from './resize.ts'

test("a wide pane (a view beside the chat) drags from 320 px to 70% of the window, apart from the other panes' 60%", () => {
  expect(limit('app', 100, 1280, 800)).toBe(320)
  expect(limit('app', 1200, 1280, 800)).toBe(896)
  expect(limit('pane', 1200, 1280, 800)).toBe(768)
})

// fork: (Wider tasks pane on big screens) no fixed pixel caps, only the window's share and the chat's least width
test('on a 5120 px window the pane drags to 60% and the list to 40%, past the old 820 and 440 px caps', () => {
  expect(limit('pane', 4000, 5120, 1800)).toBe(3072)
  expect(limit('side', 4000, 5120, 1800)).toBe(2048)
  expect(limit('pane', 3000, 5120, 1800, 240)).toBe(3000)
})

test('a 1400 px window still caps the pane at 60% and the list at 40%, and keeps their minimums', () => {
  expect(limit('pane', 2000, 1400, 800)).toBe(840)
  expect(limit('side', 2000, 1400, 800)).toBe(560)
  expect(limit('pane', 100, 1400, 800)).toBe(280)
  expect(limit('side', 100, 1400, 800)).toBe(180)
})

test('the list and the pane dragged wide leave the chat at least CHAT_MIN', () => {
  expect(CHAT_MIN).toBe(360)
  // a 240 px list: the pane stops where the chat would go under 360 px
  expect(limit('pane', 2000, 1400, 800, 240)).toBe(800)
  // a 840 px pane: the list stops at 1400 - 840 - 360
  expect(limit('side', 2000, 1400, 800, 840)).toBe(200)
  expect(limit('app', 2000, 1400, 800, 240)).toBe(800)
  // a window too narrow for both: each keeps its own minimum
  expect(limit('pane', 2000, 800, 800, 440)).toBe(280)
  expect(limit('side', 2000, 800, 800, 500)).toBe(180)
})

// fork: (Momentum switch and runs) where a plugin's settings page goes
import { expect, test } from 'bun:test'
import { ALL, withOwn } from './settings.tsx'

test("a plugin's page goes right after the one it names, else before About", () => {
  const names = withOwn(ALL, [{ name: 'Momentum', icon: 'momentum', after: 'Tasks' }, { name: 'Voice', icon: 'mic' }, { name: 'Lost', icon: 'mic', after: 'Not there' }]).map(([n]) => n)
  expect(names.slice(2, 5)).toEqual(['Tasks', 'Momentum', 'Secrets'])
  expect(names.slice(-3)).toEqual(['Voice', 'Lost', 'About'])
  expect(withOwn([['Space', 'hash']], [{ name: 'Own', icon: 'mic' }], 0).map(([n]) => n)).toEqual(['Space', 'Own'])
})

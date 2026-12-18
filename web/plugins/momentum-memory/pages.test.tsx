// fork: (Momentum) the two pages drawn with the demo's day.
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { momentum } from '../../demo/data.ts'
import { addRuns, empty } from '../../../service/momentum/memory.ts'
import { installPlugins, registry } from '@client/kernel.ts'
import plugin, { MemoryPage, put, Report } from './client.tsx'

const day = structuredClone(momentum)
addRuns(day.memory, day.runs)
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ')

test('the memory page: the big picture, the open focuses in order with their progress, the calls', () => {
  put({ memory: day.memory, runs: day.runs, calls: day.calls })
  const s = text(renderToStaticMarkup(<MemoryPage />))
  const order = ['The big picture', 'The shop comes first.', 'Right now', 'A checkout that works on a phone', 'Last run: Which provider', 'Faster product search', 'Posts that are easy to read', 'Photos of the beds', 'No run has worked on it yet', 'Done and dropped', 'Your calls', '24 min']
  const at = order.map((w) => s.indexOf(w))
  expect(at.includes(-1) ? order[at.indexOf(-1)] : null).toBeNull()
  expect(at).toEqual([...at].sort((a, b) => a - b))
  expect(s).toContain('edited by you')
})

test("a run's report: by focus, then the Housekeeper, with its budget and why it stopped", () => {
  const s = text(renderToStaticMarkup(<Report id={null} />))
  for (const w of ['Normal budget was used up', '4.6 h', 'High effort · 1.4 h', 'Nothing this run.', 'Other runs']) expect(s).toContain(w)
  expect(s.indexOf('Faster product search')).toBeLessThan(s.indexOf('Housekeeper'))
  expect(s.indexOf('Housekeeper')).toBeLessThan(s.indexOf('Fix typo on the About page'))
  expect(text(renderToStaticMarkup(<Report id="run-1" />))).toContain('you came back')
})

test('before the first call and the first run', () => {
  put({ memory: empty(), runs: [], calls: [] })
  expect(text(renderToStaticMarkup(<MemoryPage />))).toContain('Nothing in the memory yet')
  expect(text(renderToStaticMarkup(<Report id={null} />))).toContain('No run yet')
})

test('the panel and the call open them by command', () => {
  installPlugins([plugin], ['momentum-memory'])
  expect(registry.commands.map((c) => c.id)).toEqual(['momentum.memory.open', 'momentum.run.open'])
})

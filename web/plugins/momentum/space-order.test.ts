// fork: (Momentum space) wherever the spaces are listed, Momentum comes right after Everything, as in the left list.
import { afterEach, expect, test } from 'bun:test'
import type { Snapshot } from '@shared/types.ts'
import { getState } from '@client/kernel.ts'
import { destinations } from '@plugins/chat/sendto.tsx'
import { itemsOf } from '@plugins/search/client.tsx'
import { spaceOrder } from '@plugins/shortcuts/client.tsx'
import { snapshot } from '../../demo/data.ts'

const was = getState().snap
afterEach(() => void Object.assign(getState(), { snap: was }))

// Momentum's place is first in the service's list here: the order comes from the app, never from where it is in it
const day = snapshot('normal')
const snap = { ...day, places: [...day.places].sort((a, b) => Number(b.id === day.momentum) - Number(a.id === day.momentum)) } as Snapshot
const top = [snap.everything!, snap.momentum!]

test('the next and previous space keys and Alt+1 to 9, search and Send to: Everything, Momentum, then the rest', () => {
  Object.assign(getState(), { snap })
  expect(spaceOrder().slice(0, 2)).toEqual(top)
  expect(itemsOf(snap).things.filter((x) => x.kind === 'Space').slice(0, 2).map((x) => x.key)).toEqual(top.map((id) => `space:${id}`))
  expect(destinations(snap).spaces.slice(0, 2).map((x) => x.id)).toEqual(top)
})

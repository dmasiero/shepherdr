// fork: (Wrap drafts in the chat) which fenced blocks read as a message and which stay code: block-look.ts
import { expect, test } from 'bun:test'
import { lookOf } from './block-look.ts'

const DRAFT = `Hi Robin,

I looked at three bikes for Kim. All of them fit someone about 5'4", and each shop lets you ride one before you pay.

Good start, about $450-500: the Alder 2. Simple, light, and easy to fix at home.
https://bikes.example.com/product/481516/alder-2-city-bike-step-through-small

Best value, about $700: the Birch 5 (hydraulic brakes). It will stay good for years.
https://bikes.example.com/product/481523/birch-5-city-bike-hydraulic-brakes-small

That's just the bike. Add $80-120 for a helmet, a lock and lights.

Sam`

const prose: Record<string, string> = {
  'a message with links': DRAFT,
  'one sentence': 'The shop opens at 9 tomorrow, so come any time after that.',
  'an email with its subject': 'Subject: Pickup moved to Friday\n\nHi Dana,\n\nYour order is ready, but the shop is closed on Thursday. Could you come on Friday instead?\n\nThanks,\nSam',
  'a list': 'Before Friday we need:\n\n- [ ] The signed lease\n- Two sets of keys\n- **A photo** of the meter\n\nCall me if anything is missing.',
  'numbered steps': '1. Turn the water off under the sink.\n2. Open the tap to let the rest out.\n3) Unscrew the old filter',
  'wrapped by hand': 'Your order is ready, but the shop is closed on Thursday because of the\nholiday, so please come on Friday or send someone who has the receipt\nwith them.',
  'an emoji first': '🎉 We did it, the new shop is open!\n\nCome by on Saturday.',
  'an email quoted': '> Can you come on Friday?\n\nYes, Friday works for me.',
  'two spaces after a full stop': 'The shop is open.  Come by on Friday.\nBring the receipt.  We close at five.',
  'another language': '¿Puedes venir el viernes? Mañana está cerrado.\n\nGracias,\nInés',
  'no capitals, no spaces': '明日の午後三時にお店でお会いしましょう。',
}
for (const [name, text] of Object.entries(prose)) test(`prose: ${name}`, () => {
  expect(lookOf(text)).toBe('prose')
  expect(lookOf(text, 'text')).toBe('prose')
  expect(lookOf(text, 'Markdown')).toBe('prose')
})

const code: Record<string, string> = {
  'a command with flags': 'git log --oneline -5',
  'a prompt': '$ npm install',
  'joined commands': 'cd ~/dev/shop && bun install',
  'a script with comments': '# Install the tools first.\nnpm install --save-dev typescript\nnpx tsc --noEmit',
  'a table': '| Bike | Price |\n| --- | --- |\n| Alder 2 | $450 |',
  'columns': 'NAME          STATUS    AGE\nshop-web      Running   3 days\nshop-search   Pending   1 minute',
  'narrow columns': 'Alder  450\nBirch  700',
  'a tree': 'shop\n├── web\n│   └── index.ts\n└── README.md',
  'a plain tree': 'shop\n|-- web\n|-- docs',
  'ASCII art': ' /\\_/\\\n( o.o )\n > ^ <',
  'a box with a sentence': '┌──────────────────────────┐\n│ The shop opens at nine.  │\n└──────────────────────────┘',
  'a program': 'function total(items) {\n  return items.reduce((a, b) => a + b.price, 0)\n}',
  'python': 'def total(items):\n    return sum(i.price for i in items)',
  'JSON': '{\n  "name": "Alder 2",\n  "price": 450\n}',
  'settings': 'SHOP_PORT=7799\nSHOP_NAME=garden',
  'SQL': 'SELECT * FROM orders WHERE state IS NULL',
  'a log': '2026-11-23 10:15:00 Server started on port 7799.\n2026-11-23 10:15:02 The first order came in.',
  'an error': 'TypeError: Cannot read properties of undefined\n    at total (cart.ts:12:3)',
  'a diff': '@@ -1,2 +1,2 @@\n-The shop opens at eight.\n+The shop opens at nine.\n--- a/open.md\n+++ b/open.md',
}
for (const [name, text] of Object.entries(code)) test(`code: ${name}`, () => {
  expect(lookOf(text)).toBe('code')
  expect(lookOf(text, 'text')).toBe('code')
})

test('not sure: monospace, and it wraps', () => {
  for (const t of ['bun run dev', 'npm install react react-dom playwright typescript', "curl https://shop.example.com/orders | jq '.id'", 'src/index.ts', 'Alder 2', 'nothing to commit, working tree clean', ''])
    expect([t, lookOf(t)]).toEqual([t, 'plain'])
  // a message with a command in it: too long to scroll, not all words
  expect(lookOf('Hi Robin,\n\nThe fix is in. Please update the shop computer first:\n\nnpm install --global shop-tools\n\nThen restart it and tell me what you see.')).toBe('plain')
})

test('a code language stays code, whatever is in it', () => {
  for (const lang of ['sh', 'ts', 'python', 'diff', 'json', 'console']) expect(lookOf(DRAFT, lang)).toBe('code')
})

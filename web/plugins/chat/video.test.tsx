import { expect, mock, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'

// fork: (Videos spin instead of playing) a video in a chat plays where it is: a tap on it left the app for a tab of its
// own, whose player the service's sandbox kept from loading it (it spun forever), and it showed no frame on a phone.

const realMarkdown = await import('./markdown.tsx')
mock.module('./markdown.tsx', () => ({ ...realMarkdown, Markdown: ({ text }: { text: string }) => <div className="md">{text}</div>, toHtml: (t: string) => t, linked: (t: string) => t }))
const { FileRow } = await import('./client.tsx')

const row = (name: string, who: 'agent' | 'you' = 'agent') =>
  renderToStaticMarkup(<FileRow msg={{ id: 'm1', who, file: { name, path: `/home/me/${name}` } } as any} chat={{ key: 'T-1/worker' } as any} gap={false} />)

test('a video plays in place, with its still and no link out of the app', () => {
  for (const who of ['agent', 'you'] as const) {
    const html = row('demo.mp4', who)
    expect(html).toContain('<video')
    expect(html).toContain('controls')
    expect(html).toContain('poster="api/file?chat=T-1%2Fworker&amp;path=%2Fhome%2Fme%2Fdemo.mp4&amp;poster=1"')
    expect(html).not.toContain('<a ')
    expect(html).not.toContain('target="_blank"')
  }
})

test('a picture still opens its preview from a link', () => {
  const html = row('shot.png')
  expect(html).toContain('<a ')
  expect(html).toContain('<img')
  expect(html).not.toContain('<video')
})

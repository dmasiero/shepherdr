// fork: (Previews show in the chat) a PDF in a chat message shows as a picture of its first page with its page count,
// on the phone too; a tap opens the PDF itself, full size, in a new tab (the browser's own viewer, or its download).
// The page is drawn here with pdf.js (vendored from npm, served by the same Shepherdr, no CDN): no machine needs a PDF
// tool (pdftoppm, ImageMagick's Ghostscript) for it, and another machine's PDF comes the way its pictures do
// (/api/file). pdf.js is big, so it loads only when a chat shows a PDF. Until it has drawn, or when it can't (a
// broken or locked file), the message shows the file's tile as before.
import { useEffect, useRef, useState } from 'react'
import { cx } from '@client/ui.tsx'

/** how wide the page is drawn (CSS px), as the chat's pictures at most (thumbs.tsx PIC) */
const WIDTH = 320

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let lib: Promise<any> | null = null
function pdfjs() {
  // the worker's address too, only now (a Vite `?url` import, which the app's tests never load)
  lib ??= Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]).then(([m, w]) => {
    m.GlobalWorkerOptions.workerSrc = w.default
    return m
  }).catch((e) => {
    lib = null
    throw e
  })
  return lib
}

/** "1 page", "12 pages" */
export const pagesWord = (n: number) => `${n} page${n === 1 ? '' : 's'}`

/** a PDF's first page and page count, drawn from its URL; null until then (or when it can't be read) */
export function PdfPage({ url, name, alt, mine, gap, id, fallback }: { url: string; name: string; alt?: string; mine?: boolean; gap?: boolean; id?: string; fallback: React.ReactNode }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [pages, setPages] = useState<number | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let gone = false
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let doc: any = null
    ;(async () => {
      const m = await pdfjs()
      doc = await m.getDocument({ url, isEvalSupported: false }).promise
      if (gone) return
      const page = await doc.getPage(1)
      const one = page.getViewport({ scale: 1 })
      const scale = (WIDTH / one.width) * Math.min(3, window.devicePixelRatio || 1)
      const view = page.getViewport({ scale })
      const c = canvas.current
      if (!c || gone) return
      c.width = Math.ceil(view.width)
      c.height = Math.ceil(view.height)
      await page.render({ canvas: c, viewport: view }).promise
      if (!gone) setPages(doc.numPages)
    })().catch(() => {
      if (!gone) setFailed(true)
    })
    return () => {
      gone = true
      doc?.destroy?.()
    }
  }, [url])
  if (failed) return <>{fallback}</>
  const words = [alt || name, 'PDF', pages ? pagesWord(pages) : ''].filter(Boolean).join(' · ')
  return (
    <>
      {pages === null && fallback}
      <a
        className={cx('pic', 'pdfp', mine && 'mine', gap && 'gap')}
        href={url}
        target="_blank"
        rel="noreferrer"
        aria-label={`${words}. Open the PDF`}
        data-msg={id}
        data-pdf=""
        hidden={pages === null}
      >
        <canvas ref={canvas} style={{ width: WIDTH, maxWidth: '100%', height: 'auto' }} />
        <span className="pdfl">
          <b>{alt || name}</b>
          <span>{['PDF', pages ? pagesWord(pages) : ''].filter(Boolean).join(' · ')}</span>
        </span>
      </a>
    </>
  )
}

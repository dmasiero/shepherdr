// fork: Scan in the chat's + menu. The full-screen scanner: the camera with the page it finds outlined, a page taken
// only on a tap of the shutter (never on its own), a review grid to reorder, retake, crop, turn and delete pages, and
// Attach, which makes one PDF here on the device and hands it to the message box exactly as Photos and Files hand a
// picked file (`onFiles`): the upload, the chip and Send are the chat's own. This module, and OpenCV with it, loads
// only when Scan is tapped (client.tsx imports it on demand).
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent } from 'react'
import { confirm, escapeFirst, layersNow, openDialog, openMenu } from '@client/overlay.tsx'
import { notice } from '@client/kernel.ts'
import { cx, I } from '@client/ui.tsx'
import { contain, fromBox, fromSmall, fullQuad, orderCorners, outSize, steady, toBox, turned, warp, type Quad } from './geom.ts'
import { makePdf, scanName } from './pdf.ts'
import { cellAt, move, pageWords, removeAt, replaceAt, sizeWords, turn, type Page } from './pages.ts'
import { findPage, loadCv } from './detect.ts'
import './scan.css'

/** a straightened page's long side, in pixels (about 200 dpi on a letter page) */
const MAX_SIDE = 2200
/** the small copy of the camera's picture the page is looked for in */
const LOOK_SIDE = 400
const JPEG_Q = 0.85

/** Open the scanner over the whole screen. `onFiles` gets the PDF; `where` is the chat's name for its title. */
export function openScanner(onFiles: (f: File[]) => void, where?: string) {
  openDialog((close) => <Scanner close={close} onFiles={onFiles} where={where} />, { view: true, label: 'Scan' })
}

let seq = 1

/** the scanner is the top layer: no menu or "Discard?" over it */
const onTop = () => layersNow().at(-1)?.label === 'Scan'

type Mode = { at: 'camera'; retake?: number } | { at: 'review' } | { at: 'crop'; i: number }

function Scanner({ close, onFiles, where }: { close: () => void; onFiles: (f: File[]) => void; where?: string }) {
  const [pages, setPages] = useState<Page[]>([])
  const [mode, setMode] = useState<Mode>({ at: 'camera' })
  const pagesRef = useRef(pages)
  pagesRef.current = pages
  // every thumbnail's object link goes with the scanner
  useEffect(() => () => pagesRef.current.forEach((p) => URL.revokeObjectURL(p.url)), [])

  const leave = () => {
    if (!pagesRef.current.length) return close()
    confirm({ title: `Discard ${pageWords(pagesRef.current.length)}?`, body: 'The pages you scanned are not attached.', ok: 'Discard', danger: true, run: close })
  }
  // Escape: a step back (crop to review, review to the camera), then out
  const modeRef = useRef(mode)
  modeRef.current = mode
  useEffect(() => {
    const esc = () => {
      const m = modeRef.current
      if (!onTop()) return false
      if (m.at === 'crop') setMode({ at: 'review' })
      else if (m.at === 'review') setMode({ at: 'camera' })
      else if (m.retake !== undefined) setMode({ at: 'review' })
      else leave()
      return true
    }
    escapeFirst.add(esc)
    return () => void escapeFirst.delete(esc)
  }, [])

  const add = (p: Page, retake?: number) => {
    if (retake !== undefined && pagesRef.current[retake]) {
      URL.revokeObjectURL(pagesRef.current[retake].url)
      setPages((ps) => replaceAt(ps, retake, p))
      setMode({ at: 'review' })
    } else setPages((ps) => [...ps, p])
  }

  return (
    <div className="scan" data-at={mode.at}>
      {mode.at === 'camera' && (
        <Camera
          pages={pages}
          retake={mode.retake}
          where={where}
          onShot={(p) => add(p, mode.retake)}
          onDone={() => setMode({ at: 'review' })}
          onClose={mode.retake !== undefined ? () => setMode({ at: 'review' }) : leave}
        />
      )}
      {mode.at === 'review' && (
        <Review
          pages={pages}
          setPages={setPages}
          onBack={() => setMode({ at: 'camera' })}
          onRetake={(i) => setMode({ at: 'camera', retake: i })}
          onCrop={(i) => setMode({ at: 'crop', i })}
          onAttach={(file) => {
            onFiles([file])
            close()
          }}
        />
      )}
      {mode.at === 'crop' && pages[mode.i] && (
        <Crop
          page={pages[mode.i]}
          n={mode.i + 1}
          onCancel={() => setMode({ at: 'review' })}
          onDone={(p) => {
            URL.revokeObjectURL(pages[mode.i].url)
            setPages((ps) => replaceAt(ps, mode.i, p))
            setMode({ at: 'review' })
          }}
        />
      )}
    </div>
  )
}

/* ---------- making a page ---------- */

const toBlob = (c: HTMLCanvasElement, q = JPEG_Q) =>
  new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('no picture'))), 'image/jpeg', q))

function canvas(w: number, h: number) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

/** the pixels of a photo kept as a JPEG */
async function pixelsOf(shot: Blob, w: number, h: number): Promise<ImageData> {
  const bmp = await createImageBitmap(shot)
  const c = canvas(w, h)
  c.getContext('2d')!.drawImage(bmp, 0, 0, w, h)
  bmp.close?.()
  return c.getContext('2d')!.getImageData(0, 0, w, h)
}

/** Straighten the page inside `quad` of the photo and turn it `rot`: a new JPEG and its thumbnail link. */
async function straighten(px: ImageData, quad: Quad, rot: number): Promise<{ jpeg: Blob; w: number; h: number; url: string }> {
  const { w, h } = outSize(quad, MAX_SIDE)
  const flat = canvas(w, h)
  flat.getContext('2d')!.putImageData(new ImageData(warp(px, quad, w, h), w, h), 0, 0)
  let out = flat
  if (rot) {
    const t = turned(w, h, rot)
    out = canvas(t.w, t.h)
    const g = out.getContext('2d')!
    g.translate(t.w / 2, t.h / 2)
    g.rotate((rot * Math.PI) / 180)
    g.drawImage(flat, -w / 2, -h / 2)
  }
  const jpeg = await toBlob(out)
  return { jpeg, w: out.width, h: out.height, url: URL.createObjectURL(jpeg) }
}

async function pageFrom(shot: Blob, px: ImageData, quad: Quad): Promise<Page> {
  const flat = await straighten(px, quad, 0)
  return { id: seq++, shot, shotW: px.width, shotH: px.height, quad, rot: 0, ...flat }
}

/** a page from a photo file (the camera app's, where the page can't open the camera itself) */
async function pageFromFile(f: File): Promise<Page> {
  const bmp = await createImageBitmap(f)
  const k = Math.min(1, 3000 / Math.max(bmp.width, bmp.height))
  const w = Math.round(bmp.width * k)
  const h = Math.round(bmp.height * k)
  const c = canvas(w, h)
  c.getContext('2d')!.drawImage(bmp, 0, 0, w, h)
  bmp.close?.()
  const px = c.getContext('2d')!.getImageData(0, 0, w, h)
  // no OpenCV: the whole photo, cropped by hand
  return pageFrom(await toBlob(c, 0.92), px, (await pageIn(c)) ?? fullQuad(w, h))
}

/** fork: Scan capture crops the wrong page. The page in a full-size picture, found as the crop's "Find the page" finds
 *  it (a small copy, scaled back up), or null: none found, or OpenCV not there (yet). */
async function pageIn(src: HTMLCanvasElement): Promise<Quad | null> {
  try {
    const { cv } = await loadCv()
    const small = shrink(src, LOOK_SIDE)
    const q = findPage(cv, small.px)
    return q ? up(q, small) : null
  } catch {
    return null
  }
}

/** a small copy of a picture, its long side `side`, and how much smaller it is */
function shrink(src: CanvasImageSource & { width?: number; height?: number; videoWidth?: number; videoHeight?: number }, side: number) {
  const W = (src as HTMLVideoElement).videoWidth || (src.width as number)
  const H = (src as HTMLVideoElement).videoHeight || (src.height as number)
  const k = Math.min(1, side / Math.max(W, H))
  const c = canvas(Math.round(W * k), Math.round(H * k))
  const g = c.getContext('2d', { willReadFrequently: true })!
  g.drawImage(src, 0, 0, c.width, c.height)
  return { px: g.getImageData(0, 0, c.width, c.height), W, H }
}

/** fork: Scan capture crops the wrong page. A quad found in a small copy, in the full picture's pixels. */
const up = (q: Quad, small: ReturnType<typeof shrink>) => fromSmall(q, small.px.width, small.px.height, small.W, small.H)

/* ---------- the camera ---------- */

type CamState = { at: 'starting' } | { at: 'on' } | { at: 'off'; why: string }

function Camera({ pages, retake, where, onShot, onDone, onClose }: { pages: Page[]; retake?: number; where?: string; onShot: (p: Page) => void; onDone: () => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const stream = useRef<MediaStream | null>(null)
  const pick = useRef<HTMLInputElement>(null)
  const [cam, setCam] = useState<CamState>({ at: 'starting' })
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  const [quad, setQuad] = useState<Quad | null>(null)
  const quadRef = useRef<Quad | null>(null)
  const [cvOn, setCvOn] = useState(false)
  const [torch, setTorch] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [flash, setFlash] = useState(0)

  // the camera: the back one where there is one, as sharp as it gives
  useEffect(() => {
    let gone = false
    const md = navigator.mediaDevices
    if (!md?.getUserMedia) {
      setCam({ at: 'off', why: window.isSecureContext ? 'This browser can’t open the camera here.' : 'The camera opens only on a secure (https) page.' })
      return
    }
    md.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } } })
      .then((s) => {
        if (gone) return s.getTracks().forEach((t) => t.stop())
        stream.current = s
        const v = video.current
        if (v) {
          v.srcObject = s
          void v.play().catch(() => undefined)
        }
        const track = s.getVideoTracks()[0]
        const caps = (track?.getCapabilities?.() ?? {}) as { torch?: boolean }
        if (caps.torch) setTorch(false)
        setCam({ at: 'on' })
      })
      .catch((e: Error) => {
        if (gone) return
        const denied = e?.name === 'NotAllowedError' || e?.name === 'SecurityError'
        setCam({ at: 'off', why: denied ? 'Camera access is off for this page. Allow it in the browser’s settings, or take photos with the camera app.' : 'No camera could be opened.' })
      })
    void loadCv()
      .then(() => !gone && setCvOn(true))
      .catch(() => undefined)
    return () => {
      gone = true
      stream.current?.getTracks().forEach((t) => t.stop())
      stream.current = null
    }
  }, [])

  // look for the page a few times a second
  useEffect(() => {
    if (!cvOn || cam.at !== 'on') return
    let cv: unknown
    // braces: a callback that returned the module would hand its self-resolving `then` to the promise (detect.ts)
    void loadCv().then((c) => {
      cv = c.cv
    })
    let last: Quad | null = null
    // fork: Scan capture crops the wrong page. One look that misses the page (a blur, a shadow) no longer blinks the
    // outline away: it goes after three in a row.
    let misses = 0
    let dims = ''
    const t = setInterval(() => {
      const v = video.current
      if (!cv || !v || v.readyState < 2 || !v.videoWidth) return
      // the picture turned or changed size (the phone turned, the Fold opened): the last outline is of another picture
      const d = `${v.videoWidth}x${v.videoHeight}`
      if (d !== dims) {
        dims = d
        last = null
      }
      try {
        const small = shrink(v, LOOK_SIDE)
        const q = findPage(cv, small.px)
        const full = q ? up(q, small) : null
        misses = full ? 0 : misses + 1
        last = full ? steady(last, full, Math.max(v.videoWidth, v.videoHeight)) : misses < 3 ? last : null
        quadRef.current = last
        setQuad(last)
      } catch {
        /* one frame missed */
      }
    }, 220)
    return () => clearInterval(t)
  }, [cvOn, cam.at])

  // fork: Scan capture crops the wrong page. A ref, not only the state: two taps before React draws again both saw
  // busy false and took two pages.
  const shooting = useRef(false)
  const shoot = async () => {
    const v = video.current
    if (shooting.current || !v || !v.videoWidth) return
    shooting.current = true
    setBusy(true)
    setFlash((n) => n + 1)
    try {
      const w = v.videoWidth
      const h = v.videoHeight
      const c = canvas(w, h)
      const g = c.getContext('2d', { willReadFrequently: true })!
      g.drawImage(v, 0, 0, w, h)
      const px = g.getImageData(0, 0, w, h)
      const shot = await toBlob(c, 0.92)
      // The page is looked for again in the very frame taken, as the crop's "Find the page" does: the live outline is
      // up to a look (220 ms) old and smoothed over several, and the phone moves as the finger taps. Only where that
      // frame shows no page is the outline last shown used, else the whole frame.
      onShot(await pageFrom(shot, px, (cvOn ? await pageIn(c) : null) ?? quadRef.current ?? fullQuad(w, h)))
    } catch (e) {
      notice(`The page wasn’t taken: ${(e as Error).message}`, { tone: 'error' })
    } finally {
      shooting.current = false
      setBusy(false)
    }
  }

  const fromFiles = async (files: File[]) => {
    setBusy(true)
    try {
      for (const f of files) onShot(await pageFromFile(f))
    } catch (e) {
      notice(`That photo couldn’t be used: ${(e as Error).message}`, { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  const setLight = (on: boolean) => {
    const track = stream.current?.getVideoTracks()[0]
    if (!track) return
    void track
      .applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] })
      .then(() => setTorch(on))
      .catch(() => setTorch(null))
  }

  // Space or Enter takes a page on a desktop
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.key === ' ' || e.key === 'Enter') && onTop() && !(e.target as Element | null)?.closest?.('button, input, textarea, [role="slider"]')) {
        e.preventDefault()
        void shoot()
      }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })

  const last = pages[pages.length - 1]
  const hint =
    cam.at !== 'on' ? null : retake !== undefined ? `Retake page ${retake + 1}` : quad ? 'Page found · tap the button to take it' : cvOn ? 'Point the camera at a page' : 'Tap the button to take the page'
  return (
    <>
      <div className="scam">
        <video
          ref={video}
          playsInline
          muted
          autoPlay
          onLoadedMetadata={(e) => setSize({ w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight })}
          onResize={(e) => setSize({ w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight })}
        />
        {size && quad && (
          <svg className="sq" viewBox={`0 0 ${size.w} ${size.h}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
            <polygon points={quad.map((p) => `${p.x},${p.y}`).join(' ')} />
            {quad.map((p, i) => (
              <circle key={i} cx={p.x} cy={p.y} r={Math.max(size.w, size.h) / 90} />
            ))}
          </svg>
        )}
        {cam.at === 'off' && (
          <div className="soff">
            <I n="warn" c="s20" />
            <p>{cam.why}</p>
            <button type="button" className="btn" onClick={() => pick.current?.click()}>
              Take photos with the camera app
            </button>
          </div>
        )}
        {cam.at === 'starting' && <div className="soff quiet">Opening the camera…</div>}
        {flash > 0 && <div key={flash} className="sflash" />}
        {hint && <div className="shint">{hint}</div>}
      </div>
      <div className="stop">
        <button type="button" className="sround" aria-label={retake !== undefined ? 'Back to the pages' : 'Close the scanner'} onClick={onClose}>
          <I n={retake !== undefined ? 'back' : 'x'} c="s20" />
        </button>
        <span className="stitle">{where ? `Scan · ${where}` : 'Scan'}</span>
        {torch !== null ? (
          <button type="button" className={cx('sround', torch && 'on')} aria-label={torch ? 'Light off' : 'Light on'} aria-pressed={torch} onClick={() => setLight(!torch)}>
            <I n="bolt" c="s20" />
          </button>
        ) : (
          <span className="sround ghost" />
        )}
      </div>
      <div className="sbot">
        <button type="button" className="sstack" aria-label={last ? `${pageWords(pages.length)}. Review` : 'No pages yet'} disabled={!last || retake !== undefined} onClick={onDone}>
          {last && <img src={last.url} alt="" />}
          {pages.length > 0 && <b>{pages.length}</b>}
        </button>
        <button type="button" className="sshut" aria-label="Take the page" disabled={cam.at !== 'on' || busy} onClick={() => void shoot()}>
          <span />
        </button>
        {retake === undefined ? (
          <button type="button" className="sdone" disabled={!pages.length || busy} onClick={onDone}>
            Done <I n="check" c="s16" />
          </button>
        ) : (
          <span className="sdone ghost" />
        )}
      </div>
      <input
        ref={pick}
        type="file"
        accept="image/*"
        capture="environment"
        multiple={retake === undefined}
        hidden
        onChange={(e) => {
          const fs = [...(e.target.files ?? [])]
          e.target.value = ''
          if (fs.length) void fromFiles(retake === undefined ? fs : fs.slice(0, 1))
        }}
      />
    </>
  )
}

/* ---------- the review grid ---------- */

interface Drag {
  from: number
  to: number
  x: number
  y: number
  /** where in the tile it was held */
  gx: number
  gy: number
  w: number
  h: number
}

function Review({ pages, setPages, onBack, onRetake, onCrop, onAttach }: { pages: Page[]; setPages: (f: (p: Page[]) => Page[]) => void; onBack: () => void; onRetake: (i: number) => void; onCrop: (i: number) => void; onAttach: (f: File) => void }) {
  const grid = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const dragRef = useRef<Drag | null>(null)
  dragRef.current = drag
  const [making, setMaking] = useState(false)
  const [busyAt, setBusyAt] = useState<number | null>(null)
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches

  // once a page is held, a finger's move drags it instead of scrolling the grid
  useEffect(() => {
    const el = grid.current
    if (!el) return
    const stop = (e: TouchEvent) => {
      if (dragRef.current) e.preventDefault()
    }
    el.addEventListener('touchmove', stop, { passive: false })
    return () => el.removeEventListener('touchmove', stop)
  }, [])

  const cellOf = (x: number, y: number) => {
    const el = grid.current
    const first = el?.querySelector<HTMLElement>('.stile')
    if (!el || !first) return 0
    const r = el.getBoundingClientRect()
    const t = first.getBoundingClientRect()
    const gap = parseFloat(getComputedStyle(el).columnGap) || 0
    const cols = Math.max(1, Math.round((r.width + gap) / (t.width + gap)))
    return cellAt(x, y, { left: t.left, top: t.top, cols, w: t.width, h: t.height, gap, count: pages.length })
  }

  // fork: Scan capture crops the wrong page. A tap opens the page's crop on its click, never on pointerup: opened on
  // pointerup, the click that the same tap still sends landed on whatever of the crop was now under the finger
  // ("Find the page", "Whole photo", Rotate for a page low in the grid) and changed the crop by itself.
  const noTap = useRef(0)
  const open = (i: number) => (e: { target: EventTarget }) => {
    if ((e.target as Element).closest('.smore') || Date.now() - noTap.current < 400) return
    onCrop(i)
  }

  /** press on a page: a finger holds it a moment to pick it up, a mouse moves it a little */
  const press = (i: number) => (e: RPointerEvent<HTMLElement>) => {
    if ((e.target as Element).closest('.smore') || e.button > 0) return
    const tile = e.currentTarget
    const r = tile.getBoundingClientRect()
    const sx = e.clientX
    const sy = e.clientY
    const id = e.pointerId
    let held = false
    let moved = false
    const begin = (x: number, y: number) => {
      held = true
      try {
        tile.setPointerCapture(id)
      } catch {
        /* the pointer is gone already */
      }
      navigator.vibrate?.(10)
      setDrag({ from: i, to: i, x, y, gx: sx - r.left, gy: sy - r.top, w: r.width, h: r.height })
    }
    const timer = e.pointerType === 'mouse' ? 0 : window.setTimeout(() => begin(sx, sy), 320)
    const onMove = (m: PointerEvent) => {
      if (m.pointerId !== id) return
      const far = Math.hypot(m.clientX - sx, m.clientY - sy) > 8
      if (!held) {
        if (!far) return
        moved = true
        if (e.pointerType !== 'mouse') return void end()
        begin(m.clientX, m.clientY)
      }
      const to = cellOf(m.clientX, m.clientY)
      setDrag((d) => (d ? { ...d, x: m.clientX, y: m.clientY, to } : d))
    }
    const end = (u?: PointerEvent) => {
      clearTimeout(timer)
      removeEventListener('pointermove', onMove)
      removeEventListener('pointerup', end)
      removeEventListener('pointercancel', end)
      const d = dragRef.current
      if (held && d) {
        setPages((ps) => move(ps, d.from, d.to))
        setDrag(null)
      }
      // fork: Scan capture crops the wrong page. A held or moved press is no tap: the click that follows it doesn't
      // open the crop (open), which waits for the click.
      if (held || moved || u?.type !== 'pointerup') noTap.current = Date.now()
    }
    addEventListener('pointermove', onMove)
    addEventListener('pointerup', end)
    addEventListener('pointercancel', end)
  }

  const rotate = async (i: number) => {
    const p = pages[i]
    setBusyAt(p.id)
    try {
      const rot = turn(p.rot)
      const flat = await straighten(await pixelsOf(p.shot, p.shotW, p.shotH), p.quad, rot)
      setPages((ps) => {
        const at = ps.findIndex((x) => x.id === p.id)
        if (at < 0) return ps
        URL.revokeObjectURL(ps[at].url)
        return replaceAt(ps, at, { ...ps[at], rot, ...flat })
      })
    } finally {
      setBusyAt(null)
    }
  }

  const menu = (i: number) => (e: { currentTarget: Element }) =>
    openMenu(
      e.currentTarget,
      [
        { icon: 'reload', label: 'Retake', run: () => onRetake(i) },
        { icon: 'crop', label: 'Crop', run: () => onCrop(i) },
        { icon: 'rotate', label: 'Rotate', run: () => void rotate(i) },
        ...(i > 0 ? [{ icon: 'up' as const, label: 'Move earlier', run: () => setPages((ps) => move(ps, i, i - 1)) }] : []),
        ...(i < pages.length - 1 ? [{ icon: 'down' as const, label: 'Move later', run: () => setPages((ps) => move(ps, i, i + 1)) }] : []),
        {
          icon: 'bin',
          label: 'Delete',
          danger: true,
          line: true,
          run: () => {
            URL.revokeObjectURL(pages[i].url)
            setPages((ps) => removeAt(ps, i))
          },
        },
      ],
      { label: `Page ${i + 1}` },
    )

  const attach = async () => {
    if (making || !pages.length) return
    setMaking(true)
    try {
      const parts = await Promise.all(pages.map(async (p) => ({ jpeg: new Uint8Array(await p.jpeg.arrayBuffer()), w: p.w, h: p.h })))
      const pdf = makePdf(parts, { title: 'Scan' })
      onAttach(new File([pdf as BlobPart], scanName(), { type: 'application/pdf' }))
    } catch (e) {
      notice(`The PDF wasn’t made: ${(e as Error).message}`, { tone: 'error' })
      setMaking(false)
    }
  }

  // while one is dragged, the others show where it would go
  const shown = drag ? move(pages, drag.from, drag.to) : pages
  const held = drag ? pages[drag.from] : null
  const bytes = pages.reduce((s, p) => s + p.jpeg.size, 0)
  return (
    <div className="srev">
      <div className="shead">
        <button type="button" className="ib" aria-label="Back to the camera" onClick={onBack}>
          <I n="back" c="s20" />
        </button>
        <div className="sht">
          <b>{pageWords(pages.length)}</b>
          {pages.length > 1 && <span>{coarse ? 'Hold and drag to reorder' : 'Drag to reorder'}</span>}
        </div>
        <button type="button" className="btn pri" disabled={!pages.length || making} onClick={() => void attach()}>
          {making ? 'Making PDF…' : 'Attach'}
        </button>
      </div>
      {pages.length ? (
        <div ref={grid} className={cx('sgrid', drag && 'dragging')}>
          {shown.map((p) => {
            const i = pages.indexOf(p)
            const at = shown.indexOf(p)
            if (held && p === held)
              return <div key={p.id} className="stile hole" aria-hidden="true" />
            return (
              <div key={p.id} className={cx('stile', busyAt === p.id && 'busy')} onPointerDown={press(i)} onClick={open(i)} onContextMenu={(e) => e.preventDefault()}>
                <img src={p.url} alt={`Page ${at + 1}`} draggable={false} />
                <span className="snum">{at + 1}</span>
                <button type="button" className="smore" aria-label={`Page ${at + 1}: more`} onClick={menu(i)}>
                  <I n="dots" c="s16" />
                </button>
                {busyAt === p.id && (
                  <span className="swork">
                    <I n="working" c="s20" />
                  </span>
                )}
              </div>
            )
          })}
        </div>
      ) : (
        <div className="sempty">
          <p>No pages.</p>
          <button type="button" className="btn" onClick={onBack}>
            Scan a page
          </button>
        </div>
      )}
      {held && drag && (
        <div className="stile lifted" style={{ left: drag.x - drag.gx, top: drag.y - drag.gy, width: drag.w, height: drag.h }} aria-hidden="true">
          <img src={held.url} alt="" draggable={false} />
          <span className="snum">{drag.to + 1}</span>
        </div>
      )}
      <div className="sfoot">
        <button type="button" className="btn" onClick={onBack}>
          <I n="plus" c="s16" /> Add pages
        </button>
        <span className="sp" />
        {pages.length > 0 && <span className="ssize">{sizeWords(bytes)}</span>}
      </div>
    </div>
  )
}

/* ---------- the crop ---------- */

function Crop({ page, n, onCancel, onDone }: { page: Page; n: number; onCancel: () => void; onDone: (p: Page) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [quad, setQuad] = useState<Quad>(page.quad)
  const [rot, setRot] = useState(page.rot)
  const [room, setRoom] = useState({ w: 0, h: 0 })
  const [shotUrl, setShotUrl] = useState('')
  const [saving, setSaving] = useState(false)
  const [found, setFound] = useState<Quad | null | undefined>(undefined)

  useEffect(() => {
    const u = URL.createObjectURL(page.shot)
    setShotUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [page.shot])

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const fit = () => setRoom({ w: el.clientWidth, h: el.clientHeight })
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // the page as found in the photo, for "Find the page"
  useEffect(() => {
    let gone = false
    void (async () => {
      try {
        const { cv } = await loadCv()
        const bmp = await createImageBitmap(page.shot)
        const small = shrink(bmp as unknown as CanvasImageSource & { width: number; height: number }, LOOK_SIDE)
        bmp.close?.()
        const q = findPage(cv, small.px)
        if (!gone) setFound(q ? up(q, small) : null)
      } catch {
        if (!gone) setFound(null)
      }
    })()
    return () => {
      gone = true
    }
  }, [page.shot])

  const fit = contain(page.shotW, page.shotH, room.w, room.h)
  const toScreen = (p: { x: number; y: number }) => toBox(p, page.shotW, page.shotH, room.w, room.h)

  const grab = (i: number) => (e: RPointerEvent<HTMLElement>) => {
    e.preventDefault()
    const el = box.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const h = e.currentTarget
    try {
      h.setPointerCapture(e.pointerId)
    } catch {
      /* gone */
    }
    // fork: Scan capture crops the wrong page. The corner keeps its distance from the finger: the handle is 44 px,
    // and a finger landing off its middle used to pull the corner under the finger at the first move.
    const at = toScreen(quad[i])
    const dx = e.clientX - r.left - at.x
    const dy = e.clientY - r.top - at.y
    const onMove = (m: PointerEvent) => {
      const p = fromBox({ x: m.clientX - r.left - dx, y: m.clientY - r.top - dy }, page.shotW, page.shotH, room.w, room.h)
      setQuad((q) => q.map((c, j) => (j === i ? p : c)) as Quad)
    }
    const up = () => {
      h.removeEventListener('pointermove', onMove)
      h.removeEventListener('pointerup', up)
      h.removeEventListener('pointercancel', up)
      // corners dragged past each other are put back in order
      setQuad((q) => orderCorners(q))
    }
    h.addEventListener('pointermove', onMove)
    h.addEventListener('pointerup', up)
    h.addEventListener('pointercancel', up)
  }

  /** a corner moves by arrow keys too: 1% of the photo a press, 5% with Shift */
  const nudge = (i: number) => (e: RKeyboardEvent) => {
    const step = (e.shiftKey ? 0.05 : 0.01) * Math.max(page.shotW, page.shotH)
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key]
    if (!d) return
    e.preventDefault()
    setQuad((q) => q.map((p, j) => (j === i ? { x: Math.min(Math.max(p.x + d[0], 0), page.shotW), y: Math.min(Math.max(p.y + d[1], 0), page.shotH) } : p)) as Quad)
  }

  const save = async () => {
    setSaving(true)
    try {
      const q = orderCorners(quad)
      const flat = await straighten(await pixelsOf(page.shot, page.shotW, page.shotH), q, rot)
      onDone({ ...page, quad: q, rot, ...flat })
    } catch (e) {
      notice(`The crop wasn’t made: ${(e as Error).message}`, { tone: 'error' })
      setSaving(false)
    }
  }

  const names = ['top left', 'top right', 'bottom right', 'bottom left']
  return (
    <div className="scrop">
      <div className="shead dark">
        <button type="button" className="ib" aria-label="Cancel the crop" onClick={onCancel}>
          <I n="back" c="s20" />
        </button>
        <div className="sht">
          <b>Crop page {n}</b>
          <span>Drag each corner onto the page’s corner</span>
        </div>
        <button type="button" className="btn pri" disabled={saving} onClick={() => void save()}>
          {saving ? 'Saving…' : 'Done'}
        </button>
      </div>
      <div ref={box} className="sbox">
        {shotUrl && <img src={shotUrl} alt="" draggable={false} style={{ left: fit.ox, top: fit.oy, width: page.shotW * fit.k, height: page.shotH * fit.k }} />}
        {room.w > 0 && (
          <svg className="sq edit" width={room.w} height={room.h} aria-hidden="true">
            <polygon points={quad.map((p) => toScreen(p)).map((p) => `${p.x},${p.y}`).join(' ')} />
          </svg>
        )}
        {room.w > 0 &&
          quad.map((p, i) => {
            const s = toScreen(p)
            return (
              <span
                key={i}
                role="slider"
                tabIndex={0}
                aria-label={`The page’s ${names[i]} corner`}
                aria-valuetext={`${Math.round((p.x / page.shotW) * 100)}% across, ${Math.round((p.y / page.shotH) * 100)}% down`}
                className="shandle"
                style={{ left: s.x, top: s.y }}
                onPointerDown={grab(i)}
                onKeyDown={nudge(i)}
              />
            )
          })}
      </div>
      <div className="sfoot dark">
        <button type="button" className="btn" disabled={!found} onClick={() => found && setQuad(found)}>
          {found === undefined ? 'Finding the page…' : found ? 'Find the page' : 'No page found'}
        </button>
        <button type="button" className="btn" onClick={() => setQuad(fullQuad(page.shotW, page.shotH))}>
          Whole photo
        </button>
        <span className="sp" />
        <button type="button" className="btn" aria-label={`Rotate (now ${rot}°)`} onClick={() => setRot(turn(rot))}>
          <I n="rotate" c="s16" /> {rot ? `${rot}°` : 'Rotate'}
        </button>
      </div>
    </div>
  )
}

// fork: Scan in the chat's + menu. Finding the page in the camera's picture with OpenCV.js. OpenCV is big (about
// 10 MB), so it is never in the app's own code: the build copies it beside the app as a file of its own (vendored from
// npm, served by the same Shepherdr, no CDN) and it loads only when Scan opens. Without it (still loading, or it failed)
// the scanner still works: the crop starts at the whole photo and the corners are moved by hand.
import cvUrl from '@techstark/opencv-js/dist/opencv.js?url'
import { orderCorners, isConvex, area, type Quad } from './geom.ts'

// the few calls used here, as OpenCV.js has them
/* eslint-disable @typescript-eslint/no-explicit-any */
type CV = any

let loading: Promise<{ cv: CV }> | null = null

/** OpenCV.js, loaded once: its script tag, then its WebAssembly start. It comes wrapped ({ cv }): the module has a
 *  `then` of its own that hands back itself, so a promise resolved with it bare never settles and the page hangs. */
export function loadCv(): Promise<{ cv: CV }> {
  if (loading) return loading
  loading = new Promise<{ cv: CV }>((resolve, reject) => {
    const w = window as unknown as { cv?: CV }
    const ready = () => {
      const cv = w.cv
      if (cv && typeof cv.Mat === 'function') {
        resolve({ cv })
        return true
      }
      return false
    }
    if (ready()) return
    const s = document.createElement('script')
    s.src = cvUrl
    s.async = true
    s.onerror = () => {
      loading = null
      reject(new Error('OpenCV did not load'))
    }
    s.onload = () => {
      if (ready()) return
      // never await the module itself: its `then` resolves to itself and loops for ever
      const cv = w.cv
      if (cv) cv.onRuntimeInitialized = () => ready()
      const t = setInterval(() => ready() && clearInterval(t), 100)
      setTimeout(() => {
        clearInterval(t)
        if (!ready()) {
          loading = null
          reject(new Error('OpenCV did not start'))
        }
      }, 30000)
    }
    document.head.appendChild(s)
  })
  return loading
}

/** The page in a small picture (a canvas's ImageData, a few hundred pixels wide): its corners in that picture's
 *  pixels, or null when no outline big enough looks like a page. Edges (Canny on a blurred grey copy), thickened a
 *  little so a page's border joins up, then the biggest outline that simplifies to four corners. */
export function findPage(cv: CV, img: ImageData, minShare = 0.12): Quad | null {
  const mats: { delete(): void }[] = []
  const keep = <T extends { delete(): void }>(m: T) => (mats.push(m), m)
  try {
    const src = keep(cv.matFromImageData(img))
    const gray = keep(new cv.Mat())
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY)
    cv.GaussianBlur(gray, gray, new cv.Size(5, 5), 0)
    const edges = keep(new cv.Mat())
    cv.Canny(gray, edges, 40, 120)
    const k = keep(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3)))
    cv.dilate(edges, edges, k)
    const contours = keep(new cv.MatVector())
    const hier = keep(new cv.Mat())
    cv.findContours(edges, contours, hier, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE)
    const min = img.width * img.height * minShare
    let best: Quad | null = null
    let bestArea = min
    for (let i = 0; i < contours.size(); i++) {
      const c = contours.get(i)
      try {
        if (cv.contourArea(c) < bestArea) continue
        const approx = new cv.Mat()
        try {
          const hull = new cv.Mat()
          try {
            cv.convexHull(c, hull)
            cv.approxPolyDP(hull, approx, 0.02 * cv.arcLength(hull, true), true)
          } finally {
            hull.delete()
          }
          if (approx.rows !== 4) continue
          const pts = []
          for (let j = 0; j < 4; j++) pts.push({ x: approx.data32S[j * 2], y: approx.data32S[j * 2 + 1] })
          const q = orderCorners(pts)
          const a = area(q)
          if (a > bestArea && isConvex(q)) {
            best = q
            bestArea = a
          }
        } finally {
          approx.delete()
        }
      } finally {
        c.delete()
      }
    }
    return best
  } finally {
    for (const m of mats) m.delete()
  }
}

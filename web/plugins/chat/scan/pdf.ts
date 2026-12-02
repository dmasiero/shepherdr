// fork: Scan in the chat's + menu. One PDF from the scanned pages, made on the device: each page is a JPEG shown
// whole on a page of its own shape. A PDF holds a JPEG as it is (DCTDecode), so this small writer is all it takes:
// no PDF library to load. Tested in pdf.test.ts (and the proof opens one in a real PDF reader).

export interface PdfPage {
  /** the page's JPEG file, as it is */
  jpeg: Uint8Array
  /** its size in pixels */
  w: number
  h: number
}

/** a page's width in points: US Letter's (8.5 in); its height follows the picture */
export const PAGE_W = 612

const enc = new TextEncoder()

/** the PDF's bytes */
export function makePdf(pages: PdfPage[], opts: { title?: string; date?: Date } = {}): Uint8Array {
  if (!pages.length) throw new Error('no pages')
  const parts: Uint8Array[] = []
  let size = 0
  const put = (x: string | Uint8Array) => {
    const b = typeof x === 'string' ? enc.encode(x) : x
    parts.push(b)
    size += b.length
  }
  const offsets: number[] = []
  const obj = (n: number, body: () => void) => {
    offsets[n] = size
    put(`${n} 0 obj\n`)
    body()
    put('\nendobj\n')
  }
  // objects: 1 catalog, 2 page tree, 3 info, then per page: page, its content, its picture
  const first = 4
  const pageNo = (i: number) => first + i * 3
  // the second line's four high bytes mark the file as binary
  put('%PDF-1.4\n')
  put(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]))
  obj(1, () => put('<< /Type /Catalog /Pages 2 0 R >>'))
  obj(2, () => put(`<< /Type /Pages /Kids [${pages.map((_, i) => `${pageNo(i)} 0 R`).join(' ')}] /Count ${pages.length} >>`))
  const d = opts.date ?? new Date()
  const p2 = (n: number) => String(n).padStart(2, '0')
  // local time with its offset from UTC (D:YYYYMMDDHHmmSS+HH'mm'), so a reader shows the time it was made
  const off = -d.getTimezoneOffset()
  const zone = `${off >= 0 ? '+' : '-'}${p2(Math.floor(Math.abs(off) / 60))}'${p2(Math.abs(off) % 60)}'`
  const when = `D:${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}${zone}`
  obj(3, () => put(`<< /Producer (Shepherdr Scan) /CreationDate (${when})${opts.title ? ` /Title (${pdfText(opts.title)})` : ''} >>`))
  pages.forEach((p, i) => {
    const n = pageNo(i)
    const pw = PAGE_W
    const ph = round2((PAGE_W * p.h) / p.w)
    const draw = `q ${pw} 0 0 ${ph} 0 0 cm /P Do Q`
    obj(n, () => put(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /P ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>`))
    obj(n + 1, () => put(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`))
    obj(n + 2, () => {
      put(`<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`)
      put(p.jpeg)
      put('\nendstream')
    })
  })
  const count = first + pages.length * 3
  const xref = size
  put(`xref\n0 ${count}\n0000000000 65535 f \n`)
  for (let n = 1; n < count; n++) put(`${String(offsets[n]).padStart(10, '0')} 00000 n \n`)
  put(`trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  const out = new Uint8Array(size)
  let at = 0
  for (const b of parts) {
    out.set(b, at)
    at += b.length
  }
  return out
}

const round2 = (n: number) => Math.round(n * 100) / 100

/** a PDF string's text: ASCII only, its brackets and backslashes escaped */
const pdfText = (s: string) => s.replace(/[^\x20-\x7e]/g, '').replace(/[\\()]/g, (c) => `\\${c}`)

/** the file's name: scan-2026-12-02.pdf, or scan-2026-12-02-1730.pdf when `time` */
export function scanName(d = new Date(), time = false): string {
  const p2 = (n: number) => String(n).padStart(2, '0')
  return `scan-${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}${time ? `-${p2(d.getHours())}${p2(d.getMinutes())}` : ''}.pdf`
}

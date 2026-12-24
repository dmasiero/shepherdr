// fork: (Wrap drafts in the chat) How a fenced block in an agent's words is drawn. Agents put a draft (an email, a message)
// in a fenced block so you can copy it, and drawn as code each paragraph was one long line to scroll sideways.
//
// The rule, all of it here. A block with a code language is code. One with no language, or one that says it is words
// (WORDS), goes by its lines:
//   1. Laid out (a table, columns, a tree, box or ASCII art): code.
//   2. No line that reads as code, at least one sentence, and every other line one a letter could have (a greeting, a
//      name, a link, a list item): prose.
//   3. Lines that read as code, as many as its sentences or more: code.
//   4. Anything else: plain. Not sure, so the font stays monospace, and long lines wrap.
export type Look =
  /** the app's own text font, lines wrap */
  | 'prose'
  /** monospace, lines wrap */
  | 'plain'
  /** monospace, lines kept, scrolls sideways */
  | 'code'

const WORDS = new Set(['', 'text', 'txt', 'plain', 'plaintext', 'text/plain', 'markdown', 'md', 'text/markdown', 'email', 'mail', 'eml', 'message', 'msg', 'letter', 'draft', 'note', 'prose', 'quote'])

const LINK = /<?\b(?:https?:\/\/|mailto:|www\.)[^\s<>]+>?/gi

/** a line only a program, a shell or a log writes */
const CODE = [
  /^\s*[$%❯➜] ?[a-z.~/]/, // a shell's prompt
  /(^|\s)--?[a-z][\w-]*(=|\s|$)/, // -f, --flag
  / (&&|\|\||>>|2>&1) |\\$/, // commands joined, or a line that goes on
  /[{}]\s*$|[)\]'"];$|\):$/, // the ends of code's lines
  /^\s*([\])}]+[,;]?|\/\/.*|\/\*.*|#!.*)$/, // closing brackets, comments
  /\w\(\)|=>|<\/\w|\/>/,
  /^\s*[\w.]+\(.*\)$/, // a call
  /^\s*((const|let|var|export|set)\s+)?[\w.$[\]]+\s?[:+-]?=\s?\S/, // x = 1, NAME=value
  /^\s*"[^"]+"\s*:/, // JSON
  /^\s*(SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER)\s/,
  /^(@@ |diff --git |\+\+\+ |--- \S)/,
  /^\s*\[?(\d{4}-\d\d-\d\d[T ])?\d\d:\d\d:\d\d/, // a log's time
  /\.\w+:\d+(:\d+)?\b/, // file.ts:12:3
  /^\s*\[?(npm|\w*(Error|Exception)|Traceback|INFO|WARN(ING)?|ERROR|DEBUG|FATAL|fatal|error|warning)\b.*?[:\]] /,
]

const bare = (line: string) => line.replace(LINK, 'link')
/** without what may stand before its words: a list's sign, a quote's, a heading's */
const said = (line: string) => line.replace(/^\s*(?:(?:[-*+•–—>]|#{1,6}|\d{1,3}[.)])\s+)*(?:\[[ xX]\]\s+)?/, '')
const listed = (line: string) => /^\s*([-*+•–—>]|\d{1,3}[.)])\s/.test(line)

/** spaces or a tab that line things up inside the line */
const gap = (line: string) => /\S(\t| {3,})\S/.test(line)
/** a drawing: signs only, no letter or number, more than a dividing line of one sign */
const drawn = (line: string) => {
  const t = line.replace(/\s/g, '')
  return t.length > 2 && !/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(t) && !/^(.)\1*$/u.test(t)
}
/** box and block drawing signs, beside anything but more of the same */
const boxed = (line: string) => /[─-▟]/.test(line) && !/^\s*(.)\1*\s*$/u.test(line)
const laidOut = (lines: string[]) =>
  lines.some(boxed) ||
  lines.some((l) => /^[\s|]*(\|--|\+--|\`--)/.test(l)) ||
  lines.filter((l) => /^\s*\|.*\|\s*$/.test(l)).length > 1 ||
  lines.filter(gap).length > 1 ||
  lines.filter((l) => /[^\s.!?:]  +\S/.test(l) && !listed(l)).length > 1 ||
  lines.filter(drawn).length > 1

/** a word, a number, a price, a time, a mail address; not a path, a name_like_this or code's signs */
const word = (t: string) =>
  /^[("'“‘«¿¡*_~[]*[@#]?[\p{L}\p{N}$€£+][\p{L}\p{M}\p{N}'’.,:%$€£&@+\-–—*]*(\/[\p{L}\p{M}\p{N}]+)?[)"'”’»*_~\].,:;!?…]*$/u.test(t) && !/\w_\w/.test(t)
/** the start of a sentence, or a script with no capitals */
const opens = (s: string) => /^[^\p{L}\p{N}$€£/.\\]*[\p{Lu}\p{Lo}\p{N}$€£]/u.test(s)
const ends = (s: string) => /[\p{L}\p{N})"'”’»*_%][.!?…:,;。！？]+[)"'”’»*_]*\s*$/u.test(s)

function read(line: string) {
  const s = said(bare(line))
  const words = s.split(/\s+/).filter((t) => /[\p{L}\p{N}]/u.test(t))
  const mostly = words.filter(word).length >= words.length * 0.8
  // a script that puts no spaces between words
  const unspaced = (s.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/gu)?.length ?? 0) > 7
  const starts = opens(s) || ends(s)
  return { sentence: unspaced || (words.length > 3 && mostly && starts), fits: !words.length || (mostly && (starts || listed(line) || s.trim() === 'link')) }
}

/** how to draw a fenced block: its text, and the language its fence names ('' for none) */
export function lookOf(text: string, lang = ''): Look {
  if (!WORDS.has(lang.toLowerCase())) return 'code'
  const lines = text.split(/\r?\n/)
  if (laidOut(lines.filter((l) => l.trim()))) return 'code'
  let code = 0, sentences = 0, odd = 0
  let above = '' // the line right above, when it stopped mid-sentence (a letter wrapped by hand)
  for (const line of lines) {
    if (!line.trim()) { above = ''; continue }
    const { sentence, fits } = read(line)
    const b = bare(line)
    // the last: set in from the edge and not words, a program's body
    if (CODE.some((r) => r.test(b)) || gap(line) || (/^( {2,}|\t)/.test(line) && !fits)) code++
    else if (sentence) sentences++
    else if (!fits && above.length < 40) odd++
    above = ends(line) ? '' : line
  }
  if (!code && !odd && sentences) return 'prose'
  return code && code >= sentences ? 'code' : 'plain'
}

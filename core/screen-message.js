// fork: (Question card shows the message it refers to) the message a Claude Code agent wrote right above its
// question, read from its terminal screen while the question waits.
//
// Claude Code writes a model response to its log only once all of it is done: the words it wrote in the same response
// as its AskUserQuestion call reach the log when the question is answered, never while it waits. So a chat built from
// the log shows the question's card with nothing above it ("send the draft reply shown above?", and no draft). The
// screen has them: the "●" message blocks after the last tool step, up to the question's box. This reads them back as
// Markdown (screen read only: no key is ever pressed; Nothing that risks a ban, docs/agents-and-terms.md).

// a line that starts a message block
const DOT = /^● /u;
// a tool call drawn in full ("● Bash(date)", "● mcp__x__y (MCP)(…)"): a step, not words
const CALL = /^● [\w:.-]+(?: \(MCP\))?\(/u;
// a tool step's result line
const RESULT = /^\s*⎿/u;
// Claude Code's folded tool steps: "Ran 1 shell command", "Read 1 file, ran 5 shell commands · 1 failed",
// "Searched for 1 pattern, listed 1 directory"
const PART = String.raw`[A-Za-z]+(?: [a-z]+)? \d+ [a-z]+(?: [a-z]+)?`;
const STEPS = new RegExp(String.raw`^  ${PART}(?:, ${PART})*(?: · \d+ failed)?(?: \(ctrl\+o to expand\))?\s*$`, "u");
const RULE = /^\s*─{8,}/u;
const QUOTE = /^▎ ?/u;
const ITEM = /^(?:[-*•] |\d{1,3}[.)] )/u;
// a step still running, drawn as a status line ("● Working · 7s…", REPL's call before it has a result; its dot blinks,
// so it is drawn without it half the time): not words
const BUSY = /^● [A-Z][\w ]{0,30} · (?:\d+[hm] )?\d+[smh]\b[^…\n]{0,40}…$/u;

/**
 * The message blocks right above an open question on a Claude Code screen, as Markdown.
 * @param {string} screen the terminal's screen (and any history above it), as `hc read` gives it
 * @param {number} [cols] its width; else the widest line (the box's rule spans it)
 * @returns {{ text: string, cut: boolean } | null} cut: its first block began above the screen's top, so only its
 *   blocks after that show
 */
export function messageAbove(screen, cols) {
  const lines = String(screen ?? "").replace(/\r/g, "").split("\n").map((l) => l.replace(/\s+$/u, ""));
  const width = cols || Math.max(0, ...lines.map((l) => [...l].length));
  // the question's box: the last rule line with a question under it, else the last rule line
  let end = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!RULE.test(lines[i])) continue;
    if (end < 0) end = i;
    if (/^\s*[☐☒✔]/u.test(lines[i + 1] ?? "")) { end = i; break; }
  }
  // where Claude Code's input box starts (a rule) when no question is drawn: everything above
  if (end < 0) return null;
  // the blocks above it, newest last: { kind: "text" | "step" | "other", lines }
  const blocks = [];
  let cur = null;
  for (let i = 0; i < end; i++) {
    const l = lines[i];
    if (!l.trim()) { if (cur?.kind === "text") cur.lines.push(""); continue; }
    if (DOT.test(l)) { cur = { kind: CALL.test(l) || BUSY.test(l) ? "step" : "text", lines: [l.slice(2)] }; blocks.push(cur); continue; }
    if (!l.startsWith(" ")) { cur = { kind: "other", lines: [] }; blocks.push(cur); continue; }
    if (RESULT.test(l)) { if (cur) cur.kind = "step"; else blocks.push((cur = { kind: "step", lines: [] })); continue; }
    if (STEPS.test(l) && !(lines[i - 1] ?? "").trim()) { cur = { kind: "step", lines: [] }; blocks.push(cur); continue; }
    // (Previews show in the chat) the same status line while its blinking dot is off: "  Working · 53s…"
    if (BUSY.test(`● ${l.trim()}`) && !(lines[i - 1] ?? "").trim()) { cur = { kind: "step", lines: [l.trim()] }; blocks.push(cur); continue; }
    // the screen's top cut a block: its lines before the first "●" are of no known block
    if (!cur) { cur = { kind: "cut", lines: [] }; blocks.push(cur); continue; }
    if (cur.kind === "text") cur.lines.push(l.startsWith("  ") ? l.slice(2) : l.trimStart());
  }
  const text = [];
  let i = blocks.length - 1;
  // (Previews show in the chat) a step still running after the words (REPL's AskUserQuestion call) is no message
  while (i >= 0 && blocks[i].kind === "step" && blocks[i].lines.length === 1 && BUSY.test(`● ${blocks[i].lines[0]}`)) i--;
  for (; i >= 0 && blocks[i].kind === "text"; i--) text.unshift(blocks[i]);
  if (!text.length) return null;
  const md = text.map((b) => markdown(b.lines, width)).filter(Boolean).join("\n\n");
  return md ? { text: md, cut: i >= 0 && blocks[i].kind === "cut" } : null;
}

/** A block's screen lines (gutter gone) as Markdown: lines the screen wrapped joined again, ▎ lines a quote. */
function markdown(lines, width) {
  const out = [];
  // the line before and how wide its gutter was on screen: a line the screen wrapped filled it to the edge
  let prev = null;
  for (const raw of lines) {
    const quote = QUOTE.test(raw);
    const l = quote ? raw.replace(QUOTE, "") : raw;
    const lead = quote ? "> " : "";
    if (!l.trim()) { out.push(quote ? ">" : ""); prev = null; continue; }
    const first = l.trimStart().split(/\s/u)[0];
    // on screen each of these lines had "  " (and "▎ ") before it
    const wrapped = prev && prev.quote === quote && !ITEM.test(l.trimStart()) && prev.len + 1 + [...first].length > width - 2;
    // a list item's next lines are indented under its words
    const under = prev && prev.quote === quote && prev.item && /^ {2,}\S/u.test(l) && !ITEM.test(l.trimStart());
    if (wrapped || under) {
      out[out.length - 1] += ` ${l.trim()}`;
      prev = { quote, len: 2 + (quote ? 2 : 0) + [...l].length, item: prev.item };
      continue;
    }
    // a line break the agent wrote (the screen didn't wrap it there): kept, as Markdown's hard break
    if (prev && prev.quote === quote && !ITEM.test(l.trimStart())) out[out.length - 1] += "  ";
    out.push(lead + l);
    prev ={ quote, len: 2 + (quote ? 2 : 0) + [...l].length, item: ITEM.test(l.trimStart()) };
  }
  return out.join("\n").replace(/^\n+|\n+$/g, "").replace(/\n{3,}/g, "\n\n");
}

/**
 * Whether a Claude Code log lacks the words its open question came with: nothing it said after the turn's last tool
 * step (or the person's message), so they are still only on its screen.
 * @param {any[]} items the chat's items (core/chat-log.js), oldest first
 */
export function logLacksIt(items) {
  for (let i = (items?.length ?? 0) - 1; i >= 0; i--) {
    const k = items[i]?.kind;
    if (k === "agent" && items[i].text) return false;
    if (k === "tools" || k === "user" || k === "artifact" || k === "app" || k === "sent") return true;
  }
  return true;
}

/** Whether the log has caught up: its last words are the screen's (the same words, spaces and quote marks aside). */
export function sameWords(a, b) {
  const w = (s) => String(s ?? "").replace(/[>*_`#▎●]/gu, "").replace(/\s+/gu, " ").trim();
  return !!w(a) && w(a) === w(b);
}

// (Previews show in the chat) Claude Code draws a Markdown picture as its words and its path, "The sign
// (/tmp/x/sign.png)", and a link the same way, so the words read back from a screen have lost the picture. These name
// a local picture, video or PDF: a path in brackets, or a path standing alone, of a kind the chat shows
// (core/chat-view.js mediaKind).
const MEDIA = /\.(?:png|jpe?g|gif|webp|avif|bmp|svg|mp4|m4v|webm|mov|ogv|pdf)$/iu;
const PATH = "(?:~\\/|\\/(?!\\/))[^\\s()\\[\\]<>\"'`]+";
const IN_BRACKETS = new RegExp(String.raw`(?<!\])\((${PATH})\)`, "gu");
const BARE = new RegExp(String.raw`(^|\s)(${PATH})(?=$|[\s,;:!?]|\.(?:\s|$))`, "gu");

/**
 * The screen's words with each local picture, video or PDF they name written as a Markdown picture again, for
 * core/chat-view.js mediaIn to show it under them as the logged message's would be: "The sign (/x/sign.png)" →
 * "![The sign](/x/sign.png)"; a path alone, or in brackets inside a sentence, → "![](path)". Only a path `exists` says
 * is there (the agent's machine's file, as the chat serves only those); code stays as it is.
 * @param {string} text Markdown, as messageAbove gives it
 * @param {(path: string) => boolean} [exists]
 */
export function screenMedia(text, exists = () => true) {
  const ok = (p) => MEDIA.test(p) && !p.split("/").includes("..") && exists(p);
  const parts = String(text ?? "").split(/(`+[^`]*`+)/u);
  return parts.map((part, n) => {
    if (n % 2) return part;
    return part.split("\n").map((line) => {
      // "The sign (/x/sign.png)": the words before it are its caption when they are a short label, not a sentence
      const whole = line.match(new RegExp(String.raw`^(\s*(?:>\s*)?(?:[-*•]\s+|\d{1,3}[.)]\s+)?)([^()\n]{1,60}?)\s*\((${PATH})\)\s*$`, "u"));
      const label = whole?.[2].trim().replace(/:$/u, "") ?? "";
      if (whole && ok(whole[3]) && label.length <= 40 && !/[.!?,;]/u.test(label) && !whole[2].includes("](")) return `${whole[1]}![${label.replace(/[[\]]/gu, "")}](${whole[3]})`;
      let out = line.replace(IN_BRACKETS, (all, p) => (ok(p) ? `![](${p})` : all));
      // a path written out in the words (not one just made a picture)
      out = out.replace(BARE, (all, lead, p) => {
        const path = p.replace(/[.,;:]+$/u, "");
        return ok(path) ? `${lead}![](${path})${p.slice(path.length)}` : all;
      });
      return out;
    }).join("\n");
  }).join("");
}

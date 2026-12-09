// fork: (Question card shows the message it refers to) Claude Code logs the words it wrote with its AskUserQuestion
// call only once the question is answered: until then the chat shows them from the agent's screen, right above the
// question's card, and the logged message takes their place after the answer, never both.
import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Compat } from "./compat.ts";
import { Chats } from "./chats.ts";
import * as CL from "../core/chat-log.js";
const { LOG, Conversation, records } = CL as any;

const at = (s: number) => new Date(Date.UTC(2026, 11, 7, 13, 27, s)).toISOString();
const ms = (s: number) => Date.parse(at(s));
const user = (id: string, content: any, s: number) => ({ parentUuid: null, isSidechain: false, type: "user", message: { role: "user", content }, uuid: id, timestamp: at(s) });
const said = (id: string, content: any[], s: number) => ({ parentUuid: null, isSidechain: false, type: "assistant", uuid: id, timestamp: at(s),
  message: { model: "claude-haiku-5-5", id: `m${id}`, type: "message", role: "assistant", content, stop_reason: "tool_use" } });
const result = (cid: string, content: string, s: number) => user(`r${cid}`, [{ tool_use_id: cid, type: "tool_result", content }], s);
const QUESTION = { questions: [{ question: "Should I send the draft reply shown above to Sabrina?", header: "Send reply", options: [{ label: "Send it" }, { label: "Change it first" }, { label: "Hold" }], multiSelect: false }] };

async function conv(lines: unknown[]) {
  const dir = mkdtempSync(join(tmpdir(), "above-"));
  const f = join(dir, "log.jsonl");
  writeFileSync(f, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const out = await new Response(Bun.spawn(["sh", "-c", LOG, "log", "tail", f, "0"], { stdout: "pipe", stderr: "ignore" }).stdout).text();
  rmSync(dir, { recursive: true });
  const c = new Conversation("claude");
  c.feed(records(out).records);
  return c;
}

// the log while the question waits, as the throwaway Claude Code 2.1.337 wrote it: the turn's Bash call and its result, then nothing
const waiting = [
  user("p1", "Run date, write a summary and a draft reply to Sabrina, then ask whether to send it.", 0),
  said("a1", [{ type: "tool_use", id: "c1", name: "Bash", input: { command: "date" } }], 2), result("c1", "Mon Dec  7 08:27:29 AM EST 2026", 3),
];
const DRAFT = "**Summary:** Sabrina asks for a refund.\n\n**Draft reply**\n\n> Hi Sabrina,\n>\n> Thanks for writing.";
const answered = [...waiting,
  said("a2", [{ type: "text", text: DRAFT }], 5), said("a2", [{ type: "tool_use", id: "c2", name: "AskUserQuestion", input: QUESTION }], 5),
  result("c2", 'Your questions have been answered: "Should I send the draft reply shown above to Sabrina?"="Send it".', 20),
];

const ASK = { id: "t1.1796650000.42", terminal: "t1", at: ms(6), req: { tool_name: "AskUserQuestion", tool_input: QUESTION }, words: null as any };
function compat(open: boolean) {
  const c = new Compat() as any;
  const words = { kind: "questions", title: QUESTION.questions[0].question, questions: [{ text: QUESTION.questions[0].question, header: "Send reply", multi: false, options: QUESTION.questions[0].options.map((o) => ({ name: o.label })) }] };
  const ask = { ...ASK, words };
  c.asks = { of: (t: string) => (open && t === "t1" ? [ask] : []), open: new Map(open ? [[ask.id, ask]] : []) };
  c.screenAbove = (a: string) => (a === "t1" ? { ask: ASK.id, text: "Summary: Sabrina asks for a refund.\n\nDraft reply\n\n> Hi Sabrina,\n>\n> Thanks for writing.", cut: false } : null);
  c.chats.set("SHOP-4/worker", "t1");
  return c;
}
const term = { state: "live", labels: { "shepherdr.task": "shop#4" }, status: { state: "blocked" } };
const reader = (c: any) => ({ conv: c, start: 0, machine: null, addr: "t1", kind: "claude" });
const shown = (chat: any) => chat.messages.map((m: any) => m.question ? `card:${m.question.title}` : m.fromScreen ? `screen:${m.text.split("\n")[0]}` : m.text ? `said:${m.text.split("\n")[0]}` : m.activity ? "tools" : m.id);

test("while the question waits, the words from its screen show right above its card", async () => {
  const chat = compat(true).chat("SHOP-4/worker", reader(await conv(waiting)), term);
  const list = shown(chat);
  const i = list.indexOf("screen:Summary: Sabrina asks for a refund.");
  expect(i).toBeGreaterThan(-1);
  expect(list[i + 1]).toBe("card:Should I send the draft reply shown above to Sabrina?");
  expect(chat.messages[i].who).toBe("agent");
  expect(chat.messages[i].fromScreen).toEqual({});
});

test("once answered, the logged message shows and the screen's copy is gone", async () => {
  const chat = compat(false).chat("SHOP-4/worker", reader(await conv(answered)), { ...term, status: { state: "working" } });
  const list = shown(chat);
  expect(list.filter((x: string) => x.startsWith("screen:"))).toEqual([]);
  expect(list).toContain("said:**Summary:** Sabrina asks for a refund.");
});

test("the log catching up before the card closes: never both", async () => {
  // the words are in the log (a later Claude Code may write them sooner) while the ask still shows
  const early = [...waiting, said("a2", [{ type: "text", text: DRAFT }], 5)];
  const list = shown(compat(true).chat("SHOP-4/worker", reader(await conv(early)), term));
  expect(list.filter((x: string) => x.startsWith("screen:"))).toEqual([]);
  expect(list).toContain("said:**Summary:** Sabrina asks for a refund.");
  expect(list).toContain("card:Should I send the draft reply shown above to Sabrina?");
});

test("another question's screen words never go above this one's card; a Codex chat never reads them", async () => {
  const c = compat(true);
  c.screenAbove = () => ({ ask: "t1.1.other", text: "Old words", cut: false });
  expect(shown(c.chat("SHOP-4/worker", reader(await conv(waiting)), term)).filter((x: string) => x.startsWith("screen:"))).toEqual([]);
  const d = compat(true);
  expect(shown(d.chat("SHOP-4/worker", { ...reader(await conv(waiting)), kind: "codex" }, term)).filter((x: string) => x.startsWith("screen:"))).toEqual([]);
});

test("the chat follower reads the screen (the core's read, no keys) only while a question waits and the log lacks the words", async () => {
  const screen = readFileSync(join(import.meta.dir, "..", "core", "fixtures", "screen-message", "claude-haiku-question.txt"), "utf8");
  const calls: any[] = [];
  const hub: any = { on() {}, terminals: new Map(), call: async (m: string, p: any) => { calls.push([m, p]); return { text: screen, how: "screen" }; } };
  const chats = new Chats(hub) as any;
  let asking: string | null = ASK.id;
  chats.asking = () => asking;
  const f: any = { reader: { kind: "claude", conv: await conv(waiting) } };
  const t = { state: "live", cols: 200 };
  expect(await chats.lookAbove("t1", f, t)).toBe(true);
  expect(calls).toEqual([["terminal.read", { terminal: "t1", lines: 400 }]]);
  expect(f.above.ask).toBe(ASK.id);
  expect(f.above.text.startsWith("Ticket summary\n\nSabrina reports")).toBe(true);
  // read again only after a while
  expect(await chats.lookAbove("t1", f, t)).toBe(false);
  expect(calls.length).toBe(1);
  // the log has them now: gone, and no read
  f.reader.conv = await conv(answered);
  expect(await chats.lookAbove("t1", f, t)).toBe(true);
  expect(f.above).toBeNull();
  // no question: nothing read
  f.reader.conv = await conv(waiting);
  asking = null;
  expect(await chats.lookAbove("t1", f, t)).toBe(false);
  expect(calls.length).toBe(1);
  // Codex: never
  asking = ASK.id;
  expect(await chats.lookAbove("t1", { reader: { kind: "codex", conv: f.reader.conv } }, t)).toBe(false);
  expect(calls.length).toBe(1);
});

// fork: (Previews show in the chat) the screen draws a Markdown picture as "words (path)": the chat shows the picture
// and the PDF under the words, served because the chat names them, only when the file is there
test("the pictures and PDFs named in the screen's words show under them, as files the chat serves", async () => {
  const dir = mkdtempSync(join(tmpdir(), "above-media-"));
  writeFileSync(join(dir, "sign.png"), "png");
  writeFileSync(join(dir, "sign.pdf"), "%PDF-1.4");
  const c = compat(true);
  c.screenAbove = () => ({ ask: ASK.id, text: `Here is the sign:\n\nThe sign (${dir}/sign.png)\n\nThe PDF (${dir}/sign.pdf)\n\nGone (${dir}/gone.png)`, cut: false });
  const chat = c.chat("SHOP-4/worker", reader(await conv(waiting)), term);
  const i = chat.messages.findIndex((m: any) => m.id === `above:${ASK.id}`);
  expect(chat.messages[i].text).toBe(`Here is the sign:\n\nGone (${dir}/gone.png)`);
  expect(chat.messages[i].fromScreen).toEqual({});
  expect(chat.messages.slice(i + 1, i + 3).map((m: any) => m.file)).toEqual([{ name: "sign.png", path: `${dir}/sign.png`, alt: "The sign" }, { name: "sign.pdf", path: `${dir}/sign.pdf`, alt: "The PDF" }]);
  expect(chat.messages[i + 3].question?.title).toBe(QUESTION.questions[0].question);
  expect(c.fileOf("SHOP-4/worker", `${dir}/sign.pdf`)).toBe(`${dir}/sign.pdf`);
  expect(c.fileOf("SHOP-4/worker", `${dir}/gone.png`)).toBeNull();
  rmSync(dir, { recursive: true });
});

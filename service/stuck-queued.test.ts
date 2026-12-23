// fork: (Fix message stuck on Queued) a new agent's first message is the person's own, held while it started: the log says
// it went in (first user message, not logged in, /login, the answer), so the chat shows it as theirs with the page's id.
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Compat } from "./compat.ts";
import { forgetOwnFirst } from "./own-first.ts";
import * as CL from "../core/chat-log.js";
const { LOG, Conversation, records } = CL as any;

const T0 = Date.now() - 60_000;
const at = (s: number) => new Date(T0 + s * 1000).toISOString();
const user = (id: string, content: string, s: number) => ({ parentUuid: null, isSidechain: false, type: "user", message: { role: "user", content }, uuid: id, timestamp: at(s), origin: { kind: "human" } });
const said = (id: string, words: string, s: number, more = {}) => ({ parentUuid: null, isSidechain: false, type: "assistant", uuid: id, timestamp: at(s), ...more,
  message: { model: "claude-opus-5-6", id: `m${id}`, type: "message", role: "assistant", content: [{ type: "text", text: words }], stop_reason: "end_turn" } });
const login = [
  { parentUuid: null, isSidechain: false, type: "system", subtype: "local_command", uuid: "l1", timestamp: at(60), content: "<command-name>/login</command-name>\n<command-message>login</command-message>\n<command-args></command-args>" },
  { parentUuid: null, isSidechain: false, type: "system", subtype: "local_command", uuid: "l2", timestamp: at(61), content: "<local-command-stdout>Login successful</local-command-stdout>" },
];
const HANDOFF = "You are taking over this tab from claude-code (t1), which was restarted. Its last screen is saved in /tmp/x.txt.";

async function conv(lines: unknown[]) {
  const dir = mkdtempSync(join(tmpdir(), "stuck-queued-"));
  const f = join(dir, "log.jsonl");
  writeFileSync(f, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const out = await new Response(Bun.spawn(["sh", "-c", LOG, "log", "tail", f, "0"], { stdout: "pipe", stderr: "ignore" }).stdout).text();
  rmSync(dir, { recursive: true });
  const c = new Conversation("claude");
  c.feed(records(out).records);
  return c;
}
/** the chat of agent t9 (started from `template`), after the page sent `sent` */
async function rows(lines: unknown[], template: string | null, sent: string[], labels = {}, path = `/log/${crypto.randomUUID()}`) {
  const compat = new Compat() as any;
  compat.chats.set("p:sp1", "t9");
  for (const [i, text] of sent.entries()) compat.noteSend("t9", { cid: `c${i}`, text, files: [], at: T0 + 100 });
  const chat = compat.chat("p:sp1", { conv: await conv(lines), start: 0, machine: null, addr: "t9", kind: "claude", path }, { template, labels });
  return chat.messages.map((m: any) => (m.brief ? `brief ${m.brief.label}` : m.error ? `error ${m.text}` : `${m.who}${m.cid ? ` (${m.cid})` : ""}: ${m.text}`));
}
const LOGGED_OUT = said("e0", "Not logged in · Please run /login", 1, { isApiErrorMessage: true });

for (const template of ["shepherdr-handoff-77", "shepherdr-reset-77", "assistant"])
  test(`the person's message is a new agent's first (${template}): theirs, with the page's id`, async () => {
    expect(await rows([user("u0", "hi", 0.5), LOGGED_OUT, ...login, said("a0", "Hello!", 75)], template, ["hi"]))
      .toEqual(["you (c0): hi", "error Not logged in · Please run /login", "agent: Hello!"]);
  });

test("a real handoff keeps its line, before the person's message or after it", async () => {
  expect(await rows([user("u0", HANDOFF, 0), said("a0", "Ready.", 0.2), user("u1", "hi", 1), said("a1", "Hello!", 2)], "shepherdr-handoff-77", ["hi"]))
    .toEqual(["brief Handoff from the previous agent", "agent: Ready.", "you (c0): hi", "agent: Hello!"]);
  expect(await rows([user("u0", "hi", 0.5), said("a0", "Hello!", 1), user("u1", `You are Shepherdr.\n\n${HANDOFF}`, 2), said("a1", "Ready.", 3)], "shepherdr-handoff-77", ["hi"]))
    .toEqual(["you (c0): hi", "agent: Hello!", "brief Handoff from the previous agent", "agent: Ready."]);
});

test("a first message typed in its terminal is the person's too, never a handoff", async () => {
  expect(await rows([user("u0", "hi", 0.5), said("a0", "Hello!", 1), user("u1", "and now?", 2)], "shepherdr-handoff-77", []))
    .toEqual(["you: hi", "agent: Hello!", "you: and now?"]);
});

test("instructions alone stay a quiet New session line", async () => {
  expect(await rows([user("u0", "You are Shepherdr in one space.", 0), said("a0", "Ready.", 1)], "assistant", [])).toEqual(["brief New session", "agent: Ready."]);
});

test("still theirs after the service restarts and forgets what pages sent", async () => {
  const lines = [user("u0", "hi", 0.5), said("a0", "Hello!", 1)], path = "/log/restart";
  await rows(lines, "assistant", ["hi"], {}, path);
  forgetOwnFirst();
  expect(await rows(lines, "assistant", [], {}, path)).toEqual(["you: hi", "agent: Hello!"]);
});

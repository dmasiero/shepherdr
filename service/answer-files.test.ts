// fork: (Files answer an open question) a question answered from the chat box with files: Claude Code logs the answer
// (AskUserQuestion's tool result) as the words, then each file's path on a line of its own. The chat shows the words as
// your message and each file under it as a sent message's files show (a picture's thumbnail, a file's chip), once.
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Compat, answerFiles } from "./compat.ts";
import * as CL from "../core/chat-log.js";
const { LOG, Conversation, records } = CL as any;

const at = (s: number) => new Date(Date.UTC(2026, 11, 8, 9, 0, s)).toISOString();
const Q = "Pay $2,213.64 to Chase from checking ending 7788?";
const PIC = "/home/doug/.config/herdr-app/data/chat-attach/web-mq1-statement.png";
const PDF = "/var/put/p1/web-mq2-statement.pdf";

async function conv(lines: unknown[]) {
  const dir = mkdtempSync(join(tmpdir(), "answer-files-"));
  const f = join(dir, "log.jsonl");
  writeFileSync(f, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const out = await new Response(Bun.spawn(["sh", "-c", LOG, "log", "tail", f, "0"], { stdout: "pipe", stderr: "ignore" }).stdout).text();
  rmSync(dir, { recursive: true });
  const c = new Conversation("claude");
  c.feed(records(out).records);
  return c;
}

test("an answer's file paths are its files, the rest its words", () => {
  expect(answerFiles(`Check the due date\n\n${PIC}\n\n${PDF}`)).toEqual({ text: "Check the due date", paths: [PIC, PDF] });
  expect(answerFiles(`${PIC}`)).toEqual({ text: "", paths: [PIC] });
  // a path the person typed, not one the box put up, stays words
  expect(answerFiles("look at /etc/hosts")).toEqual({ text: "look at /etc/hosts", paths: [] });
  expect(answerFiles("/etc/hosts")).toEqual({ text: "/etc/hosts", paths: [] });
  expect(answerFiles("/a/../web-1-x.png")).toEqual({ text: "/a/../web-1-x.png", paths: [] });
});

test("a question answered with words and files: one message of yours, its files under it", async () => {
  const answer = `Check the due date first\n\n${PIC}\n\n${PDF}`;
  const line = (type: string, uuid: string, s: number, message: unknown, more: object = {}) => ({ parentUuid: null, isSidechain: false, type, message, uuid, timestamp: at(s), ...more });
  const c = await conv([
    line("user", "u0", 0, { role: "user", content: "pay my chase bill" }),
    line("assistant", "a0", 1, { model: "claude-opus-5-5", id: "m0", type: "message", role: "assistant", content: [{ type: "tool_use", id: "tu1", name: "AskUserQuestion", input: { questions: [{ question: Q, header: "Pay", options: [{ label: "Yes, pay it" }, { label: "No" }] }] } }] }),
    line("user", "u1", 9, { role: "user", content: [{ type: "tool_result", tool_use_id: "tu1", content: `User has answered your questions: "${Q}"="${answer}". You can now continue with the user's answers in mind.` }] },
      { toolUseResult: { questions: [{ question: Q, options: [{ label: "Yes, pay it" }, { label: "No" }] }], answers: { [Q]: answer } } }),
    line("assistant", "a1", 12, { model: "claude-opus-5-5", id: "m1", type: "message", role: "assistant", content: [{ type: "text", text: "The statement says it's due Friday, Dec 11." }], stop_reason: "end_turn" }),
  ]);
  const compat = new Compat() as any;
  const chat = compat.chat("p:local:notes", { conv: c, start: 0, machine: null, addr: "t9", kind: "claude" }, {});
  const rows = chat.messages.filter((m: any) => m.who === "you").map((m: any) => (m.file ? `file ${m.file.path}` : `you: ${m.text}`));
  expect(rows).toEqual(["you: pay my chase bill", "you: Check the due date first", `file ${PIC}`, `file ${PDF}`]);
  // the files are ones this chat names: /api/file serves them
  expect(compat.fileOf("p:local:notes", PIC)).toBe(PIC);
  expect(compat.fileOf("p:local:notes", PDF)).toBe(PDF);
});

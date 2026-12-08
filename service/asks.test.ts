import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// a throwaway app home: never the real data/chat-asks
const home = mkdtempSync(join(tmpdir(), "shep-asks-"));
process.env.HERDR_APP_HOME = home;
const dir = join(home, "data", "chat-asks");
for (const d of ["req", "ans", "end", "open"]) mkdirSync(join(dir, d), { recursive: true });
const { Asks } = await import("./asks.ts");
const { Compat } = await import("./compat.ts");

const put = (id: string, req: unknown) => writeFileSync(join(dir, "req", `${id}.json`), JSON.stringify(req));

test("a permission becomes a card, and Allow answers the hook as the window's card does", () => {
  put("t5.100.1", { tool_name: "Bash", tool_input: { command: "npm test", description: "Run the tests" }, cwd: "/x" });
  const asks = new Asks();
  asks.start();
  expect(asks.of("t5").length).toBe(1);
  // #1078: marked seen, so a Codex hook knows a card shows it (else Codex asks in its terminal in seconds)
  expect(existsSync(join(dir, "seen", "t5.100.1"))).toBe(true);
  const q = new Compat().question(asks.of("t5")[0], "p:sp1");
  // 3.2's permission card: the request in the agent's own words, Allow once and Decline
  expect(q).toMatchObject({ title: "Run a command", kind: "Question", command: "Run the tests\nnpm test", choices: [{ label: "Allow once" }, { label: "Decline" }] });
  asks.answer("t5.100.1", { choice: 0 });
  expect(JSON.parse(readFileSync(join(dir, "ans", "t5.100.1.json"), "utf8")).hookSpecificOutput.decision.behavior).toBe("allow");
  expect(readFileSync(join(dir, "end", "t5.100.1"), "utf8")).toBe("Allowed on the web\n");
  expect(asks.of("t5").length).toBe(0);
});

test("a question's pick goes back as its answer; a plan sent back says why", async () => {
  put("t6.100.1", { tool_name: "AskUserQuestion", tool_input: { questions: [{ question: "Which color?", header: "Color", options: [{ label: "Red (Recommended)" }, { label: "Blue" }] }] } });
  put("t7.100.1", { tool_name: "ExitPlanMode", tool_input: { plan: "1. Do it" } });
  const asks = new Asks();
  asks.start();
  const q = new Compat().question(asks.of("t6")[0], "x/worker");
  expect(q.choices.map((c) => c.label)).toEqual(["Red", "Blue"]);
  asks.answer("t6.100.1", { choice: 1 });
  const a = JSON.parse(readFileSync(join(dir, "ans", "t6.100.1.json"), "utf8"));
  expect(a.hookSpecificOutput.decision.updatedInput.answers).toEqual({ "Which color?": "Blue" });
  asks.answer("t7.100.1", { choice: 1 });
  const p = JSON.parse(readFileSync(join(dir, "ans", "t7.100.1.json"), "utf8"));
  expect(p.hookSpecificOutput.decision).toMatchObject({ behavior: "deny" });
  await expect(asks.answer("t7.100.1", { choice: 0 })).rejects.toThrow();
  expect(existsSync(join(dir, "end", "t7.100.1"))).toBe(true);
});

test("several questions: one card with a part for each, answered all at once in order", async () => {
  put("t9.100.1", { tool_name: "AskUserQuestion", tool_input: { questions: [
    { question: "Which color?", header: "Color", options: [{ label: "Red (Recommended)" }, { label: "Blue" }] },
    { question: "Which sizes?", header: "Size", multiSelect: true, options: [{ label: "S" }, { label: "M" }] }] } });
  const asks = new Asks();
  asks.start();
  const q = new Compat().question(asks.of("t9")[0], "p:sp1");
  expect(q).toMatchObject({ title: "2 questions", parts: [{ title: "Which color?", header: "Color", choices: [{ label: "Red", recommended: true }, { label: "Blue" }] }, { title: "Which sizes?", multi: true }] });
  await expect(asks.answer("t9.100.1", { answers: ["Red"] })).rejects.toThrow();
  asks.answer("t9.100.1", { answers: ["Red", "S, M"] });
  const out = JSON.parse(readFileSync(join(dir, "ans", "t9.100.1.json"), "utf8")).hookSpecificOutput.decision;
  expect(out.updatedInput.answers).toEqual({ "Which color?": "Red", "Which sizes?": "S, M" });
});

// GitHub #573: a card closed without an answer, as Esc in Claude's prompt; Claude hears it was declined and goes on.
test("Dismiss closes a question, a permission or a plan without an answer, and says so", () => {
  put("t40.100.1", { tool_name: "AskUserQuestion", tool_input: { questions: [{ question: "Rerun CI?", header: "CI", options: [{ label: "Yes" }, { label: "No" }] }] } });
  put("t41.100.1", { tool_name: "Bash", tool_input: { command: "rm -rf build" } });
  put("t42.100.1", { tool_name: "ExitPlanMode", tool_input: { plan: "1. Do it" } });
  const asks = new Asks();
  asks.start();
  const said: Record<string, string> = {};
  for (const id of ["t40.100.1", "t41.100.1", "t42.100.1"]) {
    asks.answer(id, { dismiss: true });
    const d = JSON.parse(readFileSync(join(dir, "ans", `${id}.json`), "utf8")).hookSpecificOutput.decision;
    expect(d.behavior).toBe("deny");
    expect(d.updatedInput).toBeUndefined();
    expect(d.interrupt).toBeUndefined();
    said[id] = d.message;
    expect(readFileSync(join(dir, "end", id), "utf8")).toBe("Dismissed on the web\n");
  }
  expect(said["t40.100.1"]).toMatch(/dismissed.*carry on/i);
  expect(said["t41.100.1"]).toMatch(/dismissed.*don't do it/i);
  expect(said["t42.100.1"]).toMatch(/dismissed.*plan isn't approved/i);
  for (const t of ["t40", "t41", "t42"]) expect(asks.of(t).length).toBe(0);
  expect(asks.endsOf("t41").at(-1)?.how).toBe("Dismissed on the web");
});

// The web served from another machine than the agent's: its asks wait in its own machine's data/chat-asks, read and
// answered through herdr-core's link (machine.exec there; here a sh on a second throwaway home).
test("another machine's ask: a card here, answered there", async () => {
  const there = mkdtempSync(join(tmpdir(), "shep-asks-m3-"));
  const td = join(there, "data", "chat-asks");
  for (const d of ["req", "ans", "end"]) mkdirSync(join(td, d), { recursive: true });
  writeFileSync(join(td, "req", "t12.1700000000.7.json"), JSON.stringify({ tool_name: "Bash", tool_input: { command: "npm\ttest", description: "Run\nthe tests" } }));
  const calls: any[] = [];
  const hub: any = {
    async call(method: string, p: any) {
      calls.push({ method, ...p });
      const r = Bun.spawnSync(p.argv, { env: { ...process.env, HERDR_APP_HOME: there }, stdin: p.input ? Buffer.from(p.input, "base64") : "ignore" });
      return { code: r.exitCode, stdout: Buffer.from(r.stdout).toString("base64") };
    },
  };
  const asks = new Asks();
  asks.remote(hub, () => ["m3/t12"]);
  await (asks as any).poll();
  const [a] = asks.of("m3/t12");
  expect(a).toMatchObject({ id: "m3/t12.1700000000.7", machine: "m3", local: "t12.1700000000.7" });
  expect(a.req.tool_input.command).toBe("npm\ttest");
  // #1078: marked seen there, so a Codex hook knows a card shows it and keeps waiting
  expect(existsSync(join(td, "seen", "t12.1700000000.7"))).toBe(true);
  expect(calls[0]).toMatchObject({ method: "machine.exec", on: "m3" });
  // what is open here stays across a read of this machine's own
  (asks as any).read();
  expect(asks.of("m3/t12").length).toBe(1);
  await asks.answer(a.id, { choice: 0 });
  expect(JSON.parse(readFileSync(join(td, "ans", "t12.1700000000.7.json"), "utf8")).hookSpecificOutput.decision.behavior).toBe("allow");
  expect(readFileSync(join(td, "end", "t12.1700000000.7"), "utf8")).toBe("Allowed on the web\n");
  expect(asks.of("m3/t12").length).toBe(0);
  expect(asks.endsOf("m3/t12")[0]).toMatchObject({ how: "Allowed on the web" });
});

test("another machine's ask answered there first: it closes here with how", async () => {
  const there = mkdtempSync(join(tmpdir(), "shep-asks-m4-"));
  const td = join(there, "data", "chat-asks");
  for (const d of ["req", "ans", "end"]) mkdirSync(join(td, d), { recursive: true });
  writeFileSync(join(td, "req", "t13.1700000000.8.json"), JSON.stringify({ tool_name: "Bash", tool_input: { command: "ls" } }));
  const hub: any = { async call(_m: string, p: any) {
    const r = Bun.spawnSync(p.argv, { env: { ...process.env, HERDR_APP_HOME: there }, stdin: "ignore" });
    return { code: r.exitCode, stdout: Buffer.from(r.stdout).toString("base64") };
  } };
  const asks = new Asks();
  asks.remote(hub, () => ["m4/t13"]);
  await (asks as any).poll();
  expect(asks.of("m4/t13").length).toBe(1);
  writeFileSync(join(td, "end", "t13.1700000000.8"), "Answered in the terminal\n");
  rmSync(join(td, "req", "t13.1700000000.8.json"));
  await (asks as any).poll();
  expect(asks.of("m4/t13").length).toBe(0);
  expect(asks.endsOf("m4/t13")[0]).toMatchObject({ how: "Answered in the terminal" });
  // once answered there, a card here says so
  writeFileSync(join(td, "req", "t13.1700000001.9.json"), JSON.stringify({ tool_name: "Bash", tool_input: { command: "ls" } }));
  await (asks as any).poll();
  rmSync(join(td, "req", "t13.1700000001.9.json"));
  await expect(asks.answer("m4/t13.1700000001.9", { choice: 0 })).rejects.toThrow("answered already");
});

test("an agent asking with a card needs you once: its card, not a second need for its waiting too", () => {
  put("t21.100.1", { tool_name: "AskUserQuestion", tool_input: { questions: [{ question: "Can I take the window?", header: "Go", options: [{ label: "Yes" }, { label: "No" }] }] } });
  const asks = new Asks();
  asks.start();
  const c = new Compat() as any;
  c.asks = asks;
  const row = { section: "needs", worker: "t21", ref: "SHEP-17", machine: "m3", folder: "/x", slug: "x", id: 17, title: "Reactions", sub: "Question for you" };
  const snap = c.snapshot({ host: "mini", user: "me", machines: [], spaces: [], sections: [], rows: [row, { ...row, worker: "t22", ref: "SHEP-18", id: 18 }] });
  // SHEP-17's card is its one need; SHEP-18 waits with no card
  expect(snap.needs.map((n: any) => [n.chat, n.id === "attention"])).toEqual([["m3:SHEP-18/worker", true], ["m3:SHEP-17/worker", false]]);
});

// SHEP-139: an option's preview shows on the card, and the answer carries it back (with the person's note) as Claude's
// own prompt does: updatedInput.annotations[question] = { preview, notes }.
test("a question's previews show on the card and go back with the pick and its note", async () => {
  put("t50.100.1", { tool_name: "AskUserQuestion", tool_input: { questions: [{ question: "Which layout?", header: "Layout",
    options: [{ label: "Grid", description: "Cards", preview: "+--+--+\n|a |b |\n+--+--+" }, { label: "List", preview: "- a\n- b" }] }] } });
  const asks = new Asks();
  asks.start();
  const q = new Compat().question(asks.of("t50")[0], "x/worker");
  expect(q.choices.map((c: any) => c.preview)).toEqual(["+--+--+\n|a |b |\n+--+--+", "- a\n- b"]);
  await asks.answer("t50.100.1", { choice: 1, note: "  keep it short " });
  const d = JSON.parse(readFileSync(join(dir, "ans", "t50.100.1.json"), "utf8")).hookSpecificOutput.decision;
  expect(d.updatedInput.answers).toEqual({ "Which layout?": "List" });
  expect(d.updatedInput.annotations).toEqual({ "Which layout?": { preview: "- a\n- b", notes: "keep it short" } });
});

// GitHub #1428: the web card sends each step as it was picked ({ choice }, { choices }), through the answer action, not
// as words: each must reach Claude as the option's name, never "[object Object]". Its body as cards.tsx sends it.
test("a several-question card's picks, through the answer action, reach Claude as the options' names", async () => {
  const { act } = await import("./actions.ts");
  put("t60.100.1", { tool_name: "AskUserQuestion", tool_input: { questions: [
    { question: "Which color?", header: "Color", options: [{ label: "Red (Recommended)" }, { label: "Blue" }] },
    { question: "Which sizes?", header: "Size", multiSelect: true, options: [{ label: "S" }, { label: "M" }, { label: "L" }] },
    { question: "Anything else?", header: "Else", options: [{ label: "No" }] }] } });
  const asks = new Asks();
  asks.start();
  const compat = { asks } as any;
  // a missing pick or an empty one is still refused
  await expect(act({} as any, { type: "answer", chat: "p:sp1", question: "t60.100.1", answers: [{ choice: 0 }, { choices: [] }, { choice: 0 }] }, compat)).rejects.toThrow("Answer every question first.");
  await expect(act({} as any, { type: "answer", chat: "p:sp1", question: "t60.100.1", answers: [{ choice: 9 }, { choices: [0] }, { choice: 0 }] }, compat)).rejects.toThrow("Answer every question first.");
  await act({} as any, { type: "answer", chat: "p:sp1", question: "t60.100.1", answers: [{ choice: 0 }, { choices: [0, 2] }, { other: "Ship it Friday" }] }, compat);
  const out = JSON.parse(readFileSync(join(dir, "ans", "t60.100.1.json"), "utf8")).hookSpecificOutput.decision;
  expect(out.updatedInput.answers).toEqual({ "Which color?": "Red", "Which sizes?": "S, L", "Anything else?": "Ship it Friday" });
});

test("a one-question card through the answer action: a pick, several picks, or typed words", async () => {
  const { act } = await import("./actions.ts");
  const q = { tool_name: "AskUserQuestion", tool_input: { questions: [{ question: "Which sizes?", header: "Size", multiSelect: true, options: [{ label: "S" }, { label: "M" }] }] } };
  put("t61.100.1", q); put("t62.100.1", q); put("t63.100.1", q);
  const asks = new Asks();
  asks.start();
  const compat = { asks } as any;
  await act({} as any, { type: "answer", chat: "p:sp1", question: "t61.100.1", choice: 1 }, compat);
  await act({} as any, { type: "answer", chat: "p:sp1", question: "t62.100.1", choices: [0, 1] }, compat);
  await act({} as any, { type: "answer", chat: "p:sp1", question: "t63.100.1", other: "XL" }, compat);
  const got = (id: string) => JSON.parse(readFileSync(join(dir, "ans", `${id}.json`), "utf8")).hookSpecificOutput.decision.updatedInput.answers["Which sizes?"];
  expect([got("t61.100.1"), got("t62.100.1"), got("t63.100.1")]).toEqual(["M", "S, M", "XL"]);
});

// fork: (Typed message answers an open question) the chat box's words answer another machine's question as its Other
// (cards.tsx typedInto, chat client answerTyped): through herdr-core's link, the hook's own answer, no keys typed
test("another machine's question answered with the chat box's words, as Other", async () => {
  const there = mkdtempSync(join(tmpdir(), "shep-asks-m5-"));
  const td = join(there, "data", "chat-asks");
  for (const d of ["req", "ans", "end"]) mkdirSync(join(td, d), { recursive: true });
  writeFileSync(join(td, "req", "t14.1700000000.9.json"), JSON.stringify({ tool_name: "AskUserQuestion", tool_input: { questions: [{ question: "Pay $2,213.64 to Chase?", header: "Pay", options: [{ label: "Yes, pay it" }, { label: "No" }] }] } }));
  const hub: any = { async call(_m: string, p: any) {
    const r = Bun.spawnSync(p.argv, { env: { ...process.env, HERDR_APP_HOME: there }, stdin: p.input ? Buffer.from(p.input, "base64") : "ignore" });
    return { code: r.exitCode, stdout: Buffer.from(r.stdout).toString("base64") };
  } };
  const asks = new Asks();
  asks.remote(hub, () => ["m5/t14"]);
  await (asks as any).poll();
  const { act } = await import("./actions.ts");
  await act({} as any, { type: "answer", chat: "m5:t14", question: "m5/t14.1700000000.9", other: "what is current balance of 7788?" }, { asks } as any);
  const d = JSON.parse(readFileSync(join(td, "ans", "t14.1700000000.9.json"), "utf8")).hookSpecificOutput.decision;
  expect(d.updatedInput.answers).toEqual({ "Pay $2,213.64 to Chase?": "what is current balance of 7788?" });
  expect(asks.of("m5/t14").length).toBe(0);
});

// fork: (Files answer an open question) the chat box's files with its words, as the question's Other: put where the
// asking agent is (as a send puts them: hc put to another machine), then their paths after the words in the answer.
// A copy that fails answers nothing.
test("the chat box's files answer a question as Other: here as they are, another machine's copied there first", async () => {
  const { act } = await import("./actions.ts");
  const { answerText } = await import("../web/plugins/chat/box-answer.ts");
  const attach = join(home, "data", "chat-attach");
  mkdirSync(attach, { recursive: true });
  const pic = join(attach, "web-mq1-statement.png"), pdf = join(attach, "web-mq2-statement.pdf");
  writeFileSync(pic, "png"); writeFileSync(pdf, "pdf");
  // here: the paths as they are, then the hook's answer is the words and those paths
  put("t70.100.1", { tool_name: "AskUserQuestion", tool_input: { questions: [{ question: "Pay it?", header: "Pay", options: [{ label: "Yes" }, { label: "No" }] }] } });
  const asks = new Asks();
  asks.start();
  const compat = { asks } as any;
  const r: any = await act({} as any, { type: "answer-files", chat: "p:sp1", question: "t70.100.1", attachments: [pic, pdf] }, compat);
  expect(r.paths).toEqual([pic, pdf]);
  await act({} as any, { type: "answer", chat: "p:sp1", question: "t70.100.1", other: answerText("Check the due date", r.paths) }, compat);
  const d = JSON.parse(readFileSync(join(dir, "ans", "t70.100.1.json"), "utf8")).hookSpecificOutput.decision;
  expect(d.updatedInput.answers).toEqual({ "Pay it?": `Check the due date\n\n${pic}\n\n${pdf}` });
  // never a file that wasn't put up from here
  put("t71.100.1", { tool_name: "AskUserQuestion", tool_input: { questions: [{ question: "Pay it?", header: "Pay", options: [{ label: "Yes" }] }] } });
  asks.start();
  await expect(act({} as any, { type: "answer-files", chat: "p:sp1", question: "t71.100.1", attachments: ["/etc/passwd"] }, compat)).rejects.toThrow("That file isn't one sent from here.");
  await expect(act({} as any, { type: "answer-files", chat: "p:sp1", question: "t-gone.1.1", attachments: [pic] }, compat)).rejects.toThrow("That question was answered already.");

  // another machine's: hc put to its agent, as a send does; one that fails (too big for the link) answers nothing
  const bin = mkdtempSync(join(tmpdir(), "shep-asks-hc-")), log = join(bin, "log");
  writeFileSync(join(bin, "hc"), `#!/bin/sh\necho "$@" >> ${log}\ncase "$3" in *big*) echo '{"error":{"message":"too big"}}' >&2; exit 1;; esac\nprintf '{"path":"/var/put/p1/%s"}' "\${3##*/}"\n`, { mode: 0o755 });
  const there = mkdtempSync(join(tmpdir(), "shep-asks-m6-")), td = join(there, "data", "chat-asks");
  for (const x of ["req", "ans", "end"]) mkdirSync(join(td, x), { recursive: true });
  writeFileSync(join(td, "req", "t15.1700000000.9.json"), JSON.stringify({ tool_name: "AskUserQuestion", tool_input: { questions: [{ question: "Pay it?", header: "Pay", options: [{ label: "Yes" }] }] } }));
  const hub: any = { async call(_m: string, p: any) {
    const x = Bun.spawnSync(p.argv, { env: { ...process.env, HERDR_APP_HOME: there }, stdin: p.input ? Buffer.from(p.input, "base64") : "ignore" });
    return { code: x.exitCode, stdout: Buffer.from(x.stdout).toString("base64") };
  } };
  const far = new Asks();
  far.remote(hub, () => ["m6/t15"]);
  await (far as any).poll();
  const was = process.env.SHEPHERDR_HC;
  process.env.SHEPHERDR_HC = join(bin, "hc");
  try {
    const big = join(attach, "web-mq3-big.mp4");
    writeFileSync(big, "mp4");
    await expect(act({} as any, { type: "answer-files", chat: "m6:t15", question: "m6/t15.1700000000.9", attachments: [pic, big] }, { asks: far } as any)).rejects.toThrow("A file didn't reach that machine.");
    expect(existsSync(join(td, "ans", "t15.1700000000.9.json"))).toBe(false);
    const ok: any = await act({} as any, { type: "answer-files", chat: "m6:t15", question: "m6/t15.1700000000.9", attachments: [pic, pdf] }, { asks: far } as any);
    expect(ok.paths).toEqual(["/var/put/p1/web-mq1-statement.png", "/var/put/p1/web-mq2-statement.pdf"]);
    expect(readFileSync(log, "utf8")).toContain(`put m6/t15 ${pic} --json`);
  } finally {
    if (was === undefined) delete process.env.SHEPHERDR_HC; else process.env.SHEPHERDR_HC = was;
  }
});

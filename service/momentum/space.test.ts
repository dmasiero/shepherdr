// fork: (Momentum space) the one space Momentum's runs are led from: made beside Everything while its plugin is on, never a
// space to remove, move or rename; its chat shows every run's conversation, its Tasks the runs' pieces. Fake data only.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act } from "../actions.ts";
import { Compat } from "../compat.ts";
import { Live } from "../live.ts";
import { Model } from "../model.ts";
import { HOME } from "../paths.ts";
import * as CL from "../../core/chat-log.js";
import { MOMENTUM_STAYS } from "../../core/spaces.js";
import { conversations, pieceKey, pieces, spaceFolder } from "./state.ts";
const { Conversation, LOG, records } = CL as any;

const STORE = mkdtempSync(join(tmpdir(), "shep-mspace-")), DIR = join(STORE, "momentum");
const was = process.env.SHEPHERDR_TASK_STORE;
beforeAll(() => { process.env.SHEPHERDR_TASK_STORE = STORE; mkdirSync(DIR); });
afterAll(() => { if (was === undefined) delete process.env.SHEPHERDR_TASK_STORE; else process.env.SHEPHERDR_TASK_STORE = was; rmSync(STORE, { recursive: true, force: true }); });

const user = (id: string, content: string) => ({ parentUuid: null, isSidechain: false, type: "user", message: { role: "user", content }, uuid: id, timestamp: new Date(1e12).toISOString() });
const started = (why: string, more = "") => `<shepherdr-momentum event="run-started" run="2026-12-18-1" why="${why}"${more}>\nBudget: Normal.\nChoose the pieces.\n</shepherdr-momentum>`;
const said = (c: any) => c.items.filter((x: any) => x.kind === "user");
async function conv(...l: unknown[]) {
  const f = join(DIR, "log.jsonl");
  writeFileSync(f, l.map((x) => JSON.stringify(x)).join("\n") + "\n");
  const out = await new Response(Bun.spawn(["sh", "-c", LOG, "log", "tail", f, "0"], { stdout: "pipe", stderr: "ignore" }).stdout).text();
  const c = new Conversation("claude");
  c.feed(records(out).records);
  return c;
}

test("a run's first message is a run's, never the person's words, on a fresh agent after its instructions too", async () => {
  for (const [why, text] of [["away", started("away")], ["manual", `You lead Momentum.\n\nDo this.\n\n${started("manual")}`]]) {
    const [x] = said(await conv(user("u1", text!)));
    expect(x.run).toEqual({ why, again: false });
    expect(x.text).toBe("Budget: Normal.\nChoose the pieces.");
    expect(x.from).toBe("Momentum");
  }
  expect(said(await conv(user("u1", "When does <shepherdr-momentum> start a run?")))[0].run).toBeUndefined();
});

test("the chat shows it as one quiet line with how it started", async () => {
  const c = new Compat() as any;
  const line = async (text: string) => c.chat("p:momentum", { conv: await conv(user("u1", text)), start: 0, machine: null, addr: "t9", kind: "claude" }, {}).messages[0];
  expect((await line(started("away"))).brief.label).toBe("Run started · you were away");
  expect((await line(started("manual"))).brief.label).toBe("Run started · Run now");
  expect((await line(started("away", ' again="yes"'))).brief.label).toMatch(/^Run carried on/);
});

test("made once beside Everything, in a folder of its own, and away while the plugin is off", async () => {
  const doc: any = { spaces: [{ id: "home", name: "Home", folder: HOME, machine: null }], "spaces.imported": [""], "chat.history.imported": [""] };
  const m = new Model({ terminals: new Map(), on: () => {} } as any, { put: () => {} } as any) as any;
  m.doc = () => doc;
  m.own = { ready: () => true, update: async (f: any) => { Object.assign(doc, f(doc)); } };
  let on = true;
  m.momentum = () => (on ? spaceFolder() : null);
  await m.carry();
  await m.carry();
  expect(doc.spaces.filter((x: any) => x.id === "momentum")).toHaveLength(1);
  expect(doc.spaces.find((x: any) => x.id === "momentum")).toMatchObject({ name: "Momentum", folder: join(DIR, "space"), machine: null });
  m.build();
  expect(m.spaces.map((x: any) => x.id)).toContain("momentum");
  on = false;
  m.build();
  expect(m.spaces.map((x: any) => x.id)).not.toContain("momentum");
  expect(doc.spaces.some((x: any) => x.id === "momentum")).toBe(true);
});

test("it can't be removed, moved or renamed, nor reset under a run", async () => {
  const compat: any = { shared: { value: () => ({}), set: () => { throw new Error("written"); } }, agents: { revive: () => {} }, addrOf: () => "t1" };
  const hub: any = { terminals: new Map([["t1", {}]]) };
  for (const b of [{ type: "space-remove", place: "momentum" }, { type: "move", id: "momentum", to: "g1" }, { type: "rename", id: "momentum", name: "Night" }])
    await expect(act(hub, b, compat)).rejects.toThrow(MOMENTUM_STAYS);
  await expect(act(hub, { type: "assistant-reset", place: "momentum" }, compat)).rejects.toThrow(/starts fresh by itself/);
});

test("its Tasks know each piece's run, its chat each run's conversation but the one it is in", () => {
  mkdirSync(join(DIR, "runs"), { recursive: true });
  const run = (id: string, p: any[]) => writeFileSync(join(DIR, "runs", `${id}.json`), JSON.stringify({ id, started: 1, pieces: p }));
  run("2026-12-17-1", [{ task: "mini/SHOP-1", machine: null, folder: "/w/shop", title: "Old" }]);
  run("2026-12-18-1", [{ task: "vm/API-2", machine: "vm", folder: "/srv/api", title: "New" }]);
  expect(pieces().get(pieceKey(null, "/w/shop", "SHOP-1"))).toBe("2026-12-17-1");
  expect(pieces().get(pieceKey("vm", "/srv/api", "API-2"))).toBe("2026-12-18-1");
  expect(pieces().get(pieceKey(null, "/srv/api", "API-2"))).toBeUndefined();
  writeFileSync(join(DIR, "chat.json"), JSON.stringify({ logs: [{ kind: "claude", path: "/l/one.jsonl", terminal: "t1" }, { kind: "claude", path: "/l/two.jsonl", terminal: "t2" }, { kind: "claude", path: "relative" }] }));
  const c = new Compat() as any;
  c.momentum = { conversations, pieces };
  c.addrOf = () => "t2";
  expect(c.historiesOf("p:momentum")).toEqual(["log:|claude|/l/one.jsonl"]);
  c.addrOf = () => null;
  expect(c.historiesOf("p:momentum")).toHaveLength(2);
});

test("each run's report keeps its card: matched to the terminal that led that run, also once another leads", async () => {
  writeFileSync(join(DIR, "chat.json"), JSON.stringify({ logs: [{ kind: "claude", path: "/l/one.jsonl", terminal: "t1" }, { kind: "claude", path: "/l/two.jsonl", terminal: "t2" }] }));
  const publish = (command: string) => ({ parentUuid: null, isSidechain: false, type: "assistant", uuid: "a1", timestamp: new Date(1e12).toISOString(), message: { id: "m1", role: "assistant", content: [{ type: "tool_use", id: "c1", name: "Bash", input: { command } }] } });
  const c = new Compat() as any;
  c.momentum = { conversations, pieces };
  c.rawArts = [{ id: "report-one", title: "Momentum, Thursday", version: 1, machine: null, versions: [{ v: 1, at: 1e12 + 500, publisher: "t1" }] }];
  const shown = async (command: string, r: any) => JSON.stringify(c.chat("p:momentum", { conv: await conv(user("u1", started("away")), publish(command)), start: 0, machine: null, addr: "t2", kind: "claude", ...r }, {}).messages);
  for (const command of ["shepherdr-artifact publish ./report", "/home/me/.local/bin/shepherdr-artifact publish ./report"])
    expect(await shown(command, { pinned: true, path: "/l/one.jsonl" })).toContain("report-one");
  expect(await shown("shepherdr-artifact publish ./report", {})).not.toContain("report-one"); // t2 published nothing
});

test("earlier runs show above the one under way, oldest first, each message its own", () => {
  const calls = new Map<string, Function>(), sent: any[] = [];
  const live = new Live({ on: () => {} } as any, { on: () => {} } as any, () => null, "test");
  live.chats = { watch: (a: string, fn: Function) => calls.set(a, fn), unwatch: () => {} } as any;
  live.compat = {
    historiesOf: () => ["log:|claude|/l/one.jsonl", "log:|claude|/l/two.jsonl"], historyOf: () => null, addrOf: () => "t3", freshChat: () => null,
    chat: (_: string, r: any) => ({ key: "p:momentum", messages: r.messages, cli: "claude", top: true }),
  } as any;
  (live as any).watch({ data: {}, readyState: 1, send: (t: string) => sent.push(JSON.parse(t)) }, ["p:momentum"]);
  const say = (id: string, text: string) => ({ messages: [{ id, who: "agent", text }] });
  calls.get("log:|claude|/l/two.jsonl")!(say("a1", "second"), null);
  calls.get("log:|claude|/l/one.jsonl")!(say("a1", "first"), null);
  calls.get("t3")!(say("a1", "now"), {});
  const got = sent.at(-1).chat.messages;
  expect(got.map((x: any) => x.text)).toEqual(["first", "second", "now"]);
  expect(new Set(got.map((x: any) => x.id)).size).toBe(3);
  expect(sent.at(-1).chat.top).toBe(true);
});

// fork: (Decide in Momentum's chat) /api/momentum with ongoing.json beside state.json: what the page gets, and one answer
// on its way to shepherdr-task
import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { momentumDir } from "../paths.ts";
import { momentumRoute } from "./state.ts";

let was: string | undefined, data = "";
beforeEach(() => {
  was = process.env.SHEPHERDR_TASK_STORE; data = mkdtempSync(join(tmpdir(), "shep-ongoing-")); process.env.SHEPHERDR_TASK_STORE = data;
  // these tests write: never into the person's own Momentum folder
  if (!momentumDir().startsWith(data)) throw new Error(`not a throwaway folder: ${momentumDir()}`);
  mkdirSync(momentumDir(), { recursive: true });
});
afterEach(() => { if (was === undefined) delete process.env.SHEPHERDR_TASK_STORE; else process.env.SHEPHERDR_TASK_STORE = was; rmSync(data, { recursive: true, force: true }); });

const ask = { id: "ask-1", task: "nextgate/SHEP-1", question: "Keep it?", why: "It works.", options: [{ id: "keep", label: "Keep" }, { id: "change", label: "Change" }, { id: "drop", label: "Drop" }], recommended: "keep", at: 5 };
const put = (a: unknown = ask) => writeFileSync(join(momentumDir(), "ongoing.json"), JSON.stringify({ version: 1, items: [{ id: "i1", title: "Search", goal: "g", space: "s", spaceName: "#s", folder: "/f", machine: null, state: a ? "asks" : "resting", next: "n", updated: 1, steps: [], ask: a }] }));
const ok = { code: 0, stdout: "{}", stderr: "" };
let ran: string[][] = [];
const post = async (body: unknown, r: any = ok) => { const x = await momentumRoute(new Request("http://x/api/momentum", { method: "POST", body: JSON.stringify(body) }), async (a) => { ran.push(a); return typeof r === "function" ? r() : r; }); return { status: x.status, ...(await x.json() as any) }; };
const get = async () => (await momentumRoute(new Request("http://x/api/momentum"), async () => ok)).json() as Promise<any>;
beforeEach(() => { ran = []; });

test("without ongoing.json the page gets what it got before, and a broken one is none", async () => {
  expect(await get()).not.toHaveProperty("ongoing");
  expect((await get()).decide).toBe(false);
  writeFileSync(join(momentumDir(), "ongoing.json"), "{\"version\":1,");
  expect(await get()).not.toHaveProperty("ongoing");
});

test("the setting is off until switched on, and stays", async () => {
  put();
  expect((await get()).decide).toBe(false);
  expect((await post({ do: "decide", on: true })).decide).toBe(true);
  expect((await get()).decide).toBe(true);
  expect((await post({ do: "decide", on: "yes" })).status).toBe(400);
  expect(ran).toEqual([]);
});

test("an answer goes to shepherdr-task once, its words as one argument, and stays as a line", async () => {
  put();
  const r = await post({ do: "answer", ask: "ask-1", at: 5, option: "change", words: " --force $HOME `id`\nbigger " }, () => { put(null); return ok; });
  expect(r.status).toBe(200);
  expect(ran).toEqual([["momentum", "answer", "ask-1", "change", "--words=--force $HOME `id`\nbigger", "--json"]]);
  expect(r.ongoing[0].ask).toBeNull();
  expect(r.answers).toMatchObject([{ ask: "ask-1", title: "Search", option: "change", label: "Change", words: "--force $HOME `id`\nbigger" }]);
  // the other device, a moment later
  expect(await post({ do: "answer", ask: "ask-1", at: 5, option: "drop" })).toMatchObject({ status: 409, error: "This was answered already." });
  expect(ran).toHaveLength(1);
});

test("two devices at once, or a tap sent again: one runs", async () => {
  put();
  let done!: () => void;
  const slow = post({ do: "answer", ask: "ask-1", option: "keep" }, () => new Promise((r) => { done = () => r(ok); }));
  while (!ran.length) await Bun.sleep(1);
  expect(await post({ do: "answer", ask: "ask-1", option: "drop" })).toMatchObject({ status: 409, error: "An answer to this is already on its way." });
  done();
  expect((await slow).status).toBe(200);
  expect(ran).toEqual([["momentum", "answer", "ask-1", "keep", "--json"]]);
});

test("a merge that fails keeps the ask, says why and leaves no line; trying again works", async () => {
  put();
  const r = await post({ do: "answer", ask: "ask-1", option: "keep" }, { code: 1, stdout: "{\"error\":\"Can't merge: a.ts conflicts\"}", stderr: "" });
  expect(r).toMatchObject({ status: 409, error: "Can't merge: a.ts conflicts", answers: [] });
  expect(r.ongoing[0].ask.id).toBe("ask-1");
  expect((await post({ do: "answer", ask: "ask-1", option: "keep" })).status).toBe(200);
});

test("what it never passes on", async () => {
  put();
  for (const b of [{ ask: "--help", option: "keep" }, { ask: "ask-1", option: "--json" }, { ask: "ask-1", option: "merge" }, { ask: "ask-1" }, { ask: "ask-1", option: "change", words: "  " }, { ask: "ask-1", option: "keep", at: 4 }, { ask: "ask-1", option: "change", words: "x".repeat(9000) }])
    expect((await post({ do: "answer", ...b })).status).toBe(409);
  expect(ran).toEqual([]);
  expect(existsSync(join(momentumDir(), "answers.json"))).toBe(false);
});

test("a shepherdr-task without the command says so in plain words", async () => {
  put();
  expect((await post({ do: "answer", ask: "ask-1", option: "keep" }, { code: 2, stdout: "", stderr: "shepherdr-task momentum: error: argument do: invalid choice: 'answer'" })).error).toContain("can't take answers here yet");
  expect(JSON.parse(readFileSync(join(momentumDir(), "ongoing.json"), "utf8")).items[0].ask.id).toBe("ask-1");
});

// fork: (Momentum) the memory: what a call changes, your own edits and order, two writers at once, the API.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Memory, Run, SaidCall } from "../../web/shared/momentum.ts";
import { momentumDir } from "../paths.ts";
import { applyCall, editFocus, editItem, listRuns, memoryRoute, noteRuns, rankFocuses, readMemory, momentumData } from "./memory.ts";

const was = process.env.SHEPHERDR_TASK_STORE;
let store = "";
beforeEach(() => {
  if (store) rmSync(store, { recursive: true, force: true });
  store = mkdtempSync(join(tmpdir(), "shep-momentum-"));
  process.env.SHEPHERDR_TASK_STORE = store;
});
afterAll(() => {
  rmSync(store, { recursive: true, force: true });
  if (was === undefined) delete process.env.SHEPHERDR_TASK_STORE; else process.env.SHEPHERDR_TASK_STORE = was;
});

const DAY = 86_400_000, T = Date.now() - 10 * DAY;
const call = (n: number, focuses: SaidCall["focuses"], bigPicture: SaidCall["bigPicture"] = []): SaidCall => ({ id: `c${n}`, at: T + n * DAY, bigPicture, focuses });
const open = (m: Memory) => m.focuses.filter((f) => f.status === "open").map((f) => f.text.split("\n")[0]);
const first = () => applyCall(call(1, [
  { text: "Faster checks on the app\nA fix lands the same morning.", space: "app", rank: 1 },
  { text: "Less hopping between tasks", space: "shepherdr", rank: 2 },
  { text: "Tidy the machine setup", space: "renix", rank: 3 },
], [{ text: "The app comes first.", space: null }]));
const run = (id: string, pieces: Partial<Run["pieces"][number]>[], x: Partial<Run> = {}): Run => ({ id, started: T, ended: T + 1000, why: "away", budget: "normal", agentHours: 1, stoppedBy: null, ...x,
  pieces: pieces.map((p) => ({ task: "box/APP-1", title: "A piece", space: "app", kind: "focus", focus: null, status: "ready", hours: 1, ...p })) });
const put = (dir: string, id: string, v: unknown) => { mkdirSync(join(momentumDir(), dir), { recursive: true }); writeFileSync(join(momentumDir(), dir, `${id}.json`), typeof v === "string" ? v : JSON.stringify(v)); };

test("a test copy has its own folder, and nothing is there before the first call", () => {
  expect(momentumDir()).toBe(join(store, "momentum"));
  expect(readMemory()).toEqual({ version: 1, updated: 0, bigPicture: [], focuses: [] });
  expect(existsSync(momentumDir())).toBe(false);
});

test("the first call fills it, only you can read it, no scraps are left beside it", () => {
  const m = first();
  expect(m).toEqual(readMemory());
  expect(open(m)).toEqual(["Faster checks on the app", "Less hopping between tasks", "Tidy the machine setup"]);
  expect(m.focuses.map((f) => f.rank)).toEqual([1, 2, 3]);
  expect(m.focuses[0]).toMatchObject({ space: "app", status: "open", from: { call: "c1", at: T + DAY }, progress: [] });
  expect(m.bigPicture[0]).toMatchObject({ space: null, text: "The app comes first.", from: { call: "c1" } });
  expect(readdirSync(momentumDir())).toEqual(["memory.json"]);
  expect(statSync(join(momentumDir(), "memory.json")).mode & 0o777).toBe(0o600);
});

test("a later call updates: what it doesn't mention stays, a new first focus pushes the rest down", () => {
  const ids = first().focuses.map((f) => f.id);
  const m = applyCall(call(2, [{ text: "Photo uploads that fail", space: "app", rank: 1 }], [{ text: "Phone first.", space: null }]));
  expect(open(m)).toEqual(["Photo uploads that fail", "Faster checks on the app", "Less hopping between tasks", "Tidy the machine setup"]);
  expect(m.focuses.slice(1).map((f) => f.id)).toEqual(ids);
  expect(m.bigPicture.map((i) => i.text)).toEqual(["The app comes first.", "Phone first."]);
});

test("the same focus said again moves and is confirmed, never doubled; its why and first call stay", () => {
  const id = first().focuses[0]!.id;
  const m = applyCall(call(2, [{ text: "Less hopping between the tasks!", rank: 1 }, { text: "faster checks for the app", space: "app", rank: 2 }], [{ text: "the app comes first" }]));
  expect(m.focuses.length).toBe(3);
  expect(m.bigPicture.length).toBe(1);
  const f = m.focuses[1]!;
  expect(f).toMatchObject({ id, rank: 2, text: "faster checks for the app\nA fix lands the same morning.", from: { call: "c2" }, before: [{ call: "c1", at: T + DAY }] });
});

test("by its id a focus can be reworded; the same words in another space are another focus", () => {
  const id = first().focuses[0]!.id;
  let m = applyCall(call(2, [{ id, text: "Checks under five minutes", rank: 1 }]));
  expect(m.focuses.length).toBe(3);
  expect(m.focuses[0]).toMatchObject({ id, text: "Checks under five minutes", space: "app" });
  m = applyCall(call(3, [{ text: "Tidy the machine setup", space: "infra" }]));
  expect(m.focuses.length).toBe(4);
  expect(open(m)[3]).toBe("Tidy the machine setup");
});

test("without a rank a focus said again keeps its place; a call can finish or drop one, and take it up again", () => {
  const id = first().focuses[0]!.id;
  expect(open(applyCall(call(2, [{ text: "Less hopping between tasks" }])))[1]).toBe("Less hopping between tasks");
  let m = applyCall(call(3, [{ id, text: "Faster checks on the app", status: "dropped" }]));
  expect(open(m)).toEqual(["Less hopping between tasks", "Tidy the machine setup"]);
  expect(m.focuses.map((f) => f.rank)).toEqual([1, 2, 3]);
  m = applyCall(call(4, [{ text: "Faster checks on the app", space: "app" }]));
  expect(open(m)).toEqual(["Less hopping between tasks", "Tidy the machine setup", "Faster checks on the app"]);
  expect(m.focuses.length).toBe(3);
});

test("the same call applied twice changes nothing more, and never undoes what you changed since", () => {
  const m = first();
  expect(first()).toEqual(m);
  const [a, b, c] = m.focuses.map((f) => f.id) as [string, string, string];
  editFocus(a, { text: "Checks in four minutes" });
  editFocus(b, { status: "dropped" });
  rankFocuses([c, a]);
  const mine = readMemory();
  expect(first()).toEqual(mine);
  expect(open(mine)).toEqual(["Tidy the machine setup", "Checks in four minutes"]);
});

test("a later call that says a focus by the title it had before you reworded it means the same one", () => {
  const id = first().focuses[0]!.id;
  editFocus(id, { text: "Checks in four minutes" });
  const m = applyCall({ id: "c9", at: Date.now() + 1000, bigPicture: [], focuses: [{ text: "Faster checks on the app", space: "app", rank: 1 }] });
  expect(m.focuses.length).toBe(3);
  expect(m.focuses[0]).toMatchObject({ id, text: "Faster checks on the app", from: { call: "c9" } });
});

test("your edit says so and keeps the call it came from; your edits in a row count once", () => {
  const id = first().focuses[0]!.id;
  editFocus(id, { text: "One" });
  const f = editFocus(id, { text: "Two", space: null }).focuses[0]!;
  expect(f).toMatchObject({ text: "Two", space: null, before: [{ call: "c1", at: T + DAY }] });
  expect("edited" in f.from).toBe(true);
  expect(() => editFocus(id, { text: "  " })).toThrow("a few words");
  expect(() => editFocus("nope", { text: "x" })).toThrow("any more");
  expect(() => editFocus(id, { status: "maybe" as any })).toThrow("open, done or dropped");
  expect(readMemory().focuses[0]!.text).toBe("Two");
});

test("a line of the big picture is edited, or taken out by emptying it", () => {
  const id = first().bigPicture[0]!.id;
  expect(editItem(id, { text: "The app, always." }).bigPicture[0]).toMatchObject({ text: "The app, always.", before: [{ call: "c1" }] });
  expect(editItem(id, { text: "" }).bigPicture).toEqual([]);
});

test("ranking some of them leaves the others where they are", () => {
  const [a, b, c] = first().focuses.map((f) => f.id) as [string, string, string];
  expect(rankFocuses([c, a]).focuses.map((f) => f.id)).toEqual([c, b, a]);
  expect(rankFocuses(["gone", b, c]).focuses.map((f) => f.id)).toEqual([b, c, a]);
  expect(readMemory().focuses.map((f) => f.rank)).toEqual([1, 2, 3]);
});

test("runs leave their progress once per task, and reading it again writes nothing", () => {
  const id = first().focuses[0]!.id;
  const r = run("r1", [{ focus: id, note: "Four minutes, not 11" }, { task: "box/APP-2", focus: id, title: "Skip tests" }, { task: "box/X-1", kind: "housekeeper" }, { task: "box/X-2", focus: "gone" }]);
  const m = noteRuns([r]);
  expect(m.focuses[0]!.progress).toEqual([{ run: "r1", task: "box/APP-1", note: "Four minutes, not 11", at: T + 1000 }, { run: "r1", task: "box/APP-2", note: "Skip tests", at: T + 1000 }]);
  expect(noteRuns([r]).updated).toBe(m.updated);
  // a call that moves the focus keeps them
  expect(applyCall(call(2, [{ id, text: "Faster checks on the app", rank: 3 }])).focuses[2]!.progress.length).toBe(2);
});

// fork: (Shepherdr review) the memory page is open while the lead starts a piece: it has only a stand-in name until its task is there
test("a piece that is only starting leaves no progress: not twice once it has its task, nor when it never starts", () => {
  const id = first().focuses[0]!.id;
  noteRuns([run("r1", [{ task: "9f3a01bc", focus: id, title: "Skip tests", status: "starting" }, { task: "77aa01bc", focus: id, title: "Never began", status: "starting" }], { ended: null })]);
  const m = noteRuns([run("r1", [{ task: "box/APP-2", focus: id, title: "Skip tests", status: "working" }])]);
  expect(m.focuses[0]!.progress.map((p) => [p.task, p.note])).toEqual([["box/APP-2", "Skip tests"]]);
});

test("a memory that can't be read is never written over", () => {
  mkdirSync(momentumDir(), { recursive: true });
  const file = join(momentumDir(), "memory.json");
  for (const [bad, why] of [["{ half", "can't be read"], [JSON.stringify({ version: 2, bigPicture: [], focuses: [] }), "newer Shepherdr"]]) {
    writeFileSync(file, bad!);
    expect(() => first()).toThrow(why);
    expect(readFileSync(file, "utf8")).toBe(bad!);
  }
});

test("eight processes writing at once lose nothing", async () => {
  first();
  const code = `import { applyCall, readMemory } from ${JSON.stringify(join(import.meta.dir, "memory.ts"))};
    const n = process.argv[1]; for (let i = 0; i < 10; i++) { applyCall({ id: "p" + n, at: Date.now(), bigPicture: [], focuses: [{ text: "Focus " + n + " number " + i, space: "app" }] }); readMemory(); }`;
  const kids = Array.from({ length: 8 }, (_, n) => Bun.spawn([process.execPath, "-e", code, String(n)], { env: { ...process.env }, stderr: "pipe" }));
  for (const k of kids) expect([await k.exited, await new Response(k.stderr).text()]).toEqual([0, ""]);
  const m = readMemory();
  expect(m.focuses.length).toBe(83);
  expect(m.focuses.map((f) => f.rank)).toEqual(Array.from({ length: 83 }, (_, i) => i + 1));
  expect(readdirSync(momentumDir())).toEqual(["memory.json"]);
}, 30_000);

test("a lock left by a writer that died is taken over", async () => {
  const dead = Bun.spawn(["true"]);
  await dead.exited;
  mkdirSync(momentumDir(), { recursive: true });
  writeFileSync(join(momentumDir(), "memory.json.lock"), `${dead.pid} old`);
  expect(first().focuses.length).toBe(3);
  expect(readdirSync(momentumDir())).toEqual(["memory.json"]);
});

test("a voice call reads what the pages show: the focuses, the calls and the runs", () => {
  first();
  const d = momentumData();
  expect(d.focuses.map((f) => f.rank)).toEqual([1, 2, 3]);
  expect(d.focuses).toEqual(readMemory().focuses);
  expect([d.calls, d.runs]).toEqual([[], []]);
});

test("the API: the memory with your calls, a change, the runs, one run", async () => {
  const ask = async (path: string, method = "GET", body?: unknown) => {
    const r = await memoryRoute(new Request(`http://x${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), path);
    return r && { status: r.status, body: await r.json() as any };
  };
  const [a, b] = first().focuses.map((f) => f.id) as [string, string];
  put("calls", "c1", { id: "c1", at: T + DAY, minutes: 24, transcript: "So, the checks.", recap: "Checks first.", wrapup: [], applied: true });
  put("runs", "r1", run("r1", [{ focus: a }]));
  put("runs", "r2", run("r2", [], { started: T + DAY }));
  put("runs", "half", "{ ");
  const got = (await ask("/api/momentum/memory"))!;
  expect(got.body.memory.focuses[0].progress[0]).toMatchObject({ run: "r1", task: "box/APP-1" });
  expect(got.body.calls).toEqual([{ id: "c1", at: T + DAY, minutes: 24, recap: "Checks first." }]);
  expect((await ask("/api/momentum/memory/calls/c1"))!.body.call.transcript).toBe("So, the checks.");
  expect((await ask("/api/momentum/memory", "PATCH", { rank: [b, a] }))!.body.memory.focuses[0].id).toBe(b);
  expect((await ask("/api/momentum/memory", "PATCH", { focus: b, status: "done" }))!.body.memory.focuses[0].id).toBe(a);
  for (const bad of [null, {}, { focus: 3 }, { focus: a, text: 4 }, { rank: [1] }, { focus: "gone", text: "x" }])
    expect((await ask("/api/momentum/memory", "PATCH", bad))!.status).toBe(400);
  expect((await ask("/api/momentum/memory", "POST", {}))!.status).toBe(405);
  expect((await ask("/api/momentum/runs"))!.body.runs.map((r: Run) => r.id)).toEqual(["r2", "r1"]);
  expect((await ask("/api/momentum/runs/r1"))!.body.run.pieces.length).toBe(1);
  for (const no of ["/api/momentum/runs/nope", "/api/momentum/runs/../memory", "/api/momentum/memory/calls/..%2Fmemory", "/api/momentum/runs/half"]) expect((await ask(no))!.status).toBe(404);
  // the switch's and the call's own paths are left to them
  expect(await ask("/api/momentum")).toBeNull();
  expect(await ask("/api/momentum/call/start")).toBeNull();
  expect(listRuns().length).toBe(2);
});

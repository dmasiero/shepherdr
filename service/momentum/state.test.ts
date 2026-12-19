import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { argsOf, momentumRoute, shown } from "./state.ts";

let dir = "", was: string | undefined;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "momentum-")); was = process.env.SHEPHERDR_TASK_STORE; process.env.SHEPHERDR_TASK_STORE = dir; mkdirSync(join(dir, "momentum", "runs"), { recursive: true }); });
afterEach(() => { if (was === undefined) delete process.env.SHEPHERDR_TASK_STORE; else process.env.SHEPHERDR_TASK_STORE = was; rmSync(dir, { recursive: true, force: true }); });
const put = (name: string, d: unknown) => writeFileSync(join(dir, "momentum", name), JSON.stringify(d));
const post = (body: unknown) => new Request("http://x/api/momentum", { method: "POST", body: JSON.stringify(body) });

test("with nothing written yet it is off, on the Normal budget; Heavy is 6 pieces and 8 agent-hours, and can be picked", () => {
  const v = shown();
  expect([v.state.status, v.state.on, v.state.budget, v.run, v.last]).toEqual(["off", false, "normal", null, null]);
  expect(v.budgets.heavy).toEqual({ pieces: 6, hours: 8 });
  expect(argsOf({ action: "budget", budget: "heavy" })).toEqual(["momentum", "budget", "heavy"]);
});

test("the switch with its run and the one before; a run's name is never a path", () => {
  put("runs/r2.json", { id: "r2", pieces: [] }); put("runs/r1.json", { id: "r1", pieces: [] });
  put("state.json", { on: true, status: "running", run: "r2", lastRun: "r1" });
  expect([shown().run?.id, shown().last?.id, shown().state.awayMinutes]).toEqual(["r2", "r1", 30]);
  put("state.json", { on: true, status: "running", run: "../state" });
  expect(shown().run).toBeNull();
});

test("each tap as shepherdr-task's arguments; anything else is refused before it runs", async () => {
  for (const a of ["on", "off", "stop", "run-now", "pause", "resume", "start-again", "keep"]) expect(argsOf({ action: a })).toEqual(["momentum", a]);
  expect(argsOf({ action: "budget", budget: "light" })).toEqual(["momentum", "budget", "light"]);
  expect(argsOf({ action: "away", minutes: 60 })).toEqual(["momentum", "away", "60"]);
  for (const b of [null, {}, { action: "piece" }, { action: "page" }, { action: "budget", budget: "--on" }, { action: "budget", budget: "toString" }, { action: "away", minutes: "5" }]) expect(argsOf(b)).toBeNull();
  const ran: string[][] = [];
  const r = await momentumRoute(post({ action: "piece" }), async (a) => { ran.push(a); return { code: 0, stdout: "{}", stderr: "" }; });
  expect([r.status, ran.length]).toEqual([400, 0]);
});

test("off lets the run finish; from an older page with the switch off already it is that page's Stop run", async () => {
  const live = { on: false, status: "running" as const };
  expect(argsOf({ action: "off" }, { on: true, status: "running" })).toEqual(["momentum", "off"]);
  for (const status of ["running", "paused", "limit"] as const) expect(argsOf({ action: "off" }, { on: false, status })).toEqual(["momentum", "stop"]);
  expect(argsOf({ action: "off" }, { on: false, status: "off" })).toEqual(["momentum", "off"]);
  expect(argsOf({ action: "off", finish: true }, live)).toEqual(["momentum", "off"]); // two devices' taps never stop it
  expect(argsOf({ action: "stop" }, live)).toEqual(["momentum", "stop"]);
  put("state.json", live);
  const ran: string[][] = [];
  await momentumRoute(post({ action: "off" }), async (a) => { ran.push(a); return { code: 0, stdout: "{}", stderr: "" }; });
  expect(ran).toEqual([["momentum", "stop", "--json"]]);
});

test("a tap's answer: the switch as it is now, the tasks it couldn't reach, or its refusal in words", async () => {
  put("state.json", { on: true, status: "paused", run: null });
  const ok = await momentumRoute(post({ action: "pause" }), async (a) => { expect(a).toEqual(["momentum", "pause", "--json"]); return { code: 0, stdout: JSON.stringify({ state: {}, failed: [{ title: "x", why: "away" }] }) + "\n", stderr: "" }; });
  const v = await ok.json() as any;
  expect([v.state.status, v.failed[0].title]).toEqual(["paused", "x"]);
  const no = await momentumRoute(post({ action: "pause" }), async () => ({ code: 1, stdout: "", stderr: "shepherdr-task: Momentum isn't running anything now.\n" }));
  expect([no.status, ((await no.json()) as any).error]).toEqual([409, "shepherdr-task: Momentum isn't running anything now."]);
});

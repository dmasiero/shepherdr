// fork: (Test copies show real tasks) a test copy (a service with its own SHEPHERDR_TASK_STORE) on a core started
// without that variable showed the person's real tasks: what herdr-core runs gets the core's environment. The core
// here is a fake hub that runs each command with an environment of its own: a throwaway home with a "real" list.
import { afterEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Model } from "./model.ts";
import { Jobs } from "./jobs.ts";
import { execTemplate } from "./spaces.ts";
import * as paths from "./paths.ts";
import { READ_CHANGES, changesArgs } from "../core/tasklists.js";
import { REACH_FILE } from "../core/mentions.js";

const VARS = ["SHEPHERDR_TASK_STORE", "SHEPHERDR_TASK_SETTINGS", "HERDR_APP_HOME"];
const was = Object.fromEntries(VARS.map((k) => [k, process.env[k]]));
afterEach(() => { for (const k of VARS) if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k]; });

function lists(dir: string, title: string) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "x.json"), JSON.stringify({ folder: "/x", prefix: "X", tasks: [{ id: 1, title, state: "todo" }] }));
  writeFileSync(join(dir, ".reach.json"), JSON.stringify({ title }));
  return dir;
}
/** A core per machine ("": here), each with a real list in its home, and its own environment. */
function cores(env: Record<string, Record<string, string>> = {}) {
  const sent: string[][] = [], homes: Record<string, string> = {};
  const hub: any = {
    on() {}, terminals: new Map(),
    call: async (method: string, a: any) => {
      if (method !== "machine.exec") return {};
      const m = a.on ?? "";
      sent.push(a.argv);
      if (!homes[m]) { homes[m] = mkdtempSync(join(tmpdir(), "shep-core-")); lists(join(homes[m], ".herdr", "tasks"), `REAL on ${m || "here"}`); }
      const p = Bun.spawnSync(a.argv, { env: { HOME: homes[m], PATH: process.env.PATH!, ...env[m] } });
      return { code: p.exitCode, stdout: Buffer.from(p.stdout).toString("base64"), stderr: "" };
    },
  };
  return { hub, sent };
}
async function titles(hub: any, m: string | null) {
  const model: any = new Model(hub, { anyone: () => true, onFirstPage() {} } as any);
  await model.readLists(m);
  return (model.lists.get(m) ?? []).flatMap((l: any) => l.tasks.map((t: any) => t.title));
}
const copy = () => (process.env.SHEPHERDR_TASK_STORE = lists(join(mkdtempSync(join(tmpdir(), "shep-copy-")), "it's mine"), "the copy's"));

test("a test copy reads its own lists, though its core never heard of them", async () => {
  copy();
  expect(await titles(cores().hub, null)).toEqual(["the copy's"]);
});

test("a test copy never reads a linked machine's real lists, only another copy's own", async () => {
  copy();
  expect(await titles(cores().hub, "far")).toEqual([]);
  const far = lists(join(mkdtempSync(join(tmpdir(), "shep-far-")), "tasks"), "far copy's");
  expect(await titles(cores({ far: { SHEPHERDR_TASK_STORE: far } }).hub, "far")).toEqual(["far copy's"]);
});

test("the live service: the very same commands as ever, and the real lists, here and there", async () => {
  delete process.env.SHEPHERDR_TASK_STORE;
  const { hub, sent } = cores();
  expect(await titles(hub, null)).toEqual(["REAL on here"]);
  expect(await titles(hub, "far")).toEqual(["REAL on far"]);
  const plain = ["sh", "-c", READ_CHANGES, ...changesArgs(undefined)];
  expect(sent).toEqual([plain, plain]);
});

test("the reach map and the service's own reads follow the copy's folder", async () => {
  const store = copy();
  const { hub } = cores();
  const reach = async (m: string | null) => Buffer.from((await hub.call("machine.exec", { argv: ["sh", "-c", paths.storeSh(m) + REACH_FILE], on: m })).stdout, "base64").toString();
  expect(JSON.parse(await reach(null)).title).toBe("the copy's");
  expect(await reach("far")).toBe("");
  expect(paths.tasksDir()).toBe(store);
  // main.ts can't be loaded here: its one reader of the map goes through storeSh
  expect(readFileSync(join(import.meta.dir, "main.ts"), "utf8").match(/\bREACH_FILE\]/g)).toHaveLength(1);
  expect(readFileSync(join(import.meta.dir, "main.ts"), "utf8")).toContain("storeSh(machine) + REACH_FILE]");
});

test("an Assistant a test copy starts gets the copy's store, the live one's command stays as it was", async () => {
  const start = async () => {
    const home = mkdtempSync(join(tmpdir(), "shep-tpl-")), dir = join(home, ".config", "herdr-core", "templates");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "assistant.md"), "---\nname: assistant\ndescription: x\ncommand: printenv SHEPHERDR_TASK_STORE\n---\nHi\n");
    const hub: any = { call: async (_: string, a: any) => {
      const p = Bun.spawnSync(a.argv, { env: { HOME: home, PATH: process.env.PATH! } });
      return { code: p.exitCode, stdout: Buffer.from(p.stdout).toString("base64"), stderr: "" };
    } };
    await execTemplate(hub, "assistant", null, null);
    const made = readdirSync(dir).find((f) => f !== "assistant.md")!;
    return /^command: (.*)$/m.exec(readFileSync(join(dir, made), "utf8"))![1]!;
  };
  delete process.env.SHEPHERDR_TASK_STORE;
  const live = await start();
  expect(live).not.toContain("SHEPHERDR_TASK_STORE=");
  const store = copy(), mine = await start();
  expect(mine.endsWith(live)).toBe(true);
  // as hc runs a template's command: under sh -c, with the core's environment
  expect(Bun.spawnSync(["sh", "-c", mine], { env: { PATH: process.env.PATH! } }).stdout.toString().trim()).toBe(store);
});

test("a test copy ticks its own machine only, the live service the linked ones too", async () => {
  const round = async () => {
    const app = mkdtempSync(join(tmpdir(), "shep-app-")), bin = join(app, "mods", "tasks", "bin"), log = join(app, "log");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "shepherdr-task"), `#!/bin/sh\necho "$*" >> '${log}'\n`);
    chmodSync(join(bin, "shepherdr-task"), 0o755);
    process.env.HERDR_APP_HOME = app;
    const hub: any = { on() {}, terminals: new Map([["far/t1", { address: "far/t1", state: "live", labels: { "shepherdr.role": "coordinator" } }]]) };
    await (new Jobs(hub) as any).tick();
    return existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
  };
  copy();
  expect(await round()).toEqual(["tick --json", "scheduler --ensure --json"]);
  process.env.SHEPHERDR_TASK_STORE = "";
  expect(await round()).toContain("--on far tick --json");
});

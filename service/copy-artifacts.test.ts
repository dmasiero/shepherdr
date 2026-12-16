// fork: (Test copies use own artifacts) a test copy (a service with its own SHEPHERDR_ARTIFACT_STORE) listed, served,
// renamed and deleted the person's real artifacts: shepherdr-artifact had no other store, and what herdr-core runs
// gets the core's environment. The core here is a fake hub that runs each command with an environment of its own: a
// throwaway home with a "real" artifact. Without the variable every path and command is exactly as before.
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Artifacts, READ_ARTS, STAMP_PY } from "./artifacts.ts";
import * as paths from "./paths.ts";

const VARS = ["SHEPHERDR_ARTIFACT_STORE", "SHEPHERDR_TASK_STORE", "SHEPHERDR_HERDR_ARTIFACT"];
const was = Object.fromEntries(VARS.map((k) => [k, process.env[k]]));
afterEach(() => { for (const k of VARS) if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k]; });

/** An artifacts folder holding one artifact titled so, its page saying so. */
function store(dir: string, title: string) {
  const id = title.toLowerCase().replace(/\W+/g, "-") + "-1a2b";
  mkdirSync(join(dir, "files", id, "v1"), { recursive: true });
  writeFileSync(join(dir, "x.json"), JSON.stringify({ folder: "/x", name: "x", artifacts: [{ id, title, version: 1, at: 1, files: ["index.html"], versions: [{ v: 1, at: 1 }] }] }));
  writeFileSync(join(dir, "files", id, "v1", "index.html"), `<h1>${title}</h1>`);
  return dir;
}
/** A core per machine, each with a real artifact in its home (~/.herdr/artifacts), and its own environment. */
function cores(env: Record<string, Record<string, string>> = {}) {
  const sent: string[][] = [], homes: Record<string, string> = {};
  const hub: any = {
    call: async (method: string, a: any) => {
      if (method !== "machine.exec") return {};
      const m = a.on ?? "";
      sent.push(a.argv);
      if (!homes[m]) { homes[m] = mkdtempSync(join(tmpdir(), "shep-core-")); store(join(homes[m], ".herdr", "artifacts"), `REAL on ${m || "here"}`); }
      const p = Bun.spawnSync(a.argv, { env: { HOME: homes[m], PATH: process.env.PATH!, ...env[m] } });
      return { code: p.exitCode, stdout: Buffer.from(p.stdout).toString("base64"), stderr: "" };
    },
  };
  return { hub, sent };
}
async function far(hub: any) {
  const arts = new Artifacts("/nonexistent-store-for-test");
  arts.hub = hub;
  arts.machines = () => ["far"];
  await arts.readThere();
  const id = arts.list[0]?.id ?? "real-on-far-1a2b";
  const page = await (await arts.file(id, 1, ["index.html"], "far", null, {})).text();
  return { titles: arts.list.map((a) => a.title), page };
}
const copy = () => (process.env.SHEPHERDR_ARTIFACT_STORE = store(join(mkdtempSync(join(tmpdir(), "shep-copy-")), "artifacts"), "The copy's"));

test("a test copy reads and changes its own artifacts here, though the real ones are there", async () => {
  const own = copy();
  expect(paths.artifactsDir()).toBe(own);
  // the service runs shepherdr-artifact itself: it gets the variable, and lists the copy's folder only
  process.env.SHEPHERDR_HERDR_ARTIFACT = join(import.meta.dir, "..", "mods", "artifacts", "bin", "shepherdr-artifact");
  const arts = new Artifacts();
  expect((arts as any).store).toBe(own);
  await arts.read();
  expect(arts.list.map((a) => a.title)).toEqual(["The copy's"]);
  expect(await (await arts.file("the-copy-s-1a2b", 1, ["index.html"], null, null, {})).text()).toBe("<h1>The copy's</h1>");
  await arts.tool(["rename", "--json", "--", "the-copy-s-1a2b", "Renamed"]);
  await arts.read();
  expect(arts.list.map((a) => a.title)).toEqual(["Renamed"]);
});

test("a test copy never reads a linked machine's real artifacts, only another copy's own", async () => {
  copy();
  expect(await far(cores().hub)).toEqual({ titles: [], page: "no such file" });
  const there = store(join(mkdtempSync(join(tmpdir(), "shep-far-")), "artifacts"), "Far copy's");
  expect(await far(cores({ far: { SHEPHERDR_ARTIFACT_STORE: there } }).hub)).toEqual({ titles: ["Far copy's"], page: "<h1>Far copy's</h1>" });
});

test("the live service: the very same commands as ever, and the real artifacts there", async () => {
  delete process.env.SHEPHERDR_ARTIFACT_STORE;
  const { hub, sent } = cores();
  expect(await far(hub)).toEqual({ titles: ["REAL on far"], page: "<h1>REAL on far</h1>" });
  expect(sent[0]).toEqual(["sh", "-c", READ_ARTS, "sh", STAMP_PY, "-"]);
  expect(paths.artsSh(READ_ARTS, "far")).toBe(READ_ARTS);
  expect(paths.artsSh(READ_ARTS, null)).toBe(READ_ARTS);
  expect(paths.artifactsDir()).toBe(paths.where().artifacts);
  expect((new Artifacts() as any).store).toBe(paths.where().artifacts);
});

test("an agent a test copy starts publishes to the copy's artifacts; the live one's command stays as it was", () => {
  delete process.env.SHEPHERDR_ARTIFACT_STORE;
  delete process.env.SHEPHERDR_TASK_STORE;
  expect(paths.copyExports()).toBe("");
  const own = copy();
  expect(paths.copyExports()).toContain(`export SHEPHERDR_ARTIFACT_STORE='${own}'; `);
  expect(Bun.spawnSync(["sh", "-c", paths.copyExports() + "printenv SHEPHERDR_ARTIFACT_STORE"], { env: { PATH: process.env.PATH! } }).stdout.toString().trim()).toBe(own);
});

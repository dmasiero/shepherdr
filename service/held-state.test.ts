// fork: (Fix message stuck on Queued) what a page hears of a message Shepherdr held, by its id: held, in, couldn't go in, taken
// back, or not known (the service restarted: held messages are in memory only). hc is a fake: no core is reached.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act, forgetHeld } from "./actions.ts";
import { forgetAll } from "./send-once.ts";

const was = process.env.SHEPHERDR_DATA;
beforeAll(() => { process.env.SHEPHERDR_DATA = mkdtempSync(join(tmpdir(), "held-state-")); forgetAll(); forgetHeld(); });
afterAll(() => { if (was === undefined) delete process.env.SHEPHERDR_DATA; else process.env.SHEPHERDR_DATA = was; forgetAll(); forgetHeld(); });

const agent = (address: string, state: string | null): any => ({ address, state: "live", turn: state ? 1 : 0, status: state ? { state, app: "claude-code" } : null, created_ms: Date.now(), labels: {}, foreground: { name: "claude", argv: ["claude"] } });
function world(t: any) {
  const sent: string[] = [];
  const hub: any = { terminals: new Map([[t.address, t]]), on: () => () => {}, call: async () => { throw new Error("none"); },
    send: async (_: string, text: string) => { sent.push(text); return { code: 0, stdout: JSON.stringify({ started: true }), stderr: "" }; } };
  const compat: any = { addrOf: () => t.address, tasksFor: () => [], noteSend: () => {}, reader: () => null, spaceOf: () => null };
  const go = (b: any) => act(hub, b, compat) as Promise<any>;
  return { hub, sent, go, state: async (cid: string) => (await go({ type: "held-state", cids: [cid] })).states[cid] };
}
const send = (cid: string, more = {}) => ({ type: "send", chat: "p:sp1", text: "hi", cid, ...more });

test("held while its agent starts, then in: × says so without an error, and the same id never goes twice", async () => {
  const t = agent("t1", null), w = world(t);
  expect(await w.go(send("h1"))).toMatchObject({ waiting: true, waitsFor: "start" });
  expect(await w.state("h1")).toEqual({ state: "held" });
  t.status = { state: "idle", app: "claude-code" };
  await Bun.sleep(1500);
  expect(w.sent).toEqual(["hi"]);
  expect(await w.state("h1")).toEqual({ state: "in", at: expect.any(Number) });
  expect(await w.go({ type: "held-drop", cid: "h1" })).toMatchObject({ ok: true, state: "in" });
  expect(await w.go({ type: "held-now", cid: "h1" })).toMatchObject({ ok: true, state: "in" });
  // the service restarts: it is still known as in, and asked again it doesn't go
  forgetAll(); forgetHeld();
  expect(await w.state("h1")).toMatchObject({ state: "in" });
  await w.go(send("h1"));
  expect(w.sent).toEqual(["hi"]);
});

test("held, then the service restarts: not known, nothing goes by itself, and Send again sends it once", async () => {
  const t = agent("t2", "working"), w = world(t);
  expect(await w.go(send("h2", { hold: true }))).toMatchObject({ waiting: true, waitsFor: "turn" });
  forgetAll(); forgetHeld();
  t.status.state = "idle";
  await Bun.sleep(1500);
  expect(w.sent).toEqual([]);
  expect(await w.state("h2")).toEqual({ state: "unknown" });
  expect(await w.go({ type: "held-drop", cid: "h2" })).toMatchObject({ ok: true, state: "unknown" });
  await w.go(send("h2b", { was: "h2", hold: true }));
  expect(w.sent).toEqual(["hi"]);
});

test("its agent was switched or restarted meanwhile: not sent, told by its id", async () => {
  const t = agent("t3", "working"), w = world(t);
  await w.go(send("h3", { hold: true }));
  w.hub.terminals.delete("t3");
  await Bun.sleep(1500);
  expect(w.sent).toEqual([]);
  expect(await w.state("h3")).toEqual({ state: "failed", error: "That agent isn't running.", at: expect.any(Number) });
});

test("taken back unsent: it never goes, another page hears so, and its id is free", async () => {
  const t = agent("t4", "working"), w = world(t);
  await w.go(send("h4", { hold: true }));
  expect(await w.go({ type: "held-drop", cid: "h4" })).toMatchObject({ ok: true, state: "dropped" });
  t.status.state = "idle";
  await Bun.sleep(1500);
  expect(w.sent).toEqual([]);
  expect(await w.state("h4")).toEqual({ state: "dropped" });
  await w.go(send("h4"));
  expect(w.sent).toEqual(["hi"]);
});

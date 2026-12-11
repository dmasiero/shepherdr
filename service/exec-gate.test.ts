// fork: (Chats stall at the exec limit) the service's exec gate: a few at once per machine, chats first, a refusal
// for full slots waited out with one log line per stall.
import { describe, expect, test } from "bun:test";
import { ExecGate, isFull } from "./exec-gate.ts";

const full = () => Object.assign(new Error("16 execs are running already"), { kind: "unavailable" });
const tick = () => new Promise((r) => setTimeout(r, 0));
function held() {
  let done!: () => void;
  const p = new Promise<void>((r) => (done = r));
  return { p, done };
}

describe("ExecGate", () => {
  test("at most max run at once on a machine; others there and elsewhere are not held by it", async () => {
    const g = new ExecGate({ max: 2, log: () => {} });
    const h = [held(), held(), held()];
    let peak = 0, now = 0;
    const run = (i: number, m = "") => g.run(m, false, async () => { now++; peak = Math.max(peak, now); await h[i]!.p; now--; return i; });
    const all = [run(0), run(1), run(2)];
    await tick();
    expect(g.state()).toEqual({ running: 2, waiting: 1, full: false });
    expect(await g.run("m3", false, async () => "other")).toBe("other");
    h[0]!.done(); h[1]!.done(); h[2]!.done();
    expect(await Promise.all(all)).toEqual([0, 1, 2]);
    expect(peak).toBe(2);
  });

  test("a chat's read waiting goes before the others waiting", async () => {
    const g = new ExecGate({ max: 1, log: () => {} });
    const gate = held(), order: string[] = [];
    const a = g.run("", false, async () => { await gate.p; order.push("a"); });
    const b = g.run("", false, async () => { order.push("b"); });
    const chat = g.run("", true, async () => { order.push("chat"); });
    await tick();
    gate.done();
    await Promise.all([a, b, chat]);
    expect(order).toEqual(["a", "chat", "b"]);
  });

  test("full slots: sent again with a growing wait, one line when they fill and one when they free", async () => {
    const lines: string[] = [];
    const g = new ExecGate({ backoff: 5, backoffMax: 20, log: (s) => lines.push(s) });
    let tries = 0;
    const at: number[] = [];
    const r = await g.run("", true, async () => { at.push(Date.now()); if (++tries < 5) throw full(); return "read"; });
    expect(r).toBe("read");
    expect(tries).toBe(5);
    // 5, 10, 20, 20 ms apart (a little more on a busy machine)
    const gaps = at.slice(1).map((t, i) => t - at[i]!);
    expect(gaps[1]!).toBeGreaterThan(gaps[0]! - 2);
    expect(gaps[3]!).toBeLessThan(200);
    expect(lines.length).toBe(2);
    expect(lines[0]).toContain("are full");
    expect(lines[1]).toMatch(/free again after [\d.]+ s \(4 refused/);
  });

  test("while full, new calls wait instead of hammering the core, then all run", async () => {
    const lines: string[] = [];
    const g = new ExecGate({ backoff: 5, backoffMax: 5, log: (s) => lines.push(s) });
    let open = true, calls = 0;
    const fn = async () => { calls++; if (open) throw full(); return "ok"; };
    const first = g.run("", true, fn);
    await new Promise((r) => setTimeout(r, 2));
    const more = [...Array(10)].map(() => g.run("", true, fn));
    await new Promise((r) => setTimeout(r, 30));
    // only the first keeps trying: the ten wait in line
    expect(g.state().waiting).toBe(10);
    const before = calls;
    open = false;
    expect(await first).toBe("ok");
    expect(await Promise.all(more)).toEqual(Array(10).fill("ok"));
    expect(calls - before).toBeLessThanOrEqual(12);
    expect(lines.length).toBe(2);
  });

  test("gives up after holdFor as the core said; the next call is not stuck behind it", async () => {
    const g = new ExecGate({ backoff: 5, backoffMax: 5, holdFor: 30, log: () => {} });
    let open = true;
    const fn = async () => { if (open) throw full(); return "ok"; };
    await expect(g.run("", true, fn)).rejects.toThrow("16 execs are running already");
    expect(g.state()).toEqual({ running: 0, waiting: 0, full: true });
    open = false;
    expect(await g.run("", false, fn)).toBe("ok");
    expect(g.state()).toEqual({ running: 0, waiting: 0, full: false });
  });

  test("any other error fails at once, not sent again", async () => {
    const g = new ExecGate({ log: () => {} });
    let tries = 0;
    await expect(g.run("m3", false, async () => { tries++; throw new Error("machine m3 is not connected"); })).rejects.toThrow("not connected");
    expect(tries).toBe(1);
    expect(g.state("m3")).toEqual({ running: 0, waiting: 0, full: false });
  });

  test("isFull knows herdr-core's refusal only", () => {
    expect(isFull(full())).toBe(true);
    expect(isFull(new Error("Core connection failed: ECONNREFUSED"))).toBe(false);
    expect(isFull(null)).toBe(false);
  });
});

// fork: (Momentum switch and runs) GET and POST /api/momentum: the switch as the page shows it, and the person's taps on it.
// shepherdr-task's momentum.py owns the rules and writes state.json and runs/<id>.json; this only reads them (the page
// asks every few seconds) and hands each tap on.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { momentumDir } from "../paths.ts";
import type { MomentumRun, MomentumShown, MomentumState } from "../../web/shared/momentum-switch.ts";

/** the same numbers as momentum.py's BUDGETS and HELD (test/test_momentum.py checks) */
export const BUDGETS = { light: { pieces: 2, hours: 2 }, normal: { pieces: 4, hours: 6 }, heavy: { pieces: 6, hours: 12 } };
export const HELD = { heavy: "held back until the providers' terms are re-read for long unattended runs" };

const read = <T>(...p: string[]): T | null => { try { return JSON.parse(readFileSync(join(momentumDir(), ...p), "utf8")); } catch { return null; } };
const run = (id: unknown) => (typeof id === "string" && /^[\w.-]+$/.test(id) ? read<MomentumRun>("runs", `${id}.json`) : null);

export function shown(): MomentumShown {
  const state: MomentumState = { on: false, budget: "normal", status: "off", run: null, since: 0, awayMinutes: 30, ...read<MomentumState>("state.json") };
  return { state, run: run(state.run), last: run(state.lastRun), budgets: BUDGETS, held: HELD };
}

const ACTIONS = new Set(["on", "off", "pause", "resume", "start-again", "budget", "away", "keep"]);

/** A tap as shepherdr-task's arguments, or null for one it doesn't know. */
export function argsOf(body: any): string[] | null {
  const a = body?.action;
  if (typeof a !== "string" || !ACTIONS.has(a)) return null;
  if (a === "budget") return typeof body.budget === "string" && Object.hasOwn(BUDGETS, body.budget) ? ["momentum", a, body.budget] : null;
  if (a === "away") return [15, 30, 60].includes(body.minutes) ? ["momentum", a, String(body.minutes)] : null;
  return ["momentum", a];
}

type Ran = { code: number; stdout: string; stderr: string };
/** GET: the switch and its run. POST {action, budget?, minutes?}: one tap, then the same. task: runs shepherdr-task. */
export async function momentumRoute(req: Request, task: (args: string[]) => Promise<Ran>): Promise<Response> {
  if (req.method === "GET") return Response.json(shown());
  if (req.method !== "POST") return Response.json({ error: "GET or POST" }, { status: 405 });
  const args = argsOf(await req.json().catch(() => null));
  if (!args) return Response.json({ error: "Momentum doesn't know that." }, { status: 400 });
  const r = await task([...args, "--json"]);
  let out: any = null;
  try { out = JSON.parse(r.stdout.trim().split("\n").pop() || "null"); } catch {}
  if (r.code !== 0 || !out || out.error) return Response.json({ error: out?.error || r.stderr.trim().split("\n").pop() || "That didn't work." }, { status: 409 });
  return Response.json({ ...shown(), ...(out.failed ? { failed: out.failed } : {}) });
}

// fork: (Momentum switch and runs) GET and POST /api/momentum: the switch as the page shows it, and the person's taps on it.
// shepherdr-task's momentum.py owns the rules and writes state.json and runs/<id>.json; this only reads them (the page
// asks every few seconds) and hands each tap on.
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { momentumDir } from "../paths.ts";
import { answer, carried, setDecide } from "./ongoing.ts"; // fork: (Decide in Momentum's chat)
import type { MomentumRun, MomentumShown, MomentumState } from "../../web/shared/momentum-switch.ts";

/** the same numbers as momentum.py's BUDGETS (test/test_momentum.py checks) */
export const BUDGETS = { light: { pieces: 2, hours: 2 }, normal: { pieces: 4, hours: 6 }, heavy: { pieces: 6, hours: 8 } };

const read = <T>(...p: string[]): T | null => { try { return JSON.parse(readFileSync(join(momentumDir(), ...p), "utf8")); } catch { return null; } };
const run = (id: unknown) => (typeof id === "string" && /^[\w.-]+$/.test(id) ? read<MomentumRun>("runs", `${id}.json`) : null);

export function shown(): MomentumShown {
  const state: MomentumState = { on: false, budget: "normal", status: "off", run: null, since: 0, awayMinutes: 30, ...read<MomentumState>("state.json") };
  return { state, run: run(state.run), last: run(state.lastRun), budgets: BUDGETS, ...carried() };
}

/* ---------- fork: (Momentum space) the space its runs are led from ---------- */

/** Its own folder, made when it isn't there (shepherdr_task/momentum_chat.py folder()): never the home folder. */
export function spaceFolder(): string {
  const f = join(momentumDir(), "space");
  mkdirSync(f, { recursive: true, mode: 0o700 });
  return f;
}

/** The conversations its chat had, one a run, oldest first (momentum_chat.py keep_log): each shows above the next. */
export function conversations(): { kind: string; path: string; terminal?: string }[] {
  const l = read<{ logs?: any[] }>("chat.json")?.logs;
  return (Array.isArray(l) ? l : []).filter((x) => typeof x?.path === "string" && x.path.startsWith("/") && ["claude", "codex"].includes(x.kind));
}

/** a piece's task as the model's rows name it: its machine (none: this one), its folder and its ref */
export const pieceKey = (machine: string | null | undefined, folder: string | null | undefined, ref: string | null | undefined) => `${machine ?? ""}|${folder ?? ""}|${ref ?? ""}`;
const RUNS_LISTED = 20;
let seen: { at: number; from: string; pieces: Map<string, string> } | null = null;
/** Each piece of its last runs, by pieceKey, with its run's id (a later one sorts after): what its Tasks list. */
export function pieces(): Map<string, string> {
  const from = momentumDir();
  if (seen && seen.from === from && Date.now() - seen.at < 3000) return seen.pieces;
  const out = new Map<string, string>();
  let names: string[] = [];
  try { names = readdirSync(join(from, "runs")).filter((n) => n.endsWith(".json")).sort().slice(-RUNS_LISTED); } catch {}
  for (const n of names) {
    const r = run(n.slice(0, -5));
    for (const p of Array.isArray(r?.pieces) ? r.pieces : []) if (p?.task?.includes("/")) out.set(pieceKey((p as any).machine, (p as any).folder, p.task.slice(p.task.lastIndexOf("/") + 1)), r!.id);
  }
  seen = { at: Date.now(), from, pieces: out };
  return out;
}

/** Whether a run is at work now (its row says so) */
export const atWork = () => { const s = shown(); return s.state.status === "running" && !!s.run && !s.run.ended; };

const ACTIONS = new Set(["on", "off", "stop", "run-now", "pause", "resume", "start-again", "budget", "away", "keep"]);

/** A tap as shepherdr-task's arguments, or null for one it doesn't know. now: the switch as it is.
 *  fork: (Off lets running work finish) "off" lets a run finish, "stop" ends it at once. A page from before that (no finish: true) sends
 *  "off" for both: with the switch off already it can only be its Stop run. */
export function argsOf(body: any, now?: Pick<MomentumState, "on" | "status">): string[] | null {
  const a = body?.action;
  if (typeof a !== "string" || !ACTIONS.has(a)) return null;
  if (a === "off" && body.finish !== true && now && !now.on && ["running", "paused", "limit"].includes(now.status)) return ["momentum", "stop"];
  if (a === "budget") return typeof body.budget === "string" && Object.hasOwn(BUDGETS, body.budget) ? ["momentum", a, body.budget] : null;
  if (a === "away") return [15, 30, 60].includes(body.minutes) ? ["momentum", a, String(body.minutes)] : null;
  return ["momentum", a];
}

type Ran = { code: number; stdout: string; stderr: string };
/** GET: the switch and its run. POST {action, budget?, minutes?}: one tap, then the same. task: runs shepherdr-task. */
export async function momentumRoute(req: Request, task: (args: string[]) => Promise<Ran>): Promise<Response> {
  if (req.method === "GET") return Response.json(shown());
  if (req.method !== "POST") return Response.json({ error: "GET or POST" }, { status: 405 });
  const body: any = await req.json().catch(() => null);
  // fork: (Decide in Momentum's chat) the person's answer to an ask, and the setting; a no comes with how it stands now
  if (body?.do === "answer") {
    const no = await answer(body, task);
    return Response.json({ ...shown(), ...(no ? { error: no } : {}) }, { status: no ? 409 : 200 });
  }
  if (body?.do === "decide" && typeof body.on === "boolean") { setDecide(body.on); return Response.json(shown()); }
  const args = argsOf(body, shown().state);
  if (!args) return Response.json({ error: "Momentum doesn't know that." }, { status: 400 });
  const r = await task([...args, "--json"]);
  let out: any = null;
  try { out = JSON.parse(r.stdout.trim().split("\n").pop() || "null"); } catch {}
  if (r.code !== 0 || !out || out.error) return Response.json({ error: out?.error || r.stderr.trim().split("\n").pop() || "That didn't work." }, { status: 409 });
  return Response.json({ ...shown(), ...(out.failed ? { failed: out.failed } : {}) });
}

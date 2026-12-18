// fork: (Momentum) the memory: the big picture and the ranked focuses every run steers by. memory.json is written only
// here. An Alignment Call updates it (applyCall), you edit and rank it (editFocus, rankFocuses, editItem), and a run
// adds what it did for a focus (noteRuns).
//
// A call is an update, never a replacement: what it doesn't mention stays. A focus said again is the same focus, by its
// id or by its words in the same space, so it moves or is reworded and keeps its progress and where it came from. The
// words must be the same but for small words, case and marks: this code never guesses that two focuses mean the same
// (the call's agent knows the memory and passes the id).
import { closeSync, fsyncSync, linkSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { join } from "node:path";
import type { CallRow, Focus, From, Item, Memory, Run, SaidCall, SaidItem } from "../../web/shared/momentum.ts";
import { titleOf, whyOf } from "../../web/shared/momentum.ts";
import { momentumDir, writable } from "../paths.ts";

const TEXT_MAX = 4000, KEPT_PROGRESS = 100;
const STATUS = ["open", "done", "dropped"] as const;
/** an error whose words are for the person (the API answers 400 with them) */
export class MemoryError extends Error {}

const newId = (k: string) => `${k}-${randomBytes(5).toString("hex")}`;
export const empty = (): Memory => ({ version: 1, updated: 0, bigPicture: [], focuses: [] });

/* ---------- the rules, on a memory in hand (the demo uses them too) ---------- */

const SMALL = new Set("a an and at by for from in into is it its my of on or our so that the this to up with your".split(" "));
/** the words of a title that count, in order */
const words = (text: string) => {
  const all = titleOf(text).toLowerCase().normalize("NFKD").replace(/[\p{M}'’]/gu, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const big = all.filter((w) => !SMALL.has(w));
  return (big.length ? big : all).join(" ");
};
const spaceOf = (s: unknown): string | null => (typeof s === "string" && s.trim() ? s.trim() : null);
const sameSpace = (said: SaidItem, i: Item) => said.space === undefined || spaceOf(said.space)?.toLowerCase() === i.space?.toLowerCase();
const stamp = (f: From) => ("call" in f ? f.at : f.edited);
const textIn = (t: unknown) => (typeof t === "string" ? t.replace(/\r\n?/g, "\n").trim().slice(0, TEXT_MAX) : "");
const statusIn = (s: unknown): Focus["status"] => (STATUS.includes(s as any) ? (s as Focus["status"]) : "open");

/** it came from here now; where it came from before is kept (your edits in a row count once) */
function cameFrom(i: Item, from: From) {
  const was = i.from;
  const same = "call" in from ? "call" in was && was.call === from.call : "edited" in was;
  if (!same) i.before = [...(i.before ?? []).filter((b) => !("call" in from && "call" in b && b.call === from.call)), was];
  i.from = from;
}

/** its new text; the title it had still finds it */
function retitle(i: Item, text: string) {
  const old = words(i.text);
  if (old !== words(text)) i.aka = [...(i.aka ?? []).filter((w) => w !== old), old].slice(-10);
  i.text = text;
}

/** the one it means: its id, else the same words in the same space (an open one first) */
function meant<T extends Item>(list: T[], said: SaidItem): T | undefined {
  const byId = said.id ? list.find((x) => x.id === said.id) : undefined;
  if (byId) return byId;
  const w = words(said.text ?? "");
  const here = w ? list.filter((x) => sameSpace(said, x)) : [];
  const now = here.filter((x) => words(x.text) === w), once = here.filter((x) => x.aka?.includes(w));
  const isOpen = (x: T) => (x as Partial<Focus>).status === "open";
  return now.find(isOpen) ?? once.find(isOpen) ?? now[0] ?? once[0];
}

/** said again in a call: its new words (what it didn't say about why is kept), unless you changed it since that call */
function reword(i: Item, said: SaidItem, call: SaidCall): boolean {
  if (Math.max(stamp(i.from), i.touched ?? 0) > call.at) return false;
  const text = textIn(said.text), why = whyOf(i.text);
  if (text) retitle(i, !whyOf(text) && why && words(text) === words(i.text) ? `${titleOf(text)}\n${why}` : text);
  if (said.space !== undefined) i.space = spaceOf(said.space);
  cameFrom(i, { call: call.id, at: call.at });
  return true;
}

/** ranks 1, 2, 3 in order: the open ones, then the rest */
function settle(m: Memory) {
  const byRank = [...m.focuses].sort((a, b) => (a.rank === b.rank ? 0 : a.rank - b.rank));
  m.focuses = [...byRank.filter((f) => f.status === "open"), ...byRank.filter((f) => f.status !== "open")];
  m.focuses.forEach((f, i) => { f.rank = i + 1; });
}

export function mergeCall(m: Memory, call: SaidCall): Memory {
  if (!call?.id || !Number.isFinite(call.at)) throw new MemoryError("A call needs its id and its time.");
  // the same call sent again (its answer got lost): all of it is in already, with whatever you changed since
  const sum = createHash("sha256").update(JSON.stringify([call.id, call.at, call.bigPicture, call.focuses])).digest("hex").slice(0, 16);
  if (m.applied?.includes(sum)) return m;
  m.applied = [...(m.applied ?? []), sum].slice(-50);
  const from: From = { call: call.id, at: call.at };
  for (const said of call.bigPicture ?? []) {
    const i = meant(m.bigPicture, said);
    if (i) { reword(i, said, call); continue; }
    const text = textIn(said.text);
    if (text) m.bigPicture.push({ id: said.id || newId("b"), space: spaceOf(said.space), text, from });
  }
  const placed: { f: Focus; rank: number }[] = [];
  for (const said of call.focuses ?? []) {
    let f = meant(m.focuses, said);
    const fresh = !f;
    if (f) {
      if (!reword(f, said, call)) continue;
      const status = statusIn(said.status);
      // taken up again: last of the open ones unless the call ranks it
      if (status === "open" && f.status !== "open") f.rank = Infinity;
      f.status = status;
    } else {
      const text = textIn(said.text);
      if (!text) continue;
      f = { id: said.id || newId("f"), space: spaceOf(said.space), text, rank: Infinity, status: statusIn(said.status), from, progress: [] };
      m.focuses.push(f);
    }
    const rank = Number(said.rank);
    if (f.status === "open" && rank >= 1 && (fresh || (m.ranked ?? 0) <= call.at)) placed.push({ f, rank });
  }
  settle(m);
  // the call's own places, first to last; everything else keeps its order around them
  if (placed.length) {
    const moved = new Set(placed.map((p) => p.f));
    const rest = m.focuses.filter((f) => !moved.has(f));
    for (const { f, rank } of placed.sort((a, b) => a.rank - b.rank)) rest.splice(Math.min(Math.floor(rank) - 1, rest.length), 0, f);
    rest.forEach((f, i) => { f.rank = i + 1; });
    settle(m);
  }
  return m;
}

export type FocusPatch = { text?: string; space?: string | null; status?: Focus["status"] };

export function changeFocus(m: Memory, id: string, p: FocusPatch, now = Date.now()): Memory {
  const f = m.focuses.find((x) => x.id === id);
  if (!f) throw new MemoryError("That focus isn't in the memory any more.");
  if (p.status !== undefined && !STATUS.includes(p.status)) throw new MemoryError("A focus is open, done or dropped.");
  const text = p.text === undefined ? f.text : textIn(p.text);
  if (!text) throw new MemoryError("A focus needs a few words.");
  const space = p.space === undefined ? f.space : spaceOf(p.space);
  if (text !== f.text || space !== f.space) { retitle(f, text); f.space = space; cameFrom(f, { edited: now }); f.touched = now; }
  if (p.status !== undefined && p.status !== f.status) {
    if (p.status === "open") f.rank = Infinity;
    f.status = p.status;
    f.touched = now;
  }
  settle(m);
  return m;
}

/** The named focuses in this order, in the places they hold now between them: one not named keeps its place, so one
 *  space's order can change alone, and one a call just added isn't thrown about by a page that hadn't seen it. */
export function reorder(m: Memory, ids: string[], now = Date.now()): Memory {
  const want = [...new Set(ids)].map((id) => m.focuses.find((f) => f.id === id && f.status === "open")).filter((f): f is Focus => !!f);
  const places = want.map((f) => f.rank).sort((a, b) => a - b);
  if (want.every((f, i) => f.rank === places[i])) return m;
  want.forEach((f, i) => { f.rank = places[i]!; });
  m.ranked = now;
  settle(m);
  return m;
}

/** one line of the big picture: new words, or none to take it out */
export function changeItem(m: Memory, id: string, p: { text?: string; space?: string | null }, now = Date.now()): Memory {
  const i = m.bigPicture.find((x) => x.id === id);
  if (!i) throw new MemoryError("That line isn't in the memory any more.");
  const text = p.text === undefined ? i.text : textIn(p.text);
  if (!text) { m.bigPicture = m.bigPicture.filter((x) => x !== i); return m; }
  const space = p.space === undefined ? i.space : spaceOf(p.space);
  if (text !== i.text || space !== i.space) { retitle(i, text); i.space = space; cameFrom(i, { edited: now }); i.touched = now; }
  return m;
}

/** what runs did for each focus, once per task of a run; a piece's newer words take its older ones' place */
export function addRuns(m: Memory, runs: Run[]): Memory {
  for (const run of runs) for (const p of run.pieces) {
    const f = p.kind === "focus" && p.focus ? m.focuses.find((x) => x.id === p.focus) : undefined;
    // fork: (Shepherdr review) one only starting has no task yet, only a stand-in name for it
    if (!f || p.status === "starting") continue;
    const note = textIn(p.note) || textIn(p.title), at = run.ended ?? run.started;
    const had = f.progress.find((x) => x.run === run.id && x.task === p.task);
    if (had) { had.note = note; had.at = at; } else f.progress.push({ run: run.id, task: p.task, note, at });
  }
  // (a stand-in name written down before that was seen to: no task is named so)
  for (const f of m.focuses) f.progress = f.progress.filter((x) => !/^[0-9a-f]{8}$/.test(x.task)).sort((a, b) => a.at - b.at).slice(-KEPT_PROGRESS);
  return m;
}

/** one change the page asks for (PATCH /api/momentum/memory): {focus, text?, space?, status?}, {item, text?, space?}
 *  or {rank: [ids]} */
export function applyPatch(m: Memory, b: any, now = Date.now()): Memory {
  if (Array.isArray(b?.rank) && b.rank.every((x: unknown) => typeof x === "string")) return reorder(m, b.rank, now);
  const str = (v: unknown) => v === undefined || typeof v === "string";
  if (!b || !str(b.text) || !(str(b.space) || b.space === null)) throw new MemoryError("Send a focus, an item or a rank to change.");
  if (typeof b.focus === "string") return changeFocus(m, b.focus, { text: b.text, space: b.space, status: b.status }, now);
  if (typeof b.item === "string") return changeItem(m, b.item, { text: b.text, space: b.space }, now);
  throw new MemoryError("Send a focus, an item or a rank to change.");
}

/* ---------- the file ---------- */

const file = () => join(momentumDir(), "memory.json");

/** The memory now (an empty one before the first call). */
export function readMemory(): Memory {
  let text: string;
  try { text = readFileSync(file(), "utf8"); } catch (e: any) { if (e?.code === "ENOENT") return empty(); throw e; }
  let m: any;
  try { m = JSON.parse(text); } catch { m = null; }
  // never taken for an empty memory: the next change would write over it
  if (!m || !Array.isArray(m.bigPicture) || !Array.isArray(m.focuses)) throw new MemoryError(`Momentum's memory can't be read: ${file()}`);
  if (m.version !== 1) throw new MemoryError("Momentum's memory is from a newer Shepherdr: update this one.");
  for (const f of m.focuses) f.progress ??= [];
  return m;
}

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e: any) { return e?.code === "EPERM"; } };
/** One writer at a time, other processes too: a lock file holding its writer's pid. A writer that died left it: taken
 *  over. A change takes milliseconds, so a wait is short; past 3 s it says so instead of writing anyway. */
function locked<T>(run: () => T): T {
  const lock = writable(`${file()}.lock`);
  mkdirSync(momentumDir(), { recursive: true, mode: 0o700 });
  const me = `${process.pid} ${randomBytes(6).toString("hex")}`;
  // written aside, then linked into place: the lock never shows without its writer's pid in it
  const mine = `${lock}.${randomBytes(4).toString("hex")}`;
  const fd = openSync(mine, "wx", 0o600);
  try { writeSync(fd, me); } finally { closeSync(fd); }
  try {
    for (const until = Date.now() + 3000; ;) {
      try { linkSync(mine, lock); break; } catch (e: any) { if (e?.code !== "EEXIST") throw e; }
      let held = "";
      try { held = readFileSync(lock, "utf8"); } catch { continue; }
      const pid = Number(held.split(" ")[0]);
      if (!pid || !alive(pid)) {
        const aside = `${mine}.old`;
        try {
          renameSync(lock, aside);
          // someone else took it over first and this is theirs: given back
          if (readFileSync(aside, "utf8") !== held) try { linkSync(aside, lock); } catch {}
          unlinkSync(aside);
        } catch {}
        continue;
      }
      if (Date.now() > until) throw new MemoryError("Momentum's memory is being changed by something else. Try again.");
      Bun.sleepSync(5);
    }
  } finally { unlinkSync(mine); }
  try { return run(); } finally { try { if (readFileSync(lock, "utf8") === me) unlinkSync(lock); } catch {} }
}

/** read, change, write whole: a reader sees the old file or the new one, never half of one */
function change(run: (m: Memory) => Memory): Memory {
  return locked(() => {
    const m = readMemory(), was = JSON.stringify(m), next = run(m);
    if (JSON.stringify(next) === was) return next;
    next.updated = Date.now();
    const tmp = writable(`${file()}.${process.pid}.tmp`);
    const fd = openSync(tmp, "w", 0o600);
    try { writeSync(fd, JSON.stringify(next, null, 1)); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(tmp, file());
    return next;
  });
}

export const applyCall = (call: SaidCall): Memory => change((m) => mergeCall(m, call));
export const editFocus = (id: string, patch: FocusPatch): Memory => change((m) => changeFocus(m, id, patch));
export const editItem = (id: string, patch: { text?: string; space?: string | null }): Memory => change((m) => changeItem(m, id, patch));
export const rankFocuses = (ids: string[]): Memory => change((m) => reorder(m, ids));
export const patchMemory = (body: unknown): Memory => change((m) => applyPatch(m, body));
/** The runs' progress into the memory; nothing new, nothing written. */
export const noteRuns = (runs: Run[]): Memory => change((m) => addRuns(m, runs));

/* ---------- runs and calls, read only: the switch and the call write them ---------- */

const ID = /^[\w-][\w.-]{0,120}$/;

/** one record, or null: not there, not whole, or not an id */
function record(dir: "runs" | "calls", id: string): any {
  if (!ID.test(id)) return null;
  try { const r = JSON.parse(readFileSync(join(momentumDir(), dir, `${id}.json`), "utf8")); return r && typeof r === "object" && r.id === id ? r : null; } catch { return null; }
}
function records(dir: "runs" | "calls"): any[] {
  let names: string[];
  try { names = readdirSync(join(momentumDir(), dir)); } catch { return []; }
  return names.filter((n) => n.endsWith(".json") && !n.startsWith(".")).map((n) => record(dir, n.slice(0, -5))).filter(Boolean);
}
const runOf = (r: any): Run | null => (r && Number.isFinite(r.started) ? { ...r, pieces: Array.isArray(r.pieces) ? r.pieces : [] } : null);

/** newest first */
export const listRuns = (): Run[] => records("runs").map(runOf).filter((r): r is Run => !!r).sort((a, b) => b.started - a.started);
export const readRun = (id: string): Run | null => runOf(record("runs", id));
export const listCalls = (): CallRow[] => records("calls").filter((c) => Number.isFinite(c.at)).sort((a, b) => b.at - a.at)
  .map((c) => ({ id: c.id, at: c.at, minutes: Number(c.minutes) || 0, recap: textIn(c.recap) }));
export const readCall = (id: string): any => record("calls", id);

/* ---------- /api/momentum/memory and /api/momentum/runs ---------- */

const SHOWN_RUNS = 30;

/** All the pages show, for a voice call's look (voice-data.ts SOURCES): the memory, your calls and the runs. */
export function momentumData() {
  const { bigPicture, focuses, updated } = noteRuns(listRuns());
  return { updatedAt: updated, bigPicture, focuses, calls: listCalls(), runs: listRuns().slice(0, SHOWN_RUNS) };
}

/** The memory page's part of the API; null: not one of its paths. */
export async function memoryRoute(req: Request, path: string): Promise<Response | null> {
  const m = /^\/api\/momentum\/(memory|runs)(?:\/(.+))?$/.exec(path);
  if (!m) return null;
  const json = (v: unknown, status = 200) => Response.json(v, { status, headers: { "cache-control": "no-store" } });
  const [, what, rest] = m;
  try {
    if (what === "memory" && !rest) {
      if (req.method === "GET") return json({ memory: noteRuns(listRuns()), calls: listCalls() });
      if (req.method === "PATCH") return json({ memory: patchMemory(await req.json().catch(() => null)) });
      return json({ error: "GET or PATCH" }, 405);
    }
    if (req.method !== "GET") return json({ error: "GET only" }, 405);
    if (what === "runs" && !rest) return json({ runs: listRuns().slice(0, SHOWN_RUNS) });
    // a call's words, read from the memory page
    const call = what === "memory" ? /^calls\/([^/]+)$/.exec(rest!)?.[1] : null;
    const found = what === "runs" ? readRun(rest!) : call ? readCall(call) : null;
    return found ? json(what === "runs" ? { run: found } : { call: found }) : json({ error: "not found" }, 404);
  } catch (e) {
    if (e instanceof MemoryError) return json({ error: e.message }, 400);
    console.error("momentum memory:", e);
    return json({ error: "Momentum's memory couldn't be read or written." }, 500);
  }
}

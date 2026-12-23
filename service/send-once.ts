// A page's send, once (SHEP-93): a phone that lost the answer asks again with the same id, and gets the same answer.
// What went in is kept on disk an hour (a service restart between the send and the page asking again must not send it
// twice); one that stayed in Claude Code's box is remembered so sending it again only presses its Enter; one held for
// the agent's turn that then couldn't go is told to the page (Chat.failed), never dropped quietly.
import { existsSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { DATA } from "./paths.ts";

const KEEP = 60 * 60_000;
/** fork: (Fix message stuck on Queued) what went in is known as long as a page keeps what it sent (web/src/outbox.ts KEEP_OUT) */
const KEEP_IN = 24 * 60 * 60_000;
const FILE = () => join(process.env.SHEPHERDR_DATA || DATA, "sent.json");

type Done = { at: number; result: unknown };
let done: Map<string, Done> | null = null;

function load(): Map<string, Done> {
  if (done) return done;
  done = new Map();
  try {
    if (existsSync(FILE())) for (const [k, v] of Object.entries(JSON.parse(readFileSync(FILE(), "utf8")) as Record<string, Done>)) if (Date.now() - v.at < KEEP_IN) done.set(k, v);
  } catch {}
  return done;
}

function save() {
  try {
    const tmp = `${FILE()}.tmp`;
    writeFileSync(tmp, JSON.stringify(Object.fromEntries([...load()].filter(([, v]) => !(v.result as { waiting?: boolean })?.waiting))), { mode: 0o600 });
    renameSync(tmp, FILE());
  } catch {}
}

/** sends on their way now, by the page's id */
const going = new Map<string, Promise<unknown>>();
/** ids whose message stayed in Claude Code's box: sent again, it gets Enter (core/send.js sendTyped again) */
const stuck = new Set<string>();

/** go() once per cid: asked again while on its way, the same answer; once it went in, its answer again (kept across
 *  a restart); one that failed may go again. go(again): its last try stayed in the box */
export function once(cid: string, go: (again: boolean) => Promise<unknown>): Promise<unknown> {
  const d = load();
  for (const [k, v] of d) if (Date.now() - v.at > KEEP_IN) d.delete(k);
  const was = d.get(cid);
  if (was) return Promise.resolve(was.result);
  const on = going.get(cid);
  if (on) return on;
  clearFailed(cid); // fork: (Fix message stuck on Queued) sent again: its last try's failure is over
  const p = go(stuck.has(cid));
  going.set(cid, p);
  p.then(
    (result) => {
      going.delete(cid);
      stuck.delete(cid);
      d.set(cid, { at: Date.now(), result });
      // one held for the agent's turn is held in memory only: after a restart it is gone, so its Retry must go again
      if (!(result as { waiting?: boolean })?.waiting) save();
    },
    (e) => {
      going.delete(cid);
      if ((e as { stuck?: boolean })?.stuck) stuck.add(cid);
    },
  );
  return p;
}

/** when a send went in (by its page's id), from its kept answer: null when it didn't, or isn't known here */
export function wentIn(cid: string): number | null {
  const was = load().get(cid);
  const r = was?.result as { ok?: boolean; waiting?: boolean; at?: number } | undefined;
  if (!was || !r?.ok || r.waiting) return null;
  return typeof r.at === "number" ? r.at : was.at;
}

/** held messages that couldn't go once the agent was free, by agent address: the page shows them failed with Retry */
const heldFailed = new Map<string, { cid: string; error: string; at: number }[]>();
export function noteFailed(addr: string, cid: string, error: string, stayed = false) {
  // it stayed in Claude Code's box: its Retry presses Enter only
  if (stayed) stuck.add(cid);
  // its Retry goes again (its answer was "held", not "in")
  if (load().delete(cid)) save();
  const list = (heldFailed.get(addr) ?? []).filter((f) => f.cid !== cid && Date.now() - f.at < KEEP);
  heldFailed.set(addr, [...list, { cid, error, at: Date.now() }]);
}
export function failedOf(addr: string | null | undefined): { cid: string; error: string; at: number }[] {
  return (heldFailed.get(addr ?? "") ?? []).filter((f) => Date.now() - f.at < KEEP).map(({ cid, error, at }) => ({ cid, error, at })); // fork: at, so a page tells a new failure from one it sent again after
}
/* fork: (Fix message stuck on Queued) what became of a held message, by its page's id alone: its agent may have been
   switched or restarted since, and the chat may not know the message again. */
function clearFailed(cid: string) {
  for (const [a, list] of heldFailed) if (list.some((f) => f.cid === cid)) heldFailed.set(a, list.filter((f) => f.cid !== cid));
}
/** a held one went in: kept as any send's answer, so it never goes twice, a restart of the service between too */
export function noteIn(cid: string, at: number) {
  load().set(cid, { at: Date.now(), result: { ok: true, at } });
  save();
}
/** a held one taken back: its id is free again */
export function forgetSend(cid: string) {
  clearFailed(cid);
  if (load().delete(cid)) save();
}
export type Fate = { state: "held" | "dropped" | "unknown" } | { state: "in"; at: number } | { state: "failed"; error: string; at: number };
export function fateOf(cid: string): Fate {
  if (going.has(cid)) return { state: "held" };
  for (const list of heldFailed.values()) {
    const f = list.find((x) => x.cid === cid);
    if (f) return { state: "failed", error: f.error, at: f.at };
  }
  const at = wentIn(cid);
  return at === null ? { state: "unknown" } : { state: "in", at };
}

/** tests: a restart (what is on disk is read again) */
export function forgetAll() {
  done = null;
  going.clear();
  stuck.clear();
  heldFailed.clear();
}

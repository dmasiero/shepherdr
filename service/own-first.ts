// fork: (Fix message stuck on Queued) a new agent's first message that was the person's own (a page sent it), by its log
// and place there. What pages sent is known for half an hour and in memory only (compat.ts sends); without this the
// message would turn into a "New session" line after that, or after a restart of the service.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DATA } from "./paths.ts";

const MOST = 500;
const FILE = () => join(process.env.SHEPHERDR_DATA || DATA, "own-first.json");
let known: Set<string> | null = null;

function load(): Set<string> {
  if (known) return known;
  known = new Set();
  try { if (existsSync(FILE())) known = new Set((JSON.parse(readFileSync(FILE(), "utf8")) as unknown[]).map(String)); } catch {}
  return known;
}

export const ownFirst = (key: string) => load().has(key);
export function noteOwnFirst(key: string) {
  const k = load();
  if (k.has(key)) return;
  k.add(key);
  known = new Set([...k].slice(-MOST));
  try {
    const tmp = `${FILE()}.tmp`;
    writeFileSync(tmp, JSON.stringify([...known]), { mode: 0o600 });
    renameSync(tmp, FILE());
  } catch {}
}
/** tests: a restart */
export function forgetOwnFirst() { known = null; }

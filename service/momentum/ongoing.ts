// fork: (Decide in Momentum's chat) what Momentum carries on with and its asks, for the page; the person's answer on its
// way to shepherdr-task; and two small files of this service's own beside state.json: the setting (decide.json) and the
// answers given (answers.json, the chat's short lines). ongoing.json is shepherdr-task's alone: only read here.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { momentumDir } from "../paths.ts";
import { ID, readOngoing, type Answered, type Carried } from "../../web/shared/momentum-ongoing.ts";

type Ran = { code: number; stdout: string; stderr: string };
const KEPT = 200, MAX_WORDS = 8000;
const read = (name: string): any => { try { return JSON.parse(readFileSync(join(momentumDir(), name), "utf8")); } catch { return null; } };
function save(name: string, v: unknown) {
  const to = join(momentumDir(), name), tmp = `${to}.${process.pid}.tmp`;
  mkdirSync(momentumDir(), { recursive: true, mode: 0o700 });
  writeFileSync(tmp, JSON.stringify(v), { mode: 0o600 });
  renameSync(tmp, to);
}

const answers = (): Answered[] => { const l = read("answers.json")?.answers; return Array.isArray(l) ? l.filter((a) => typeof a?.ask === "string" && typeof a.at === "number") : []; };
/** With no ongoing.json (a shepherdr-task from before it): only the setting, and the page stays as it was. */
export function carried(): Carried {
  const ongoing = readOngoing(read("ongoing.json"));
  return { decide: read("decide.json")?.on === true, ...(ongoing ? { ongoing, answers: answers() } : {}) };
}
export const setDecide = (on: boolean) => save("decide.json", { on });

const said = (r: Ran, out: any) => {
  const words = String(out?.error || r.stderr.trim().split("\n").pop() || "That didn't work.");
  return /invalid choice|unrecognized arguments/.test(words) ? "This Shepherdr can't take answers here yet. Open the task to decide." : words;
};
// answers on their way: a second device's, or the same tap sent again after a lost connection, never runs twice
const going = new Set<string>();

/** One answer: null when it went through, else why not. */
export async function answer(body: any, task: (args: string[]) => Promise<Ran>): Promise<string | null> {
  const { ask: id, option } = body ?? {};
  const words = typeof body?.words === "string" ? body.words.trim() : "";
  if (typeof id !== "string" || !ID.test(id) || typeof option !== "string" || !ID.test(option)) return "Momentum doesn't know that.";
  if (words.length > MAX_WORDS) return "That is too long to pass on. Say it shorter.";
  const item = readOngoing(read("ongoing.json"))?.find((x) => x.ask?.id === id);
  if (!item) return "This was answered already.";
  // the page's ask was put up again since, with another question or a newer try behind the same id
  if (typeof body.at === "number" && body.at !== item.ask!.at) return "This question changed meanwhile. Look at it again.";
  const picked = item.ask!.options.find((o) => o.id === option);
  if (!picked) return "That answer isn't offered any more.";
  if (option === "change" && !words) return "Say what to change.";
  if (going.has(id)) return "An answer to this is already on its way.";
  going.add(id);
  try {
    // one argument each, the words after "=": words that begin with a dash stay words
    const r = await task(["momentum", "answer", id, option, ...(words ? [`--words=${words}`] : []), "--json"]);
    let out: any = null;
    try { out = JSON.parse(r.stdout.trim().split("\n").pop() || "null"); } catch {}
    if (r.code !== 0 || out?.error) return said(r, out);
    // it went through whatever becomes of its line in the chat
    try { save("answers.json", { answers: [...answers(), { ask: id, title: item.title, option, label: picked.label, words: words || null, at: Date.now() }].slice(-KEPT) }); } catch (e) { console.error("momentum answers.json:", (e as Error).message); }
    return null;
  } finally { going.delete(id); }
}

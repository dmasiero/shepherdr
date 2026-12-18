// fork: (Alignment Call) one call, after the person is done talking: their recording is written down (whisper.ts), Claude
// makes the recap and the lists (distil.ts), the wrap-up corrects them, typed or as a voice call, and End call saves the
// words (calls/<id>.json) and puts the result in Momentum's memory (memory.ts applyCall).
// Until it is saved a call is a draft (drafts/<id>.json), so nothing is lost to a restart, and any device can go on with
// it. The sound is only ever on the person's device and, while it is read, in a temporary folder here: the device
// deletes its copy once the draft has the words.
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { writable } from "../paths.ts";
import { momentumDir } from "../paths.ts";
import { applyCall, editItem, readMemory } from "./memory.ts";
import type { Memory, SaidCall } from "../../web/shared/momentum.ts";
import type { Ask, Distilled } from "./distil.ts";

export type Line = { who: "you" | "momentum"; text: string };
export type Busy = "words" | "recap" | "reply" | "saving";
export type Draft = { id: string; at: number; secs: number; notes: { s: number; text: string }[]; transcript: string;
  recap: string[]; say: string; suggest: string[]; bigPicture: Distilled["bigPicture"]; over: string[]; focuses: Distilled["focuses"]; changes: Distilled["changes"];
  wrapup: Line[];
  /** the wrap-up has words Claude hasn't taken into the lists yet (a spoken one, or a reply that failed) */
  owed: boolean;
  /** ended: only the saving is left */
  ending?: boolean };
/** what the page gets: the draft, what is going on now, and what went wrong last */
export type CallView = Draft & { busy: Busy | null; error: string | null; saved?: boolean };
export type Saved = { id: string; at: number; minutes: number; transcript: string; recap: string; wrapup: Line[]; applied: boolean };

export type CallDeps = {
  spaces: () => string[];
  words: (pieces: Blob[], spaces: string[]) => Promise<string>;
  distil: (a: Ask) => Promise<Distilled>;
  speak: (text: string) => Promise<Blob>;
  /** the demo's own folder and memory; else Momentum's (paths.ts, memory.ts) */
  dir?: () => string;
  memory?: { read: () => Pick<Memory, "bigPicture" | "focuses">; apply: (call: SaidCall) => unknown; remove: (id: string) => unknown };
};

const ID = /^[a-z0-9][a-z0-9-]{5,63}$/;
const clip = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");
class No extends Error { constructor(message: string, readonly status = 400) { super(message); } }

export class AlignmentCalls {
  private busy = new Map<string, Busy>();
  private errors = new Map<string, string>();
  private spoken = new Map<string, { tag: string; wav: Promise<Blob> }>();
  constructor(private deps: CallDeps) {}

  private dir = () => (this.deps.dir ?? momentumDir)();
  private memory = () => this.deps.memory ?? { read: readMemory, apply: applyCall, remove: (id: string) => editItem(id, { text: "" }) };
  private file = (kind: "drafts" | "calls", id: string) => join(this.dir(), kind, `${id}.json`);
  private read<T>(kind: "drafts" | "calls", id: string): T | null {
    try { return JSON.parse(readFileSync(this.file(kind, id), "utf8")) as T; } catch { return null; }
  }
  private write(kind: "drafts" | "calls", id: string, v: object) {
    const f = writable(this.file(kind, id));
    mkdirSync(join(this.dir(), kind), { recursive: true, mode: 0o700 });
    writeFileSync(`${f}.tmp`, JSON.stringify(v, null, 2) + "\n", { mode: 0o600 });
    renameSync(`${f}.tmp`, f);
  }
  draft = (id: string) => (ID.test(id) ? this.read<Draft>("drafts", id) : null);
  private need(id: string) { const d = this.draft(id); if (!d) throw new No("That call isn't here any more.", 404); return d; }
  private change(id: string, f: (d: Draft) => void) { const d = this.need(id); f(d); this.write("drafts", id, d); return d; }

  view(id: string): CallView | null {
    const d = this.draft(id);
    return d ? { ...d, busy: this.busy.get(id) ?? null, error: this.errors.get(id) ?? null } : null;
  }
  /** the newest call not ended yet, so another device can go on with it */
  open(): CallView | null {
    let names: string[] = [];
    try { names = readdirSync(join(this.dir(), "drafts")); } catch {}
    const all = names.filter((n) => n.endsWith(".json")).map((n) => this.view(n.slice(0, -5))).filter((d): d is CallView => !!d);
    return all.sort((a, b) => b.at - a.at)[0] ?? null;
  }

  /** one thing at a time per call; its failure is kept for the page to show beside Try again */
  private async run<T>(id: string, what: Busy, f: () => Promise<T>): Promise<T> {
    if (this.busy.has(id)) throw new No("It's still working on that.", 409);
    this.busy.set(id, what);
    this.errors.delete(id);
    try { return await f(); }
    catch (e: any) { this.errors.set(id, String(e?.message ?? e)); throw e; }
    finally { this.busy.delete(id); }
  }

  /** "I'm done": the recording (none: only typed) and the notes. Answers once the words are saved: from then on the
   *  device may delete the sound. The recap then starts by itself (the person's tap asked for it). */
  async present(id: string, meta: { at?: unknown; secs?: unknown; notes?: unknown }, pieces: Blob[]): Promise<CallView> {
    if (!ID.test(id)) throw new No("Not a call.");
    if (this.read("calls", id)) throw new No("That call is saved already.", 409);
    if (!this.draft(id)) await this.run(id, "words", async () => {
      const notes = (Array.isArray(meta.notes) ? meta.notes : []).map((n: any) => ({ s: Math.max(0, Number(n?.s) || 0), text: clip(n?.text, 8000) })).filter((n) => n.text).slice(0, 500);
      const transcript = pieces.length ? await this.deps.words(pieces, this.deps.spaces()) : "";
      if (!transcript && !notes.length) throw new No("No words were heard in it. Was the microphone on?");
      const at = Number(meta.at);
      this.write("drafts", id, { id, at: at > 0 ? at : Date.now(), secs: Math.max(0, Math.round(Number(meta.secs) || 0)), notes, transcript,
        recap: [], say: "", suggest: [], bigPicture: [], over: [], focuses: [], changes: [], wrapup: [], owed: false } satisfies Draft);
    });
    if (!this.need(id).recap.length && !this.busy.has(id)) void this.recap(id).catch(() => {});
    return this.view(id)!;
  }

  private ask(d: Draft, more: Partial<Ask> = {}): Ask {
    return { spaces: this.deps.spaces(), memory: this.memory().read(), transcript: d.transcript, notes: d.notes.map((n) => n.text), ...more };
  }
  recap(id: string) {
    return this.run(id, "recap", async () => {
      const r = await this.deps.distil(this.ask(this.need(id)));
      this.change(id, (d) => Object.assign(d, r, { wrapup: r.say ? [{ who: "momentum", text: r.say }] : [] }));
    });
  }
  /** the wrap-up so far into the lists; say: Claude answers in it (a typed one) */
  private async take(id: string, say: boolean) {
    const d = this.need(id), heard = d.wrapup.length;
    const r = await this.deps.distil(this.ask(d, { now: { recap: d.recap, bigPicture: d.bigPicture, over: d.over, focuses: d.focuses }, wrapup: d.wrapup }));
    this.change(id, (x) => {
      Object.assign(x, { bigPicture: r.bigPicture, over: r.over, focuses: r.focuses, changes: r.changes, suggest: say ? r.suggest : [], owed: x.wrapup.length > heard });
      if (say && r.say) x.wrapup.push({ who: "momentum", text: r.say });
    });
  }
  /** a typed answer in the wrap-up (text empty: the last one again, after it failed) */
  reply(id: string, text: string) {
    return this.run(id, "reply", async () => {
      const t = clip(text, 8000);
      if (t) this.change(id, (d) => { d.wrapup.push({ who: "you", text: t }); d.owed = true; d.suggest = []; });
      if (this.need(id).owed) await this.take(id, true);
    });
  }
  /** a line of a spoken wrap-up, as it is said (voice.ts) */
  heard(id: string, who: Line["who"], text: string) {
    const t = clip(text, 8000);
    if (!t || !this.draft(id)) return;
    this.change(id, (d) => {
      const last = d.wrapup.at(-1);
      // its first words are the question already on screen
      if (last?.who === who && last.text === t) return;
      d.wrapup.push({ who, text: t });
      if (who === "you") { d.owed = true; d.suggest = []; }
    });
  }
  /** the person moved a focus up or down */
  order(id: string, ids: unknown) {
    if (this.busy.has(id)) throw new No("It's still working on that.", 409);
    const want = Array.isArray(ids) ? ids.map(Number) : [];
    return this.change(id, (d) => {
      if (want.length !== d.focuses.length || new Set(want).size !== want.length || want.some((i) => !d.focuses[i])) throw new No("The list changed meanwhile.", 409);
      d.focuses = want.map((i) => d.focuses[i]!);
    });
  }
  /** End call: what the wrap-up still owes goes into the lists, then the words are saved and the memory takes them.
   *  asIs: without asking Claude again (it failed, and the person wants what is there). */
  end(id: string, asIs = false): Promise<{ saved: Saved; focuses: { id: string; space: string | null; text: string }[]; changes: Distilled["changes"] }> {
    return this.run(id, "saving", async () => {
      this.change(id, (d) => { d.ending = true; });
      if (!this.need(id).recap.length) throw new No("There is no recap to save yet.", 409);
      if (this.need(id).owed && !asIs) await this.take(id, false);
      const d = this.need(id), now = Date.now(), was = this.memory().read();
      const spaces = this.deps.spaces();
      const spaceOf = (s: string) => spaces.find((x) => x.toLowerCase() === s.replace(/^#/, "").toLowerCase()) ?? null;
      const fresh = () => crypto.randomUUID().slice(0, 8);
      // new entries get their ids in the draft first: End call again after a failed save finds them, never doubles them
      const known = new Set([...was.bigPicture, ...was.focuses].map((x) => x.id));
      for (const x of [...d.bigPicture, ...d.focuses]) if (!known.has(x.id)) x.id = fresh();
      this.write("drafts", id, d);
      const bigPicture = d.bigPicture.map((b) => ({ id: b.id, space: spaceOf(b.space), text: b.text }));
      const focuses = d.focuses.map((f, i) => ({ id: f.id, space: spaceOf(f.space), text: f.text, rank: i + 1, status: "open" as const }));
      // what a call leaves out stays in the memory, so what it took off is said: an open focus is dropped (with what it
      // got done), and a line of the big picture that no longer holds goes
      const named = new Set(focuses.map((f) => f.id));
      const off = was.focuses.filter((f) => f.status === "open" && !named.has(f.id)).map((f) => ({ id: f.id, space: f.space, text: f.text, status: "dropped" as const }));
      const over = was.bigPicture.filter((b) => d.over?.includes(b.id) && !bigPicture.some((x) => x.id === b.id));
      const call: Saved = { id, at: d.at, minutes: Math.max(1, Math.round(d.secs / 60)), transcript: [d.transcript, ...d.notes.map((n) => `(typed) ${n.text}`)].filter(Boolean).join("\n"),
        recap: d.recap.join("\n\n"), wrapup: d.wrapup, applied: false };
      // the words first: a memory that can't be written loses nothing, and End call again finishes it
      this.write("calls", id, call);
      // what goes comes first: one said again without its id is the same one to the memory (by its words), and stays
      for (const b of over) this.memory().remove(b.id);
      this.memory().apply({ id, at: now, bigPicture, focuses: [...off, ...focuses] });
      this.write("calls", id, { ...call, applied: true });
      rmSync(this.file("drafts", id), { force: true });
      this.spoken.delete(id);
      return { saved: { ...call, applied: true }, focuses, changes: d.changes };
    });
  }
  /** the person threw the call away */
  drop(id: string) {
    if (this.busy.has(id)) throw new No("It's still working on that.", 409);
    if (this.draft(id)) rmSync(this.file("drafts", id), { force: true });
    this.errors.delete(id);
    this.spoken.delete(id);
  }
  /** the recap out loud: made once, then kept in memory only, for pausing and playing again */
  sound(id: string): Promise<Blob> {
    const d = this.need(id), text = d.recap.join("\n\n"), tag = createHash("sha256").update(text).digest("hex");
    if (!text) throw new No("There is no recap yet.", 409);
    const was = this.spoken.get(id);
    if (was?.tag === tag) return was.wav;
    const wav = this.deps.speak(text);
    const mine = { tag, wav };
    this.spoken.clear();
    this.spoken.set(id, mine);
    wav.catch(() => { if (this.spoken.get(id) === mine) this.spoken.delete(id); });
    return wav;
  }
  /** what a spoken wrap-up starts with (voice.ts): its own prompt and first words */
  wrapOpening(id: string) {
    const d = this.need(id);
    const first = d.wrapup.findLast((w) => w.who === "momentum")?.text || "Is that the right order?";
    return { type: "conversation_initiation_client_data", conversation_config_override: { agent: { first_message: first, prompt: { prompt: `You are Momentum, wrapping up an Alignment Call with the person, by voice. They talked about what matters; you gave them a recap. Now you settle the list together, in a short back-and-forth.

- Talk like a person: one or two short sentences a turn. One question at a time, the one whose answer changes the list most. When nothing is open, say the order once and that they can end the call.
- Take what they say as it is. Say back what changes in a few words ("They're first now."). Never argue, never add work of your own.
- You can't look anything up or do anything else on this call: use no tools, except hang_up right after their yes to "Are you sure you want to end the call?".
- The list is saved when the call ends.

Your recap:
${d.recap.join("\n")}

The focuses now, most important first:
${d.focuses.map((f, i) => `${i + 1}. ${f.text}${f.space ? ` (${f.space})` : ""}`).join("\n")}

The big picture:
${d.bigPicture.map((b) => `- ${b.text}`).join("\n")}${d.wrapup.length > 1 ? `\n\nSaid in the wrap-up so far:\n${d.wrapup.map((w) => `${w.who === "you" ? "Person" : "You"}: ${w.text}`).join("\n")}` : ""}` } } } };
  }

  /** /api/momentum/call[/<id>[/present|/recap.wav]] */
  async route(req: Request, path: string): Promise<Response> {
    const json = (v: unknown, status = 200) => Response.json(v, { status, headers: { "cache-control": "no-store" } });
    const [, id = "", what = ""] = path.match(/^\/api\/momentum\/call(?:\/([^/]+))?(?:\/([\w.]+))?$/) ?? [];
    try {
      if (!id) return req.method === "GET" ? json({ call: this.open() }) : json({ error: "not found" }, 404);
      if (!ID.test(id)) return json({ error: "not found" }, 404);
      if (req.method === "GET" && what === "recap.wav") return new Response(await this.sound(id), { headers: { "content-type": "audio/wav", "cache-control": "no-store" } });
      if (req.method === "GET" && !what) {
        const v = this.view(id);
        if (v) return json({ call: v });
        // the words aren't in yet, or they didn't come
        return json({ call: null, busy: this.busy.get(id) ?? null, error: this.errors.get(id) ?? null, saved: !!this.read("calls", id) });
      }
      if (req.method !== "POST") return json({ error: "not found" }, 404);
      if (what === "present") {
        const form = await req.formData().catch(() => null);
        let meta: any = null;
        try { meta = JSON.parse(String(form?.get("meta"))); } catch {}
        if (!form || !meta) throw new No("The recording didn't arrive whole.");
        return json({ call: await this.present(id, meta, form.getAll("sound").filter((x): x is File => x instanceof File && x.size > 0)) });
      }
      const a: any = await req.json().catch(() => null);
      if (a?.action === "recap") await this.recap(id);
      else if (a?.action === "reply") await this.reply(id, String(a.text ?? ""));
      else if (a?.action === "order") this.order(id, a.order);
      else if (a?.action === "end") return json(await this.end(id, a.asIs === true));
      else if (a?.action === "drop") { this.drop(id); return json({ ok: true }); }
      else throw new No("Not something a call does.");
      return json({ call: this.view(id) });
    } catch (e: any) {
      return json({ error: String(e?.message ?? e) }, e instanceof No ? e.status : 502);
    }
  }
}

// fork: (Alignment Call) the service's side: the whisper request, the recap's CLI, the draft, and what is saved.
import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AlignmentCalls, type CallDeps } from "./call.ts";
import { askWords, claudeArgv, readAnswer, type Ask, type Distilled } from "./distil.ts";
import { applyCall, editFocus, editItem, readMemory } from "./memory.ts";
import { speak } from "./speak.ts";
import { LOCAL, NO_WHISPER, oneWav, promptOf, transcribe, wavHead, whisperAt, wordsOf } from "./whisper.ts";
import { voiceCall } from "../voice.ts";

const dirs: string[] = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), "shep-mcall-")); dirs.push(d); return d; };
const store = process.env.SHEPHERDR_TASK_STORE;
const servers: { stop(force?: boolean): void }[] = [];
afterEach(() => { if (store === undefined) delete process.env.SHEPHERDR_TASK_STORE; else process.env.SHEPHERDR_TASK_STORE = store; for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); for (const s of servers.splice(0)) s.stop(true); });
const until = async (f: () => unknown, ms = 3000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error("never came"); await Bun.sleep(5); } };

const ID = "2026-12-17-abcd1234";
const ONE: Distilled = { recap: ["Here's what I heard.", "The app comes first."], say: "Are the uploads their own focus?", suggest: ["Their own"],
  bigPicture: [{ id: "", space: "", text: "Phone first" }], over: ["b1"], focuses: [{ id: "f1", space: "jsappdev", text: "Faster checks" }, { id: "", space: "#Shepherdr", text: "Less hopping" }], changes: [{ kind: "new", text: "Less hopping" }] };
function room(over: Partial<CallDeps> = {}) {
  // a test copy's store: the call and the memory both keep their files in its momentum folder
  process.env.SHEPHERDR_TASK_STORE = dir();
  const d = join(process.env.SHEPHERDR_TASK_STORE, "momentum"), asks: Ask[] = [];
  const calls = new AlignmentCalls({ spaces: () => ["jsappdev", "shepherdr"], words: async () => "The app comes first.", distil: async (a) => (asks.push(a), structuredClone(ONE)), speak: async () => new Blob(["x"]), ...over });
  return { d, asks, calls };
}
const sound = () => [new Blob(["sound"], { type: "audio/webm" })];
const idle = (c: AlignmentCalls) => until(() => !c.view(ID)?.busy);

test("the whisper request: one whole file, timestamps on, the names to spell in its prompt", async () => {
  let got: FormData | null = null, path = "", auth: string | null = null;
  const s = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(r) { path = new URL(r.url).pathname; auth = r.headers.get("authorization"); got = await r.formData() as FormData; return Response.json({ text: " So the app\n comes first.\n [BLANK_AUDIO]\n" }); } });
  servers.push(s);
  expect(await transcribe(new Blob(["wav"]), ["renix", "dotfiles"], { at: { url: `http://127.0.0.1:${s.port}` } })).toBe("So the app comes first.");
  expect(path).toBe("/inference");
  expect(auth).toBeNull();
  expect(got!.get("no_timestamps")).toBe("false");
  expect(got!.get("language")).toBe("en");
  expect(got!.getAll("file").length).toBe(1);
  for (const n of ["Shepherdr", "jsappdev", "Momentum", "renix", "dotfiles"]) expect(String(got!.get("prompt"))).toContain(n);
});

test("whisper elsewhere: its key by name, said plainly when it is missing; here: no key", async () => {
  const f = join(dir(), "momentum.json");
  expect(whisperAt(f, {} as any)).toEqual({ url: LOCAL });
  writeFileSync(f, JSON.stringify({ whisper: { url: "http://far:8091/", key: "WHISPER_KEY" } }));
  const at = whisperAt(f, {} as any);
  expect(at).toEqual({ url: "http://far:8091", key: "WHISPER_KEY" });
  let auth = "";
  const fetchFn = (async (_: string, i: RequestInit) => { auth = (i.headers as any).authorization; return Response.json({ text: "hi" }); }) as any;
  await transcribe(new Blob(["x"]), [], { at, fetchFn, secret: async () => "s3" });
  expect(auth).toBe("Bearer s3");
  await expect(transcribe(new Blob(["x"]), [], { at, fetchFn, secret: async () => undefined })).rejects.toThrow("WHISPER_KEY");
  const down = (async () => { throw new TypeError("refused"); }) as any;
  await expect(transcribe(new Blob(["x"]), [], { at: { url: LOCAL }, fetchFn: down })).rejects.toThrow(NO_WHISPER);
  expect(promptOf(["Shepherdr"]).match(/Shepherdr/g)!.length).toBe(1);
  expect(wordsOf("(coughs)\nI (really) mean it")).toBe("I (really) mean it");
});

test.if(!!Bun.which("ffmpeg"))("a recording in two pieces (a reload) becomes one WAV, and nothing stays on disk", async () => {
  const tone = (n: number) => new Blob([wavHead(n * 2), new Uint8Array(n * 2).fill(9)]);
  const was = process.env.TMPDIR, own = dir();
  process.env.TMPDIR = own;
  try {
    const wav = await oneWav([tone(16000), tone(8000)]);
    expect(wav.size).toBe(44 + 24000 * 2);
    await expect(oneWav([tone(16000), new Blob(["not sound"])])).rejects.toThrow("couldn't be read");
    expect(readdirSync(own)).toEqual([]);
  } finally { if (was === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = was; }
});

test("the recap runs the official CLI with documented flags only: print, no tools, nothing kept, no permission skipped", () => {
  const a = claudeArgv("claude");
  expect(a.slice(0, 4)).toEqual(["claude", "-p", "--output-format", "json"]);
  expect(a.filter((x) => x.startsWith("--")).sort()).toEqual(["--effort", "--json-schema", "--model", "--no-session-persistence", "--output-format", "--strict-mcp-config", "--system-prompt", "--tools"]);
  expect(a[a.indexOf("--tools") + 1]).toBe("");
});

test("its answer is checked, and a refusal is said as it is", () => {
  expect(readAnswer(JSON.stringify({ structured_output: ONE }))).toEqual(ONE);
  expect(readAnswer(JSON.stringify({ result: JSON.stringify(ONE) })).focuses.length).toBe(2);
  expect(() => readAnswer(JSON.stringify({ is_error: true, result: "You've hit your limit" }))).toThrow("You've hit your limit");
  expect(() => readAnswer(JSON.stringify({ result: "Sure!" }))).toThrow();
  expect(() => readAnswer("")).toThrow();
});

test("done: the words are saved before it answers, the recap follows, and the same call sent twice is written down once", async () => {
  let wrote = 0;
  const { d, calls, asks } = room({ words: async () => { wrote++; return "The app comes first."; } });
  const v = await calls.present(ID, { at: 5, secs: 1440, notes: [{ s: 3, text: "Phone first" }, { s: 4, text: " " }] }, sound());
  expect(v.transcript).toBe("The app comes first.");
  expect(JSON.parse(readFileSync(join(d, "drafts", `${ID}.json`), "utf8")).transcript).toBe("The app comes first.");
  await calls.present(ID, {}, sound());
  await idle(calls);
  expect(wrote).toBe(1);
  expect(asks.length).toBe(1);
  expect(asks[0]!.notes).toEqual(["Phone first"]);
  expect(askWords(asks[0]!)).toContain("The app comes first.");
  expect(calls.view(ID)!.recap).toEqual(ONE.recap);
  expect(calls.open()!.id).toBe(ID);
  // nothing of the sound is kept anywhere
  const all = readdirSync(d, { recursive: true }) as string[];
  expect(all.filter((f) => !f.endsWith(".json") && f.includes("."))).toEqual([]);
});

test("writing it down fails: no draft, so the device keeps the recording, and trying again works", async () => {
  let down = true;
  const { calls } = room({ words: async () => { if (down) throw new Error(NO_WHISPER); return "Words."; } });
  const form = () => { const f = new FormData(); f.set("meta", JSON.stringify({ at: 1, secs: 60 })); f.append("sound", new File(["s"], "sound")); return f; };
  const send = () => calls.route(new Request("http://x/", { method: "POST", body: form() }), `/api/momentum/call/${ID}/present`);
  const r = await send();
  expect(r.status).toBe(502);
  expect((await r.json() as any).error).toBe(NO_WHISPER);
  expect(calls.view(ID)).toBeNull();
  down = false;
  expect((await send()).status).toBe(200);
  expect(calls.view(ID)!.transcript).toBe("Words.");
});

test("silence and no notes is said, only typed needs no whisper", async () => {
  const { calls } = room({ words: async () => "" });
  await expect(calls.present(ID, {}, sound())).rejects.toThrow("No words were heard");
  const typed = room({ words: async () => { throw new Error("not asked"); } });
  expect((await typed.calls.present(ID, { notes: [{ s: 0, text: "Checks first" }] }, [])).transcript).toBe("");
});

test("wrap-up and End call: the words in calls/, the result in the memory, the draft gone", async () => {
  const { d, calls, asks } = room();
  const from = { call: "old", at: 1 };
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, "memory.json"), JSON.stringify({ version: 1, updated: 1, bigPicture: [{ id: "b1", space: null, text: "The old plan", from }, { id: "b2", space: null, text: "Calm screens", from }], focuses: [
    { id: "f1", space: "jsappdev", text: "Faster checks", rank: 1, status: "open", from, progress: [{ run: "r", task: "t", note: "4 min", at: 2 }] },
    { id: "f2", space: null, text: "Tidy machines", rank: 2, status: "open", from, progress: [] }, { id: "f3", space: null, text: "Old", rank: 3, status: "done", from, progress: [] }] }));
  await calls.present(ID, { at: 7, secs: 1440 }, sound());
  await idle(calls);
  await calls.reply(ID, "Their own, and first");
  expect(asks[1]!.wrapup!.at(-1)).toEqual({ who: "you", text: "Their own, and first" });
  expect(calls.view(ID)!.wrapup.map((w) => w.who)).toEqual(["momentum", "you", "momentum"]);
  const own = calls.view(ID)!.focuses[1]!.id;
  calls.move(ID, { key: own, after: null, before: "f1" });
  expect(() => calls.move(ID, { key: "gone", after: null, before: null })).toThrow("isn't on the list");
  const r = await calls.end(ID);
  // a typed wrap-up is in the lists already: Claude isn't asked again
  expect(asks.length).toBe(2);
  const m = readMemory();
  const by = (t: string) => m.focuses.find((f) => f.text === t)!;
  expect(by("Less hopping")).toMatchObject({ rank: 1, space: "shepherdr", status: "open", from: { call: ID } });
  expect(by("Faster checks")).toMatchObject({ id: "f1", rank: 2, progress: [{ note: "4 min" }] });
  expect(by("Tidy machines").status).toBe("dropped");
  expect(by("Old").status).toBe("done");
  // what the person said no longer holds is gone; what the call only left out stays
  expect(m.bigPicture.map((b) => [b.text, b.space])).toEqual([["Calm screens", null], ["Phone first", null]]);
  expect(JSON.parse(readFileSync(join(d, "calls", `${ID}.json`), "utf8"))).toMatchObject({ id: ID, at: 7, minutes: 24, transcript: "The app comes first.", recap: ONE.recap.join("\n\n"), applied: true });
  expect(r.focuses.map((f) => f.text)).toEqual(["Less hopping", "Faster checks"]);
  expect(existsSync(join(d, "drafts", `${ID}.json`))).toBe(false);
});

// fork: (Shepherdr review) a call left open (it can wait for days, on any device) while the memory page is used
test("what you changed on the memory page while the call was open stands when the call ends", async () => {
  const entry = (id: string, text: string) => ({ id, space: "", text });
  const list = [entry("f1", "Faster checks"), entry("f2", "Tidy machines"), entry("f3", "Quick search")];
  const { d, calls } = room({ distil: async () => ({ ...structuredClone(ONE), bigPicture: [entry("b2", "Calm screens"), entry("b3", "Ship weekly")], over: [], focuses: structuredClone(list) }) });
  const from = { call: "old", at: 1 };
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, "memory.json"), JSON.stringify({ version: 1, updated: 1, bigPicture: [{ id: "b2", space: null, text: "Calm screens", from }, { id: "b3", space: null, text: "Ship weekly", from }],
    focuses: ["Faster checks", "Tidy machines", "Quick search"].map((text, i) => ({ id: `f${i + 1}`, space: null, text, rank: i + 1, status: "open", from, progress: [] })) }));
  await calls.present(ID, { secs: 60 }, sound());
  await idle(calls);
  await Bun.sleep(5);
  editFocus("f1", { status: "done" });
  editFocus("f2", { text: "Tidy only the Mac" });
  editItem("b2", { text: "Calm screens, also at night" });
  editItem("b3", { text: "" });
  applyCall({ id: "other-device", at: Date.now(), bigPicture: [], focuses: [{ id: "f9", text: "From another call", rank: 1 }] });
  await Bun.sleep(5);
  await calls.end(ID);
  const m = readMemory(), by = (id: string) => m.focuses.find((f) => f.id === id)!;
  expect([by("f1").status, by("f2").text, by("f9").status, by("f3").status, m.bigPicture.map((b) => b.text)])
    .toEqual(["done", "Tidy only the Mac", "open", "open", ["Calm screens, also at night"]]);
});

test("a second call that names the same focuses without their ids keeps them, once each", async () => {
  const bare = { ...structuredClone(ONE), focuses: [{ id: "", space: "", text: "Quick search" }, { id: "", space: "shepherdr", text: "Less hopping" }] };
  const { calls } = room({ distil: async () => structuredClone(bare) });
  for (const id of [ID, `${ID}-2`]) {
    await calls.present(id, { secs: 60 }, sound());
    await until(() => !calls.view(id)?.busy);
    await calls.end(id);
  }
  expect(readMemory().focuses.map((f) => [f.rank, f.text, f.status])).toEqual([[1, "Quick search", "open"], [2, "Less hopping", "open"]]);
  expect(readMemory().bigPicture.length).toBe(1);
});

test("a spoken wrap-up is taken in at the end; if Claude can't, nothing is lost and it can be saved as it is", async () => {
  let fail = false;
  const { d, calls } = room({ distil: async () => { if (fail) throw new Error("Claude said: limit"); return structuredClone(ONE); } });
  await calls.present(ID, { secs: 60 }, sound());
  await idle(calls);
  calls.heard(ID, "momentum", ONE.say);   // its first words, on screen already
  calls.heard(ID, "you", "Put uploads first");
  expect(calls.view(ID)!.wrapup.length).toBe(2);
  fail = true;
  await expect(calls.end(ID)).rejects.toThrow("limit");
  expect(calls.view(ID)).toMatchObject({ ending: true, error: "Claude said: limit", owed: true });
  expect(existsSync(join(d, "memory.json"))).toBe(false);
  await calls.end(ID, true);
  expect(readMemory().focuses.length).toBe(2);
});

test("a memory that can't be written loses nothing, and End call again doubles nothing", async () => {
  const { d, calls } = room();
  await calls.present(ID, { secs: 60 }, sound());
  await idle(calls);
  writeFileSync(join(d, "memory.json"), "{ broken");
  await expect(calls.end(ID)).rejects.toThrow();
  expect(calls.draft(ID)).not.toBeNull();
  expect(readFileSync(join(d, "memory.json"), "utf8")).toBe("{ broken");
  rmSync(join(d, "memory.json"));
  await calls.end(ID);
  expect(readMemory().focuses.length).toBe(2);
});

test("paths in an id are refused, and thrown away is gone", async () => {
  const { calls } = room();
  expect((await calls.route(new Request("http://x/"), "/api/momentum/call/..%2Fmemory")).status).toBe(404);
  await calls.present(ID, { notes: [{ s: 0, text: "x" }] }, []);
  await idle(calls);
  calls.drop(ID);
  expect(calls.open()).toBeNull();
});

// fork: (Shepherdr review, part two) the bin works while the service does too: what it was working on must not bring the call back
test("thrown away while it is written down, or while the recap is made: it stays gone, and nothing is left of it", async () => {
  let go = () => {};
  const slow = async () => { await new Promise<void>((r) => { go = r; }); return "What I said."; };
  const { d, calls } = room({ words: slow });
  const post = (body: object) => calls.route(new Request("http://x/", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), `/api/momentum/call/${ID}`);
  const sent = calls.present(ID, { secs: 60 }, sound()).then(() => "kept", (e) => e.message);
  await Bun.sleep(5);
  expect((await post({ action: "drop" })).status).toBe(200);
  go();
  expect(await sent).toContain("thrown away");
  expect(calls.open()).toBeNull();
  expect(existsSync(join(d, "drafts", `${ID}.json`))).toBe(false);
  expect(await (await calls.route(new Request("http://x/"), `/api/momentum/call/${ID}`)).json()).toEqual({ call: null, busy: null, error: null, saved: false });
  // its recording was still on the way up
  await expect(calls.present(ID, { notes: [{ s: 0, text: "x" }] }, sound())).rejects.toThrow("thrown away");

  let answer = () => {};
  const r = room({ distil: async () => { await new Promise<void>((x) => { answer = x; }); return structuredClone(ONE); } });
  await r.calls.present(ID, { secs: 60 }, sound());
  expect(r.calls.view(ID)!.busy).toBe("recap");
  r.calls.drop(ID);
  expect(r.calls.open()).toBeNull();
  answer();
  await Bun.sleep(5);
  expect(r.calls.open()).toBeNull();
  expect(readdirSync(join(r.d, "drafts"))).toEqual([]);
});

/** a stand-in voice agent: says its first message, then what the test tells it */
function voice(onMessage: (m: any, send: (m: object) => void) => void) {
  const s = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (r, srv) => (srv.upgrade(r) ? undefined : new Response("no")), websocket: { message(ws, m) { onMessage(JSON.parse(String(m)), (x) => ws.send(JSON.stringify(x))); } } });
  servers.push(s);
  return async () => `ws://127.0.0.1:${s.port}/`;
}
const audio = (n: number) => ({ type: "audio", audio_event: { audio_base_64: Buffer.alloc(n, 1).toString("base64") } });

test("the recap out loud: the voice agent's first words, as one WAV, made once", async () => {
  let said = "", dials = 0;
  const dial = voice((m, send) => { if (m.type === "conversation_initiation_client_data") { dials++; said = m.conversation_config_override.agent.first_message; send(audio(640)); send(audio(320)); } });
  const { calls } = room({ speak: (t) => speak(t, dial, 60) });
  await calls.present(ID, { secs: 60 }, sound());
  await idle(calls);
  const wav = await calls.sound(ID);
  await calls.sound(ID);
  expect(said).toBe(ONE.recap.join("\n\n"));
  expect(wav.size).toBe(44 + 960);
  expect(dials).toBe(1);
  await expect(speak("x", async () => { throw new Error("Voice calls need an ElevenLabs key"); })).rejects.toThrow("ElevenLabs key");
});

test("the wrap-up by voice: its own opening, both sides kept, typed words answered, and no app tools", async () => {
  const { calls } = room();
  await calls.present(ID, { secs: 60 }, sound());
  await idle(calls);
  const heard: any[] = [];
  const dial = voice((m, send) => {
    heard.push(m);
    if (m.type === "conversation_initiation_client_data") {
      send({ type: "user_transcript", user_transcription_event: { user_transcript: "Put uploads first" } });
      send({ type: "client_tool_call", client_tool_call: { tool_name: "act", tool_call_id: "t1", parameters: { action: "delete", confirmed: true } } });
      send({ type: "agent_response", agent_response_event: { agent_response: "They're first now." } });
    }
  });
  const touched: string[] = [];
  const io: any = new Proxy({}, { get: (_, k) => (...a: unknown[]) => { touched.push(String(k)); return null; } });
  const told: any[] = [];
  const c = voiceCall({} as any, { io, hear: { snap: () => null, view: () => null, follow: () => ({ stop() {} }) }, where: {} as any, dial, log: () => {},
    talk: { opening: () => calls.wrapOpening(ID), said: (who, t) => calls.heard(ID, who, t) } }, { send: (x) => { if (typeof x === "string") told.push(JSON.parse(x)); }, close() {} });
  await until(() => calls.draft(ID)!.wrapup.length === 3);
  c.message(JSON.stringify({ type: "say", text: "And drop renix" }));
  await until(() => heard.some((m) => m.type === "user_message"));
  c.end();
  expect(heard[0].conversation_config_override.agent.first_message).toBe(ONE.say);
  expect(heard[0].conversation_config_override.agent.prompt.prompt).toContain("1. Faster checks (jsappdev)");
  expect(heard.find((m) => m.type === "client_tool_result")).toMatchObject({ tool_call_id: "t1", is_error: true });
  expect(touched.filter((k) => k !== "snap")).toEqual([]);
  expect(calls.draft(ID)!.wrapup.slice(1)).toEqual([{ who: "you", text: "Put uploads first" }, { who: "momentum", text: "They're first now." }, { who: "you", text: "And drop renix" }]);
  expect(calls.draft(ID)!.owed).toBe(true);
  expect(told.filter((m) => m.type === "said").length).toBe(3);
});

const texts = (c: AlignmentCalls) => c.view(ID)!.focuses.map((f) => f.text);
const four = (): Distilled => ({ ...structuredClone(ONE), focuses: ["A one", "B two", "C three", "D four"].map((text) => ({ id: "", space: "", text })) });
const key = (c: AlignmentCalls, text: string) => c.view(ID)!.focuses.find((f) => f.text === text)!.id;

test("a row moved by hand while Claude answers: the answer's change and the move are both kept, and Claude reads of it", async () => {
  let go = () => {}, asked: Ask[] = [];
  const { calls } = room({ distil: async (a) => {
    asked.push(structuredClone(a));
    if (!a.now) return four();
    await new Promise<void>((r) => { go = r; });
    // the list as it was asked, without B and with a new one first; ids left out, as a model may
    return { ...four(), focuses: [{ id: "", space: "", text: "E new" }, ...(a.now.focuses as any[]).filter((f) => f.text !== "B two").map((f) => ({ ...f, id: "" }))], say: "B is off." };
  } });
  await calls.present(ID, { secs: 60 }, sound());
  await idle(calls);
  const d = key(calls, "D four");
  const answer = calls.reply(ID, "Drop B, add E");
  await until(() => asked.length === 2);
  calls.move(ID, { key: d, after: key(calls, "A one"), before: key(calls, "B two") });
  expect(texts(calls)).toEqual(["A one", "D four", "B two", "C three"]);
  go();
  await answer;
  expect(texts(calls)).toEqual(["E new", "A one", "D four", "C three"]);
  expect(calls.view(ID)!.focuses.find((f) => f.text === "D four")!.id).toBe(d);
  // all that was said is taken in: the move by itself owes Claude nothing
  expect(calls.view(ID)!.owed).toBe(false);
  const hand = calls.view(ID)!.wrapup.filter((w) => w.hand);
  expect(hand).toEqual([{ who: "you", hand: d, text: '(by hand, on the screen) I moved "D four" to right after "A one".' }]);
  // the same one moved on is one line, where it ended
  calls.move(ID, { key: d, after: null, before: key(calls, "E new") });
  calls.move(ID, { key: d, after: key(calls, "C three"), before: null });
  expect(calls.view(ID)!.wrapup.filter((w) => w.hand).length).toBe(2);
  expect(askWords({ ...asked[1]!, wrapup: calls.view(ID)!.wrapup })).toContain('Person: (by hand, on the screen) I moved "D four" to right after "C three".');
});

test("the voice's own changes to the list: by words or number, unclear ones change nothing", async () => {
  const { calls } = room({ distil: async () => four() });
  await calls.present(ID, { secs: 60 }, sound());
  await idle(calls);
  expect(calls.listChange(ID, { do: "remove", focus: "b two" }).result).toContain("1. A one\n2. C three\n3. D four");
  calls.listChange(ID, { do: "move", focus: "the four", to: 1 });
  expect(texts(calls)).toEqual(["D four", "A one", "C three"]);
  calls.listChange(ID, { do: "add", text: "E new", to: 2 });
  calls.listChange(ID, { do: "reword", focus: "3", text: "A better one" });
  calls.listChange(ID, { do: "move", focus: "D four", to: 99 });
  expect(texts(calls)).toEqual(["E new", "A better one", "C three", "D four"]);
  for (const p of [{ do: "remove", focus: "something else" }, { do: "move", focus: "C three" }, { do: "add" }, { do: "sort" }, {}]) expect(calls.listChange(ID, p)).toMatchObject({ error: true });
  expect(texts(calls).length).toBe(4);
});

test("a wrap-up by voice: a drag tells the voice the new order without making it talk, and its own change keeps the drag", async () => {
  const { calls } = room({ distil: async () => four() });
  await calls.present(ID, { secs: 60 }, sound());
  await idle(calls);
  const heard: any[] = [];
  let say = (_: object) => {};
  const dial = voice((m, send) => { heard.push(m); say = send; });
  const io: any = { snap: () => null };
  const told: any[] = [];
  const c = voiceCall({} as any, { io, hear: { snap: () => null, view: () => null, follow: () => ({ stop() {} }) }, where: {} as any, dial, log: () => {},
    talk: { opening: () => calls.wrapOpening(ID), said: (who, t) => calls.heard(ID, who, t), list: (p) => calls.listChange(ID, p), follow: (t) => calls.follow(ID, t), now: () => calls.listNow(ID) } },
    { send: (x) => { if (typeof x === "string") told.push(JSON.parse(x)); }, close() {} });
  await until(() => heard.length);
  const prompt = heard[0].conversation_config_override.agent.prompt.prompt;
  expect(prompt).toContain("never read the order out");
  expect(prompt).not.toContain("say the order once");
  // two moves close together: one quiet note, with the order after both
  calls.move(ID, { key: key(calls, "D four"), after: null, before: key(calls, "A one") });
  calls.move(ID, { key: key(calls, "C three"), after: key(calls, "D four"), before: key(calls, "A one") });
  await until(() => heard.length === 2);
  expect(heard[1].type).toBe("contextual_update");
  expect(heard[1].text).toContain("1. D four\n2. C three\n3. A one\n4. B two");
  // what was heard before the drag, done after it: one change, not a whole list that would undo the drag
  say({ type: "client_tool_call", client_tool_call: { tool_name: "focus_list", tool_call_id: "t2", parameters: { do: "remove", focus: "A one" } } });
  await until(() => heard.length === 3);
  expect(heard[2]).toMatchObject({ type: "client_tool_result", tool_call_id: "t2", is_error: false });
  expect(texts(calls)).toEqual(["D four", "C three", "B two"]);
  // a move, then words typed at once: the voice knows of the move first
  calls.move(ID, { key: key(calls, "B two"), after: null, before: key(calls, "D four") });
  c.message(JSON.stringify({ type: "say", text: "Anything else?" }));
  await until(() => heard.length === 5);
  expect(heard.slice(3).map((m) => m.type)).toEqual(["contextual_update", "user_message"]);
  expect(heard.filter((m) => m.type === "user_message").length).toBe(1);
  c.end();
  // the call is over: nobody is told any more
  calls.move(ID, { key: key(calls, "B two"), after: key(calls, "C three"), before: null });
  await Bun.sleep(350);
  expect(heard.length).toBe(5);
});

test("replies say what changed, never the order", () => {
  const argv = claudeArgv("claude");
  expect(argv[argv.indexOf("--system-prompt") + 1]).toContain("Never say the order or go through the list");
});

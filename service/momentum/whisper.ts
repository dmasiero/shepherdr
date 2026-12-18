// fork: (Alignment Call) what was said, written down by the whisper service on the person's own machine (whisper.cpp's
// server, /inference), never by ElevenLabs. The whole recording goes as one file, with timestamps on (off, the server's
// default there, it left out words) and a prompt with the names it should spell right. Only words come back.
// Where: 127.0.0.1:8090, no key. A service on another machine names the keyed way in and its key's name in
// <config>/momentum.json: { "whisper": { "url": "http://nextgate:8091", "key": "WHISPER_KEY" } }; the key itself stays in
// Settings › Secrets and is never logged.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { where } from "../paths.ts";
import { spawn } from "../spawn.ts";

export const LOCAL = "http://127.0.0.1:8090";
export const NO_WHISPER = "This machine has no whisper service to write down what you said. Your recording is kept on this device.";
export const RATE = 16000;
export type Whisper = { url: string; key?: string };
const NAMES = ["Shepherdr", "jsappdev", "Momentum", "Housekeeper", "Claude", "Codex", "nextgate"];

/** Where the words are written: the settings file's own place (a key by name), else this machine's service. */
export function whisperAt(file = join(dirname(where().settings), "momentum.json"), env = process.env): Whisper {
  if (env.SHEPHERDR_WHISPER) return { url: env.SHEPHERDR_WHISPER };   // a test's fake
  let w: any = null;
  try { w = JSON.parse(readFileSync(file, "utf8"))?.whisper; } catch {}
  if (typeof w?.url !== "string" || !/^https?:\/\//.test(w.url)) return { url: LOCAL };
  return { url: w.url.replace(/\/+$/, ""), ...(typeof w.key === "string" && w.key ? { key: w.key } : {}) };
}

/** The names it should spell right, as a sentence whisper takes as what came before. */
export const promptOf = (spaces: string[]) => `A talk about ${[...new Set([...NAMES, ...spaces.map((s) => s.trim()).filter(Boolean)])].slice(0, 60).join(", ")}.`;

/** The request: the whole file, timestamps on, the prompt. */
export function whisperForm(wav: Blob, spaces: string[]) {
  const f = new FormData();
  f.set("file", wav, "call.wav");
  f.set("response_format", "json");
  f.set("language", "en");
  f.set("temperature", "0.0");
  f.set("no_timestamps", "false");
  f.set("prompt", promptOf(spaces));
  return f;
}

/** Only the words: whisper's lines joined, its marks for silence and noise ("[BLANK_AUDIO]", "(coughs)") left out. */
export const wordsOf = (text: string) => text.replace(/\[(?:[A-Z_ ]+|\d[\d:., >-]*)\]|^\s*\([a-z ]+\)\s*$/gm, " ").replace(/\s+/g, " ").trim();

export async function transcribe(wav: Blob, spaces: string[], deps: { at?: Whisper; secret?: (name: string) => Promise<string | undefined>; fetchFn?: typeof fetch } = {}): Promise<string> {
  const at = deps.at ?? whisperAt();
  const headers: Record<string, string> = {};
  if (at.key) {
    const key = await deps.secret?.(at.key);
    if (!key) throw new Error(`The whisper service needs its key: add ${at.key} in Settings › Secrets.`);
    headers.authorization = `Bearer ${key}`;
  }
  let r: Response;
  // (a long call takes seconds; a busy service, shared with dictation, a little more)
  try { r = await (deps.fetchFn ?? fetch)(`${at.url}/inference`, { method: "POST", headers, body: whisperForm(wav, spaces), redirect: "error", signal: AbortSignal.timeout(170_000) }); }
  catch (e: any) {
    if (e?.name === "TimeoutError") throw new Error("The whisper service took too long to write down what you said.");
    throw new Error(at.url === LOCAL ? NO_WHISPER : "Can't reach the whisper service that writes down what you said.");
  }
  if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? "The whisper service doesn't accept its key." : `The whisper service couldn't write it down (${r.status}).`);
  const body = await r.json().catch(() => null) as { text?: unknown; error?: unknown } | null;
  if (typeof body?.text !== "string") throw new Error("The whisper service gave no words back.");
  return wordsOf(body.text);
}

/** A 16 kHz mono 16-bit WAV's first 44 bytes. */
export function wavHead(bytes: number, rate = RATE) {
  const v = new DataView(new ArrayBuffer(44));
  const tag = (at: number, s: string) => { for (let i = 0; i < 4; i++) v.setUint8(at + i, s.charCodeAt(i)); };
  tag(0, "RIFF"); v.setUint32(4, 36 + bytes, true); tag(8, "WAVE"); tag(12, "fmt "); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); tag(36, "data"); v.setUint32(40, bytes, true);
  return new Uint8Array(v.buffer);
}

/** The recording as the one WAV whisper reads: what the browser kept (WebM or MP4; a second piece only after a reload or
 *  a lost microphone), each read by ffmpeg and joined end to end. Nothing of it stays on disk. */
export async function oneWav(pieces: Blob[]): Promise<Blob> {
  const dir = mkdtempSync(join(tmpdir(), "shep-call-"));
  try {
    const pcm: Uint8Array<ArrayBuffer>[] = [];
    for (const [i, p] of pieces.entries()) {
      const from = join(dir, `in${i}`), to = join(dir, `out${i}`);
      await Bun.write(from, p);
      let code = 1;
      try {
        const run = spawn(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", from, "-vn", "-ac", "1", "-ar", String(RATE), "-f", "s16le", to], { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
        code = await run.exited;
      } catch { throw new Error("This machine needs ffmpeg to read the recording."); }
      const out = code === 0 ? new Uint8Array(await Bun.file(to).arrayBuffer()) : null;
      // a piece that can't be read stops it here: never words with a hole in them, and the recording is kept
      if (!out) throw new Error("The recording couldn't be read.");
      pcm.push(out);
    }
    return new Blob([wavHead(pcm.reduce((n, p) => n + p.length, 0)), ...pcm], { type: "audio/wav" });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

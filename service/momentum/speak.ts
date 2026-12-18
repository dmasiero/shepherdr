// fork: (Alignment Call) the recap out loud, in the voice a call has and by a call's own route (the person's ElevenLabs
// voice agent, service/voice.ts): the recap is that agent's first words. They are gathered here as one WAV and the line
// is closed, so the page can pause, go back and play it again without asking ElevenLabs twice. Nothing is heard or kept.
import { wavHead, RATE } from "./whisper.ts";

/** how long without more sound means it said everything */
export const QUIET = 2500;
const MAX = 150_000;

export function speak(text: string, dial: () => Promise<string>, quiet = QUIET): Promise<Blob> {
  return new Promise((done, fail) => {
    const pcm: Uint8Array<ArrayBuffer>[] = [];
    let ws: WebSocket | null = null, over = false, idle: ReturnType<typeof setTimeout> | null = null;
    const stop = (why?: string) => {
      if (over) return;
      over = true;
      clearTimeout(limit);
      if (idle) clearTimeout(idle);
      try { ws?.close(); } catch {}
      const n = pcm.reduce((a, b) => a + b.length, 0);
      if (why || !n) return fail(new Error(why ?? "The voice said nothing."));
      done(new Blob([wavHead(n), ...pcm], { type: "audio/wav" }));
    };
    // cut off part way is no recap: it is said as a failure, and the page shows the words
    const limit = setTimeout(() => stop("The voice took too long."), MAX);
    dial().then((url) => {
      if (over) return;
      ws = new WebSocket(url);
      ws.onopen = () => ws!.send(JSON.stringify({ type: "conversation_initiation_client_data",
        conversation_config_override: { agent: { prompt: { prompt: "You read one message out loud, then say nothing more. Use no tools." }, first_message: text } } }));
      ws.onmessage = (e) => {
        let m: any;
        try { m = JSON.parse(String(e.data)); } catch { return; }
        if (m.type === "ping") ws!.send(JSON.stringify({ type: "pong", event_id: m.ping_event?.event_id }));
        else if (m.type === "conversation_initiation_metadata" && !/pcm_16000/.test(m.conversation_initiation_metadata_event?.agent_output_audio_format ?? "pcm_16000")) stop("The voice speaks in a format the page can't play.");
        else if (m.type === "audio" && typeof m.audio_event?.audio_base_64 === "string") {
          pcm.push(new Uint8Array(Buffer.from(m.audio_event.audio_base_64, "base64")));
          if (idle) clearTimeout(idle);
          // (the sound comes faster than it plays: a gap means the end)
          idle = setTimeout(() => stop(), quiet);
        }
      };
      ws.onerror = () => {};
      ws.onclose = (e) => stop(pcm.length && idle ? "The voice was cut off." : `The voice couldn't read it (${String(e.reason || e.code).slice(0, 120)}).`);
    }, (e) => stop(String(e?.message ?? e)));
  });
}
export { RATE };

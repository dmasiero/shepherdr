// fork: (Lighter page load) what goes compressed on a page's socket and what doesn't, read off the wire frame by frame
// from a real Bun server with the service's own settings and the real Live.
import { afterAll, expect, test } from "bun:test";
import net from "node:net";
import { inflateRawSync, constants } from "node:zlib";
import { Live } from "./live.ts";
import { ZIP, ZIP_FROM, canZip, noZip } from "./zip.ts";

const CHROME = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36";
const FIREFOX = "Mozilla/5.0 (X11; Linux x86_64; rv:145.0) Gecko/20100101 Firefox/145.0";
const SAFARI = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15";
const IPHONE_CHROME = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/142.0.0.0 Mobile/15E148 Safari/604.1";
const IPHONE_FIREFOX = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/145.0 Mobile/15E148 Safari/605.1.15";

const snap = (said: string) => ({ name: "demo", places: [], tasks: Array.from({ length: 300 }, (_, i) => ({ id: `t${i}`, title: `Task ${i}`, status: "work", said: i ? "" : said })) });
const chat = { key: "p:a", messages: Array.from({ length: 40 }, (_, i) => ({ id: `m${i}`, who: "agent", text: `Message ${i}: the tests pass. `.repeat(6) })) }; // fewer than live.ts's FIRST_MESSAGES: sent whole

const live = new Live({ on() {} } as any, { on() {}, load: async () => ({}) } as any, () => null, "0");
live.compat = { addrOf: () => "t1", historyOf: () => null, chat: () => chat, freshChat: () => null } as any;
live.chats = { watch: (_: string, w: any) => w(null, null), unwatch() {} } as any;
live.setSnapshot(snap("one"));

const PCM = new Uint8Array(8000), LINE = new TextEncoder().encode("$ ls -la\r\n".repeat(800));
const server = Bun.serve({
  port: 0, hostname: "127.0.0.1",
  fetch(req, srv) {
    const path = new URL(req.url).pathname;
    if (!canZip(path, req.headers.get("user-agent"))) noZip(req);
    return srv.upgrade(req, { data: { who: "x", path } as any }) ? undefined : new Response("no", { status: 400 });
  },
  websocket: {
    perMessageDeflate: ZIP,
    open(ws: any) { if (ws.data.path === "/api/ws") live.join(ws); else ws.send(ws.data.path === "/api/voice" ? PCM : LINE); },
    message(ws: any, m) { live.message(ws, String(m)); },
    close(ws: any) { live.leave(ws); },
  },
});
afterAll(() => { server.stop(true); });

type Frame = { zip: boolean; len: number; text: string };
/** a client that shows each frame as it came: compressed (RSV1) or not, and its length on the wire */
async function open(path: string, agent: string, offer = true) {
  const frames: Frame[] = [];
  let buf = Buffer.alloc(0), head = "";
  const sock = net.connect(server.port!, "127.0.0.1");
  sock.write(`GET ${path} HTTP/1.1\r\nHost: x\r\nUser-Agent: ${agent}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n${offer ? "Sec-WebSocket-Extensions: permessage-deflate; client_max_window_bits\r\n" : ""}\r\n`);
  sock.on("data", (d) => {
    buf = Buffer.concat([buf, d as Buffer]);
    if (!head) {
      const i = buf.indexOf("\r\n\r\n");
      if (i < 0) return;
      head = buf.subarray(0, i).toString();
      buf = buf.subarray(i + 4);
    }
    while (buf.length >= 2) {
      let len = buf[1]! & 127, at = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); at = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); at = 10; }
      if (buf.length < at + len) return;
      const zip = !!(buf[0]! & 64), body = buf.subarray(at, at + len);
      const raw = zip ? inflateRawSync(Buffer.concat([body, Buffer.from([0, 0, 255, 255])]), { finishFlush: constants.Z_SYNC_FLUSH }) : body;
      frames.push({ zip, len, text: raw.toString() });
      buf = buf.subarray(at + len);
    }
  });
  const until = async (n: number) => { for (let i = 0; i < 400 && frames.length < n; i++) await Bun.sleep(5); expect(frames.length).toBe(n); };
  /** a page's message, masked with zeros as a client must (short ones only) */
  const say = (m: object) => { const b = Buffer.from(JSON.stringify(m)); expect(b.length).toBeLessThan(126); sock.write(Buffer.concat([Buffer.from([0x81, 0x80 | b.length, 0, 0, 0, 0]), b])); };
  return { frames, until, say, agreed: () => /^sec-websocket-extensions: permessage-deflate/im.test(head), end: () => sock.destroy() };
}

test("the snapshot, a whole chat and a big patch go compressed; small messages don't", async () => {
  const p = await open("/api/ws", CHROME);
  await p.until(2);
  expect(p.agreed()).toBe(true);
  expect(p.frames.map((f) => f.zip)).toEqual([false, true]); // hello, the snapshot
  expect(JSON.parse(p.frames[1]!.text)).toEqual({ type: "snapshot", snapshot: snap("one") });
  expect(p.frames[1]!.len).toBeLessThan(p.frames[1]!.text.length / 3);

  p.say({ type: "watch", visible: true, chats: ["p:a"] });
  await p.until(3);
  expect(p.frames[2]!.zip).toBe(true);
  expect(JSON.parse(p.frames[2]!.text)).toEqual({ type: "chat", chat });

  live.setSnapshot(snap("two")); // one task changed
  await p.until(4);
  expect(p.frames[3]).toMatchObject({ zip: false });
  expect(JSON.parse(p.frames[3]!.text).type).toBe("patch");
  live.setSnapshot(snap("a long word ".repeat(ZIP_FROM / 10)));
  await p.until(5);
  expect(p.frames[4]).toMatchObject({ zip: true });
  expect(JSON.parse(p.frames[4]!.text).type).toBe("patch");

  p.say({ type: "ping", at: 1 }); // and a small one after a compressed one still comes
  await p.until(6);
  expect(p.frames[5]).toMatchObject({ zip: false, text: '{"type":"pong","at":1}' });
  p.end();
  live.setSnapshot(snap("one"));
});

test("Safari, every iPhone browser and a client that doesn't offer it get the same messages uncompressed", async () => {
  for (const [agent, offer] of [[SAFARI, true], [IPHONE_CHROME, true], [IPHONE_FIREFOX, true], [CHROME, false]] as const) {
    const p = await open("/api/ws", agent, offer);
    await p.until(2);
    expect(p.agreed()).toBe(false);
    expect(p.frames.some((f) => f.zip)).toBe(false);
    expect(JSON.parse(p.frames[1]!.text)).toEqual({ type: "snapshot", snapshot: snap("one") });
    p.end();
  }
});

test("a terminal's, call's, screen's and desktop's socket never agrees to compress", async () => {
  for (const path of ["/api/terminal", "/api/voice", "/api/screen", "/api/desktop"]) {
    const p = await open(path, CHROME);
    await p.until(1);
    expect(p.agreed()).toBe(false);
    expect(p.frames[0]).toMatchObject({ zip: false, len: 8000 });
    p.end();
  }
});

test("only a page's own socket, in a browser that goes on after it", () => {
  expect(canZip("/api/ws", CHROME)).toBe(true);
  expect(canZip("/api/ws", FIREFOX)).toBe(true);
  expect(canZip("/api/ws", SAFARI)).toBe(false);
  expect(canZip("/api/ws", null)).toBe(false);
  expect(canZip("/api/terminal", CHROME)).toBe(false);
});

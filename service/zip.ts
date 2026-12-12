// fork: (Lighter page load) big messages to a page go compressed (the WebSocket's own permessage-deflate): the
// snapshot and whole chats are repetitive JSON, hundreds of KB on every page open and reconnect. Only /api/ws agrees to
// it, and only big messages use it: a terminal's, call's, screen's or desktop's frames are tiny or already compressed.

/** Bun.serve's perMessageDeflate: one compressor for all sockets, so an open page costs no memory. Not "dedicated":
 *  up to Bun 1.4.3 at least that always works with a 512-byte window and packs a snapshot to 64%, not 21%. */
export const ZIP = { compress: "shared", decompress: "shared" } as const;

/** a message this long (in characters) goes compressed; shorter ones aren't worth the work */
export const ZIP_FROM = 4096;

/** Sends a page a message, compressed when it's big (and its socket agreed to it: else Bun sends it as it is). */
export const sendZip = (ws: { send(text: string, compress?: boolean): unknown }, text: string) => ws.send(text, text.length >= ZIP_FROM);

/** May this socket compress: a page's own, in Chrome (Edge, Android's too) or Firefox. Safari, and every browser on an
 *  iPhone, closes the socket after a message that packs to under about 4 KB: Bun ends it with a final block (RFC 7692
 *  7.2.3.4) and WebKit can't go on from there (oven-sh/bun#25673, WebKit bug 326651, both seen Dec 2026). They get
 *  every message as it is, as before. */
export const canZip = (path: string, agent: string | null) => path === "/api/ws" && /\b(Chrome|Firefox)\/\d/.test(agent ?? "");

/** A socket that stays uncompressed both ways (once agreed, a browser compresses all it sends, a call's microphone
 *  too). Set, not deleted: Bun reads a deleted header from the request as it came. */
export const noZip = (req: Request) => req.headers.set("sec-websocket-extensions", "none");

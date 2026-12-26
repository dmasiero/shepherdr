// SHEP-142: a chat's pictures and videos as /api/file serves them
import { expect, test } from "bun:test";
import { mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { answerFiles } from "./compat.ts";
import { keep, served, smaller, span, THUMB_FROM, uploadName } from "./media.ts";

// fork: (Shepherdr review)
test("photos with one name in one moment are kept apart, and a name with no Latin letter keeps its ending", () => {
  const names = ["image.jpg", "image.jpg", "image.jpg", "фото.png", "写真.HEIC", "../../.ssh/id", "a b.mov", ""].map((n) => uploadName(n, 1_700_000_000_000));
  expect(new Set(names).size).toBe(8);
  expect(names.map((n) => n.replace(/^web-[0-9a-z]+-/, ""))).toEqual(["image.jpg", "image.jpg", "image.jpg", "file.png", "file.HEIC", "ssh-id", "a-b.mov", "file"]);
  expect(answerFiles(names.map((n) => `/x/${n}`).join("\n")).paths.length).toBe(8);
});

test("a Range header's span", () => {
  expect(span(null, 100)).toBe(null);
  expect(span("bytes=0-9", 100)).toEqual([0, 9]);
  expect(span("bytes=90-", 100)).toEqual([90, 99]);
  expect(span("bytes=-10", 100)).toEqual([90, 99]);
  expect(span("bytes=50-500", 100)).toEqual([50, 99]);
  expect(span("bytes=100-", 100)).toBe("bad");
  expect(span("items=0-1", 100)).toBe(null);
});

test("a part of a file, or all of it, never runnable as a page", async () => {
  const body = new Blob([new Uint8Array(100).map((_, i) => i)]);
  const all = served(body, "video/mp4", null);
  expect(all.status).toBe(200);
  expect(all.headers.get("accept-ranges")).toBe("bytes");
  expect(all.headers.get("content-security-policy")).toContain("sandbox");
  const part = served(body, "video/mp4", "bytes=10-19");
  expect(part.status).toBe(206);
  expect(part.headers.get("content-range")).toBe("bytes 10-19/100");
  expect([...new Uint8Array(await part.arrayBuffer())]).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
  expect(served(body, "video/mp4", "bytes=200-").status).toBe(416);
});

// fork: (Videos spin instead of playing) Chrome's player for a video opened on its own loads the file itself, which a
// sandbox without an origin refused: a video or sound keeps its origin, still with no scripts; anything else as before
test("a video or sound opened on its own can load in its player; a page or picture stays fully sandboxed", () => {
  const body = new Blob([new Uint8Array(10)]);
  for (const type of ["video/mp4", "video/webm", "video/quicktime", "audio/mpeg"]) {
    const csp = served(body, type, null).headers.get("content-security-policy")!;
    expect(csp).toStartWith("sandbox allow-same-origin;");
    expect(csp).not.toContain("allow-scripts");
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("media-src 'self'");
    expect(served(body, type, "bytes=0-1").headers.get("content-security-policy")).toBe(csp);
  }
  for (const type of ["text/html", "image/svg+xml", "image/png", "application/pdf", ""]) {
    const csp = served(body, type, null).headers.get("content-security-policy")!;
    expect(csp).toStartWith("sandbox;");
    expect(csp).not.toContain("allow-same-origin");
  }
});

test("another machine's file is kept a while for its next part", () => {
  expect(keep("m\0/a")).toBe(null);
  keep("m\0/a", new Uint8Array([1, 2]));
  expect([...keep("m\0/a")!]).toEqual([1, 2]);
});

test("a small picture is its own thumbnail; a big one gets a small copy where ffmpeg is", async () => {
  const dir = mkdtempSync(join(tmpdir(), "media-"));
  const small = join(dir, "s.png");
  writeFileSync(small, Buffer.alloc(10));
  expect(await smaller(small, "thumb", join(dir, "t"))).toBe(null);
  expect(await smaller(join(dir, "none.png"), "thumb", join(dir, "t"))).toBe(null);
  expect(await smaller(small, "poster", join(dir, "t"))).toBe(null);
  if (!Bun.which("ffmpeg")) return;
  const big = join(dir, "big.png");
  const p = Bun.spawnSync(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=2400x1600", "-frames:v", "1", "-pix_fmt", "rgb48be", big]);
  expect(p.exitCode).toBe(0);
  expect(statSync(big).size).toBeGreaterThan(THUMB_FROM);
  const t = await smaller(big, "thumb", join(dir, "t"));
  expect(t).not.toBe(null);
  expect(statSync(t!).size).toBeLessThan(statSync(big).size / 4);
  // made once
  expect(await smaller(big, "thumb", join(dir, "t"))).toBe(t);
});

test("a video or sound opened on its own can play: its player loads the file itself (#1829)", () => {
  const policy = (type: string) => served(new Blob(["x"]), type, null).headers.get("content-security-policy")!;
  for (const t of ["video/mp4", "audio/mpeg"]) {
    expect(policy(t)).toContain("sandbox allow-same-origin;");
    expect(policy(t)).not.toContain("allow-scripts");
  }
  for (const t of ["image/svg+xml", "text/html", "application/pdf"]) expect(policy(t)).toStartWith("sandbox;");
});

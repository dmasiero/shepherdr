import { expect, spyOn, test } from "bun:test";
import { Updates } from "./agent-update.ts";
import { channelOf, doneWords, newer, runningVersion, updateTo, versionOf, managedBy, offerOf, parseInstalled, INSTALLED_SH } from "../core/agent-update.js";
import { AGENT_PATH } from "../core/clean-env.js";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Conversation } from "../core/chat-log.js";

const b64 = (s: string) => Buffer.from(s).toString("base64");

/** a hub whose machine has `claude` at `ver`; an update moves it to `to` (or fails). fork: `path` is where it is
 *  found (a Nix one never updates itself), `breaks` makes the update leave one that won't run */
function fakeHub(o: { ver: string; to?: string; fail?: boolean; state?: string; others?: number; path?: string; breaks?: boolean }) {
  let path = o.path ?? "/home/u/.local/bin/claude", broken = false;
  let ver = o.ver;
  const calls: string[][] = [];
  const t = { address: "m1/t1", state: "live", created_ms: 1000, status: { app: "claude", state: o.state ?? "idle" }, foreground: { name: "claude" } };
  const terminals = new Map<string, any>([["m1/t1", t]]);
  for (let i = 0; i < (o.others ?? 0); i++) terminals.set(`m1/o${i}`, { ...t, address: `m1/o${i}` });
  terminals.set("m2/x", { ...t, address: "m2/x" });
  const hub: any = {
    terminals,
    call: async (_m: string, p: any) => {
      calls.push(p.argv);
      const words = p.argv.slice(4).join(" ");
      if (words === "claude update") {
        if (o.fail) return { code: 1, stdout: b64("network down\n"), stderr: "" };
        ver = o.to ?? ver;
        if (o.breaks) { path = "/home/u/.local/bin/claude"; broken = true; }
        return { code: 0, stdout: b64("Updated\n"), stderr: "" };
      }
      // INSTALLED_SH's lines: path, resolved, --version's code, its first line, then the settings
      return { code: 0, stdout: b64(`${path}\n${path}\n${broken ? 126 : 0}\n${broken ? "" : `${ver} (Claude Code)`}\n{"autoUpdatesChannel":"latest"}`), stderr: "" };
    },
  };
  return { hub, calls };
}

test("versions: read, compared, the running one", () => {
  expect(versionOf("2.1.332 (Claude Code)")).toBe("2.1.332");
  expect(versionOf("codex-cli 0.163.0")).toBe("0.163.0");
  expect(versionOf("nope")).toBeNull();
  expect(newer("2.1.10", "2.1.9")).toBe(true);
  expect(newer("2.1.9", "2.1.10")).toBe(false);
  expect(newer("1.0.0", "1.0.0-beta")).toBe(true);
  expect(newer("1.0.0", "1.0.0")).toBe(false);
  expect(channelOf("claude", '{"autoUpdatesChannel":"stable"}')).toBe("stable");
  expect(channelOf("codex", '{"autoUpdatesChannel":"stable"}')).toBe("latest");
  // the log's version counts only once this process wrote it
  expect(runningVersion({ version: "1.0.0", versionAt: 500 }, 1000, "1.2.0")).toBe("1.2.0");
  expect(runningVersion({ version: "1.0.0", versionAt: 2000 }, 1000, "1.2.0")).toBe("1.0.0");
  expect(updateTo("1.0.0", "1.2.0")).toBe("1.2.0");
  expect(updateTo("1.2.0", "1.2.0")).toBeNull();
  expect(doneWords("Codex", "1.2.0", 0)).toBe("Codex is now 1.2.0.");
  expect(doneWords("Codex", "1.2.0", 2)).toBe("Codex is now 1.2.0. 2 other chats on this machine get it when they restart.");
});

test("the chat log says which version wrote it (Claude Code and Codex)", () => {
  const c = new Conversation("claude");
  c.claude({ type: "user", version: "2.1.300", timestamp: "2026-11-26T10:00:00Z", message: { content: "hi" } }, 0);
  expect((c.meta as any).version).toBe("2.1.300");
  const x = new Conversation("codex");
  x.codex({ type: "session_meta", timestamp: "2026-11-26T10:00:00Z", payload: { cli_version: "0.160.0" } }, 0);
  expect((x.meta as any).version).toBe("0.160.0");
});

test("a chat on an older version is offered the newest, read in the background", async () => {
  const { hub } = fakeHub({ ver: "2.1.1" });
  const f = spyOn(globalThis, "fetch").mockImplementation((async () => new Response(JSON.stringify({ latest: "2.1.5", stable: "2.1.3" }))) as any);
  try {
    const u = new Updates(hub, async () => "m1/t2");
    let told = 0;
    u.onChange = () => told++;
    const t = hub.terminals.get("m1/t1");
    expect(u.available("claude", t, {}, "m1")).toBeNull();
    await Bun.sleep(10);
    expect(u.available("claude", t, {}, "m1")).toBeNull();
    await Bun.sleep(10);
    expect(u.available("claude", t, {}, "m1")).toEqual({ to: "2.1.5" });
    expect(told).toBeGreaterThan(0);
    // an agent with no updater shows nothing
    expect(u.available("opencode", t, {}, "m1")).toBeNull();
  } finally { f.mockRestore(); }
});

test("update: the CLI's own update on its machine, then the same conversation reopens", async () => {
  const { hub, calls } = fakeHub({ ver: "2.1.1", to: "2.1.5", others: 2 });
  let revived = "";
  const u = new Updates(hub, async (addr) => { revived = addr; return "m1/t2"; });
  const r = await u.update("m1/t1", { kind: "claude", conv: { meta: {} } });
  expect(calls.some((a) => a.slice(4).join(" ") === "claude update" )).toBe(true);
  expect(revived).toBe("m1/t1");
  expect(r).toEqual({ terminal: "m1/t2", version: "2.1.5", words: "Claude Code is now 2.1.5. 2 other chats on this machine get it when they restart." });
});

test("a failed update leaves the chat running as it was", async () => {
  const { hub } = fakeHub({ ver: "2.1.1", fail: true });
  let revived = false;
  const u = new Updates(hub, async () => { revived = true; return "x"; });
  await expect(u.update("m1/t1", { kind: "claude" })).rejects.toThrow("Claude Code couldn't update: network down It keeps running as it was.");
  expect(revived).toBe(false);
});

test("an update that installs nothing newer restarts nothing", async () => {
  const { hub } = fakeHub({ ver: "2.1.1" });
  let revived = false;
  const u = new Updates(hub, async () => { revived = true; return "x"; });
  await expect(u.update("m1/t1", { kind: "claude" })).rejects.toThrow("found no newer version");
  expect(revived).toBe(false);
});

test("a chat already on disk's version but running an old one restarts without a new install", async () => {
  // Claude Code updated itself on disk; this process still runs the old one
  const { hub } = fakeHub({ ver: "2.1.5" });
  let revived = false;
  const u = new Updates(hub, async () => { revived = true; return "m1/t2"; });
  const r = await u.update("m1/t1", { kind: "claude", conv: { meta: { version: "2.1.1", versionAt: 5000 } } });
  expect(revived).toBe(true);
  expect(r.version).toBe("2.1.5");
});

test("a busy agent is asked to finish first", async () => {
  const { hub, calls } = fakeHub({ ver: "2.1.1", to: "2.1.5", state: "working" });
  const u = new Updates(hub, async () => "x");
  await expect(u.update("m1/t1", { kind: "claude" })).rejects.toThrow("busy");
  expect(calls.length).toBe(0);
});

// fork: Update button on Nix installs (FORK.md)
test("a Nix install is managed; Homebrew, npm and the native installer are not", () => {
  expect(managedBy("/etc/profiles/per-user/doug/bin/claude", "/nix/store/abc-claude-code-2.1.334/bin/claude")).toBe("Nix");
  expect(managedBy("/home/u/.nix-profile/bin/claude", "")).toBe("Nix");
  expect(managedBy("/run/current-system/sw/bin/codex", null)).toBe("Nix");
  expect(managedBy("/usr/local/bin/claude", "/nix/store/x/bin/claude")).toBe("Nix");
  expect(managedBy("/opt/homebrew/bin/claude", "/opt/homebrew/Caskroom/claude-code/2.1.334/claude")).toBeNull();
  expect(managedBy("/home/u/.local/bin/claude", "/home/u/.local/share/claude/versions/2.1.334")).toBeNull();
  expect(managedBy("/usr/lib/node_modules/.bin/codex", "/usr/lib/node_modules/@openai/codex/bin/codex.js")).toBeNull();
});

test("offers: a restart onto what Nix has, nothing when it has nothing newer, the update elsewhere", () => {
  const nix = { version: "2.1.334", managed: "Nix", broken: false };
  expect(offerOf("2.1.332", nix, "2.1.340")).toEqual({ to: "2.1.334", restart: true });
  expect(offerOf("2.1.334", nix, "2.1.340")).toBeNull();
  expect(offerOf("2.1.332", { ...nix, version: null }, "2.1.340")).toBeNull();
  expect(offerOf("2.1.332", { version: "2.1.332", managed: null, broken: false }, "2.1.340")).toEqual({ to: "2.1.340" });
  expect(offerOf("2.1.332", { version: null, managed: null, broken: true }, "2.1.340")).toBeNull();
});

test("a binary that won't run is never installed", () => {
  const i = parseInstalled("claude", "/home/u/.local/bin/claude\n/home/u/.local/share/claude/versions/2.1.334\n126\n\n");
  expect(i).toMatchObject({ version: null, broken: true, managed: null });
  expect(parseInstalled("claude", "\n\n127\n\n")).toMatchObject({ version: null, broken: false, path: null });
  expect(parseInstalled("claude", "/etc/profiles/per-user/d/bin/claude\n/nix/store/x/bin/claude\n0\n2.1.334 (Claude Code)\n{\"autoUpdatesChannel\":\"stable\"}"))
    .toMatchObject({ version: "2.1.334", managed: "Nix", channel: "stable", broken: false });
});

test("INSTALLED_SH finds the claude an agent starts with, and one that won't run counts as unknown", () => {
  // a real sh, a throwaway HOME: ~/.local/bin comes after the holder's PATH (AGENT_PATH), as for an agent
  const home = mkdtempSync(join(tmpdir(), "agent-update-"));
  try {
    const store = join(home, "nix/store/abc-claude-code-2.1.334/bin"), prof = join(home, "etc/profiles/per-user/d/bin"), local = join(home, ".local/bin");
    for (const d of [store, prof, local]) mkdirSync(d, { recursive: true });
    writeFileSync(join(store, "claude"), "#!/bin/sh\necho '2.1.334 (Claude Code)'\n"); chmodSync(join(store, "claude"), 0o755);
    symlinkSync(join(store, "claude"), join(prof, "claude"));
    // what `claude update` left on NixOS: there, but it won't start
    writeFileSync(join(local, "claude"), "#!/bin/sh\necho 'Could not start dynamically linked executable' >&2; exit 127\n"); chmodSync(join(local, "claude"), 0o755);
    const run = (path: string) => Bun.spawnSync(["sh", "-c", `${AGENT_PATH} ${INSTALLED_SH}`, "update", "claude"], { env: { HOME: home, PATH: path } }).stdout.toString();
    const sys = process.env.PATH ?? "/usr/bin:/bin";
    // the Nix profile is on the holder's PATH: found before ~/.local/bin, followed to the store
    const nix = parseInstalled("claude", run(`${prof}:${sys}`));
    expect(nix).toMatchObject({ version: "2.1.334", managed: "Nix", broken: false });
    // only ~/.local/bin's broken one: no version, broken, never "installed"
    const bad = parseInstalled("claude", run(sys.split(":").filter((p) => !p.includes("profiles") && !p.includes(".local")).join(":")));
    expect(bad).toMatchObject({ version: null, broken: true, path: join(local, "claude") });
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("a Nix install never runs the updater: a restart onto what it has", async () => {
  const { hub, calls } = fakeHub({ ver: "2.1.334", path: "/etc/profiles/per-user/d/bin/claude" });
  let revived = "";
  const u = new Updates(hub, async (addr) => { revived = addr; return "m1/t2"; });
  const r = await u.update("m1/t1", { kind: "claude", conv: { meta: { version: "2.1.332", versionAt: 5000 } } });
  expect(calls.some((a) => a.slice(4).join(" ") === "claude update")).toBe(false);
  expect(revived).toBe("m1/t1");
  expect(r.version).toBe("2.1.334");
});

test("a Nix install with nothing newer: no updater, no restart", async () => {
  const { hub, calls } = fakeHub({ ver: "2.1.334", path: "/etc/profiles/per-user/d/bin/claude" });
  let revived = false;
  const u = new Updates(hub, async () => { revived = true; return "x"; });
  await expect(u.update("m1/t1", { kind: "claude", conv: { meta: { version: "2.1.334", versionAt: 5000 } } })).rejects.toThrow("comes from Nix");
  expect(calls.some((a) => a.slice(4).join(" ") === "claude update")).toBe(false);
  expect(revived).toBe(false);
});

test("a Nix install shows a restart only, and reads nothing from npm", async () => {
  const { hub } = fakeHub({ ver: "2.1.334", path: "/etc/profiles/per-user/d/bin/claude" });
  const f = spyOn(globalThis, "fetch").mockImplementation((async () => new Response(JSON.stringify({ latest: "2.1.340" }))) as any);
  try {
    const u = new Updates(hub, async () => "x");
    const t = hub.terminals.get("m1/t1");
    u.available("claude", t, { version: "2.1.332", versionAt: 5000 }, "m1");
    await Bun.sleep(10);
    expect(u.available("claude", t, { version: "2.1.332", versionAt: 5000 }, "m1")).toEqual({ to: "2.1.334", restart: true });
    expect(u.available("claude", t, { version: "2.1.334", versionAt: 5000 }, "m1")).toBeNull();
    expect(f).not.toHaveBeenCalled();
  } finally { f.mockRestore(); }
});

test("an update that leaves a CLI that won't run says so and reopens nothing", async () => {
  const { hub } = fakeHub({ ver: "2.1.332", to: "2.1.334", breaks: true });
  let revived = false;
  const u = new Updates(hub, async () => { revived = true; return "x"; });
  await expect(u.update("m1/t1", { kind: "claude" })).rejects.toThrow("doesn't run on this machine");
  expect(revived).toBe(false);
});

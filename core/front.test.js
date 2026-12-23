import { expect, test } from "bun:test";
import { FRONT, lookFront } from "./front.js";

const run = async (script, args) => ({ stdout: await new Response(Bun.spawn(["sh", "-c", script, ...args], { stdout: "pipe", stderr: "ignore" }).stdout).text() });

test("what is in front of a terminal is told without its folder (a closed Codex)", async () => {
  if (!require("node:fs").existsSync("/proc/self/stat")) return;
  // a program on a terminal of its own, closed as Codex closes itself (PR_SET_DUMPABLE off)
  const code = `import ctypes, os, pty, sys, time
pid, fd = pty.fork()
if pid == 0:
    ctypes.CDLL(None).prctl(15, b"codex", 0, 0, 0)
    ctypes.CDLL(None).prctl(4, 0, 0, 0, 0)
    print("up", flush=True)
    time.sleep(30)
os.read(fd, 10)
print(pid, flush=True)
sys.stdin.read()
os.kill(pid, 9)`;
  const p = Bun.spawn(["python3", "-c", code], { stdin: "pipe", stdout: "pipe" });
  try {
    const pid = Number(new TextDecoder().decode((await p.stdout.getReader().read()).value).trim());
    expect(await lookFront(run, { state: "live", pid })).toEqual({ pid, name: "codex" });
  } finally { p.stdin.end(); await p.exited; }
});

test("nothing is made up: a finished terminal, no pid, a process gone or with no terminal", async () => {
  expect(await lookFront(run, { state: "finished", pid: process.pid })).toBe(null);
  expect(await lookFront(run, { state: "live" })).toBe(null);
  expect(await lookFront(run, { state: "live", pid: 999999999 })).toBe(null);
  expect(await lookFront(async () => null, { state: "live", pid: 5 })).toBe(null);
  expect(FRONT).toContain("tpgid");
});

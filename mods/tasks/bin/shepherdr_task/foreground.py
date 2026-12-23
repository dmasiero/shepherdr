"""fork: (Codex task wrongly shown gone) The program in front of a terminal, when herdr-core can't say.

Codex (seen with 0.179) closes its process to the others of its account (Linux's PR_SET_DUMPABLE off): its folder, its
program file and its open files can't be read. herdr-core's foreground must have a folder, so hc get then gives none at
all, for as long as Codex runs. No foreground is "not known", never "its agent exited": what the system still tells
everyone (the terminal's foreground process group, a process's name and command line) says who is in front."""

import os
import re
import subprocess


def _stat(pid):
    """A process's /proc stat fields from its state on: [state, ppid, pgrp, session, tty, tpgid, ...]."""
    with open(f"/proc/{pid}/stat", "rb") as f:
        s = f.read()
    return s[s.rindex(b")") + 2:].split()


def _ps(pid, what):
    try:
        r = subprocess.run(["ps", "-ww", "-o", what + "=", "-p", str(pid)], stdout=subprocess.PIPE,
                           stderr=subprocess.DEVNULL, universal_newlines=True, timeout=5)
    except (OSError, subprocess.SubprocessError):
        return ""
    return r.stdout.strip()


def in_front(pid):
    """{pid, name, argv} of the leader of the process group in front of the terminal process pid is on, or None."""
    try:
        if os.path.isdir("/proc/self"):
            front = int(_stat(pid)[5])
            if front <= 0:
                return None
            with open(f"/proc/{front}/comm", encoding="utf-8", errors="replace") as f:
                name = f.read().strip()
            with open(f"/proc/{front}/cmdline", encoding="utf-8", errors="replace") as f:
                argv = f.read().split("\0")[:-1]
        else:
            front = int(_ps(pid, "tpgid") or 0)
            if front <= 0:
                return None
            name, argv = _ps(front, "comm"), _ps(front, "args").split()
    except (OSError, ValueError, IndexError):
        return None
    return {"pid": front, "name": name, "argv": argv} if name else None


def filled(k):
    """hc get's record with its foreground, looked up here when hc gave none (this machine's live terminals only)."""
    if not isinstance(k, dict) or k.get("state") != "live" or not k.get("pid") or "/" in str(k.get("address") or "/") \
            or (k.get("foreground") or {}).get("name"):
        return k
    fg = in_front(k["pid"])
    return dict(k, foreground=dict(fg, cwd=k.get("cwd"))) if fg else k


def locked_rollouts(pid, home):
    """The rollouts of the threads a closed Codex process writes: it holds a lock on ~/.codex/thread-writer-locks/
    <thread id>.lock, and the system lists every lock with its process and file (/proc/locks). Exact, no guess by
    folder or time; [] when there is none (macOS, an older Codex)."""
    import glob
    base = os.path.join(home, ".codex")
    try:
        with open("/proc/locks") as f:
            rows = [line.split() for line in f]
        held = {r[5].rsplit(":", 1)[1] for r in rows if len(r) > 5 and r[1] == "FLOCK" and r[4] == str(pid)}
        names = [e.name for e in os.scandir(os.path.join(base, "thread-writer-locks")) if str(e.inode()) in held]
    except (OSError, IndexError):
        return []
    out = []
    for n in sorted(names):
        if re.fullmatch(r"[0-9a-f-]{36}\.lock", n):
            out += glob.glob(os.path.join(base, "sessions", "*", "*", "*", f"rollout-*{n[:-5]}.jsonl"))
    return out

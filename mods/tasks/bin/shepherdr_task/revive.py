"""What each running agent's terminal says of its session (the label shepherdr.resume).

While an Assistant or a task's agent runs, each tick records on its terminal how it runs: the agent's
flags, the exact session id and log (session_of(), as the chat finds them), its folder, and the
terminal's own process. The chat reads its log from there, and so does news (what the person types).

From 3.2 an agent that crashes or exits stays stopped until the person restarts it (step 38: `shepherdr-task
resume`). One exception (#1545): an Assistant that was running when the machine went down (a reboot, a power
cut) starts again on its own conversation once it is back up (back_after_boot). Until 3.1 the tick typed the
agent back into that shell by itself (SHEP-30)."""

import fcntl
import json
import os
import re
import secrets
import subprocess
import time

from .base import hc_json, HOME, now, run, SHELLS, STORE
from .agents import agent_running, front, status_word
from .sessions import session_of
from .settings import ASSISTANT_TEMPLATES

LABEL = "shepherdr.resume"
# Flags whose next word is their value (core/agents.js CLAUDE_VALUE, CODEX_VALUE), so it isn't taken
# for a first message.
CLAUDE_VALUE = {"--add-dir", "--mcp-config", "--append-system-prompt", "--system-prompt", "--allowedTools", "--allowed-tools",
                "--disallowedTools", "--disallowed-tools", "--agent", "--agents", "--plugin-dir", "--fallback-model",
                "--output-format", "--input-format", "--name", "--setting-sources", "--betas", "--debug-file",
                "--model", "--effort", "--settings", "--permission-mode"}
CODEX_VALUE = {"-c", "--config", "-m", "--model", "-p", "--profile", "-s", "--sandbox", "-a", "--ask-for-approval",
               "-C", "--cd", "--add-dir", "-i", "--image", "--enable", "--disable", "--local-provider", "--oss"}


def kind_of(word):
    b = os.path.basename(str(word))
    return b if b in ("claude", "codex") else None


def base_argv(argv):
    """(kind, argv) for starting the agent in `argv` again: from its claude or codex word on, without
    what resumed a conversation or its first message (core/agents.js freshArgv), or (None, None)."""
    argv = list(argv or [])
    at = next((i for i, a in enumerate(argv) if (i == 0 or not str(a).startswith("-")) and kind_of(a)), None)
    if at is None:
        return None, None
    kind, rest, out = kind_of(argv[at]), argv[at + 1:], [argv[at]]
    i = 0
    while i < len(rest):
        a = rest[i]
        if kind == "claude":
            if a in ("--resume", "-r", "--session-id"):
                i += 2 if i + 1 < len(rest) and not rest[i + 1].startswith("-") else 1
                continue
            if re.match(r"^--(resume|session-id)=", a) or a in ("--continue", "-c", "--fork-session"):
                i += 1
                continue
            if a in CLAUDE_VALUE and i + 1 < len(rest):
                out += [a, rest[i + 1]]
                i += 2
                continue
        else:
            if i == 0 and a in ("resume", "fork"):
                i += 2 if i + 1 < len(rest) and not rest[i + 1].startswith("-") else 1
                continue
            if a == "--last":
                i += 1
                continue
            if a in CODEX_VALUE and i + 1 < len(rest):
                out += [a, rest[i + 1]]
                i += 2
                continue
        # A word that isn't a flag or a flag's value: a session's id or a first message.
        if a.startswith("-"):
            out.append(a)
        i += 1
    return kind, out


# fork: (Fix restart in Momentum) fish gets the agent's whole command as one string (launch.py in_shell), so no word of its
# argv is the agent's, and such an agent had no record: its conversation wasn't kept, and it couldn't come back on it.
SAFE = re.compile(r"[\w@%+=:,./-]", re.ASCII)


def _agent_at(argv):
    return next((i for i, a in enumerate(argv) if (i == 0 or not str(a).startswith("-")) and kind_of(a)), None)


def _agent_command(text, fish, depth):
    """The words of the simple command in `text` that starts the agent, unquoted by that shell's own rules and never run
    (core/agents.js agentCommand, the same). None: no agent in it, or anything the shell would work out itself."""
    words, word, i, n = [], None, 0, len(text)

    def agent():
        return None if words[:1] == ["cd"] else _launched(words, depth + 1)
    while i < n:
        c = text[i]
        if c in " \t;\n&|":
            if word is not None:
                words.append(word)
            word = None
            if c not in " \t":
                got = agent()
                if got:
                    return got
                words = []
            i += 1
        elif c in "'\"":
            word = word or ""
            i += 1
            while i < n and text[i] != c:
                if text[i] == "\\" and (c == '"' or fish):
                    after = text[i + 1:i + 2]
                    if after == "\n":
                        return None
                    if after and (after in ("\\", c) or (c == '"' and (after == "$" or (after == "`" and not fish)))):
                        i += 1
                elif c == '"' and (text[i] == "$" or (text[i] == "`" and not fish)):
                    return None
                word += text[i]
                i += 1
            if i >= n:
                return None
            i += 1
        elif c == "\\" and re.match(r"[^\w\r\n]", text[i + 1:i + 2], re.ASCII):
            word = (word or "") + text[i + 1]
            i += 2
        elif SAFE.match(c):
            word = (word or "") + c
            i += 1
        else:
            return None
    if word is not None:
        words.append(word)
    return agent()


def _launched(argv, depth):
    if _agent_at(argv) is not None:
        return argv
    for i, a in enumerate(argv if depth <= 4 else []):
        shell = os.path.basename(str(a))
        if shell not in ("sh", "bash", "zsh", "fish", "dash", "ksh"):
            continue
        for j in range(i + 1, len(argv)):
            f = str(argv[j])
            if not f.startswith("-"):
                break
            if f.startswith("--command="):
                text = f[10:]
            elif f == "--command" or re.match(r"-[A-Za-z]*c[A-Za-z]*\Z", f):
                text = str(argv[j + 1]) if j + 1 < len(argv) else ""
            else:
                continue
            got = _agent_command(text, shell == "fish", depth)
            if got:
                return [*argv[:i + 1], *got]
            break
    return None


def launch_words(argv):
    """argv with the agent's own words in it, those inside a shell's one string too; argv itself when none are found."""
    argv = list(argv or [])
    return _launched(argv, 0) or argv


def resume_argv(kind, argv, session, message=None):
    """argv (base_argv's) resuming `session`, with a first message when given."""
    tail = [message] if message else []
    if kind == "claude":
        return [*argv, "--resume", session, *tail]
    return [argv[0], "resume", *argv[1:], session, *tail]


def read_record(k):
    try:
        rec = json.loads(((k.get("labels") or {}).get(LABEL)) or "null")
    except ValueError:
        return None
    return rec if isinstance(rec, dict) else None


def write_record(k, rec):
    return run(["hc", "label", k["address"], f"{LABEL}={json.dumps(rec, separators=(',', ':'))}"]).returncode == 0


def watched(k):
    """An Assistant or a task's agent (its worker or reviewer): what comes back."""
    labels = k.get("labels") or {}
    return labels.get("shepherdr.role") == "coordinator" or k.get("template") in ASSISTANT_TEMPLATES or bool(labels.get("shepherdr.task"))


def record_of(k):
    """How to start the running agent in `k` again on its own session, or None."""
    fg = k.get("foreground") or {}
    pid = fg.get("pid")
    if not pid:
        return None
    # Its launch argv says how it started (in the person's shell, as a task's agent, or not); one typed
    # into a shell (argv: the shell) has only its process's.
    launch = launch_words(k.get("argv"))  # fork: (Fix restart in Momentum) fish's one string too
    kind, argv = base_argv(launch)
    shell = any(os.path.basename(str(a)) in SHELLS for a in launch[:launch.index(argv[0])]) if kind else True
    if not kind:
        kind, argv = base_argv(launch_words(fg.get("argv")))
        if kind:
            argv[0] = kind
    if not kind:
        return None
    sid, log = session_of(pid)
    if not sid:
        return None
    return {"kind": kind, "session": sid, "log": log, "argv": argv, "cwd": fg.get("cwd") or k.get("cwd"),
            "pid": k.get("pid"), "working": status_word(k) in ("working", "blocked"), "shell": shell, "boot": boot_id()}


_boot = None


def boot_id():
    """This boot of the machine: a new one after every restart of it (Linux's boot_id, macOS's boot time).
    SHEPHERDR_TASK_BOOT_ID stands in for it in tests."""
    global _boot
    if os.environ.get("SHEPHERDR_TASK_BOOT_ID"):
        return os.environ["SHEPHERDR_TASK_BOOT_ID"]
    if _boot is None:
        try:
            with open("/proc/sys/kernel/random/boot_id") as f:
                _boot = f.read().strip()
        except OSError:
            try:
                out = subprocess.run(["sysctl", "-n", "kern.boottime"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                     universal_newlines=True, timeout=5).stdout
                m = re.search(r"sec = (\d+), usec = (\d+)", out)
                _boot = f"{m.group(1)}.{m.group(2)}" if m else ""
            except (OSError, subprocess.SubprocessError):
                _boot = ""
    return _boot


def is_assistant(k):
    labels = k.get("labels") or {}
    return not labels.get("shepherdr.task") and (labels.get("shepherdr.role") == "coordinator" or k.get("template") in ASSISTANT_TEMPLATES)


def record_pass(report):
    """Records each running Assistant's and task agent's session here on its terminal. An agent that ended in this
    boot (the person's /exit or Ctrl+C, a crash) has its record marked stopped: it stays stopped. An Assistant whose
    record is from an earlier boot and not stopped was running when the machine went down: it starts again
    (back_after_boot)."""
    d = hc_json("ls") or {}
    mine = [k for k in d.get("terminals") or [] if "/" not in k.get("address", "") and k.get("state") == "live"]
    cut = []
    for k in (x for x in (hc_json("get", k["address"]) for k in mine) if x and watched(x)):
        if not agent_running(k):
            rec = read_record(k)
            if not rec or rec.get("stopped"):
                continue
            here = boot_id()
            if here and rec.get("boot") and rec["boot"] != here and is_assistant(k) and front(k) == "shell":
                cut.append((k, rec))
            elif not (here and rec.get("boot") and rec["boot"] != here):
                write_record(k, {**rec, "stopped": True})
            continue
        new = record_of(k)
        if new and {x: v for x, v in (read_record(k) or {}).items() if x not in ("how", "sent")} != new:
            write_record(k, new)
            report.setdefault("recorded", []).append(k["address"])
    if cut:
        back_after_boot(cut, report)
    cut_alert_pass(report)


# ---- Assistants back after a restart of the machine (#1545) -----------------------------------------------------------
# herdr-core brings every terminal back after a reboot, with its labels, but as a plain shell: the agent in it is gone.
# Each Assistant that was running then (its shepherdr.resume record from the last boot, never marked stopped) starts again
# on its own conversation, as the Stopped card's Restart does. One that can't (no conversation known, the start
# failed) is marked stopped and listed in one alert from the scheduler's terminal, whose "Restart all" (the web's
# restart-all action) starts them again; the alert goes once none of them is left a plain shell.
CUT = os.path.join(STORE, ".cut-off.json")   # {"id", "at", "left": [address, ...]}
CUT_TITLE = "Not back after the restart"
SETTLE_S = 8   # a restarted agent that can't run (its conversation gone, its CLI missing) has ended by then


def back_after_boot(cut, report):
    left, back = [], []
    for k, rec in cut:
        new = None
        if rec.get("kind") in ("claude", "codex") and rec.get("session") and rec.get("argv"):
            try:
                new = restart_assistant(k, None)
            except Exception:  # never stops the tick
                new = None
        if new:
            back.append({"was": k["address"], "now": new})
        else:
            write_record(k, {**rec, "stopped": True})
            left.append(k["address"])
    if back:
        time.sleep(float(os.environ.get("SHEPHERDR_TASK_BOOT_SETTLE") or SETTLE_S))
        for b in back:
            if (hc_json("get", b["now"]) or {}).get("state") == "live":
                report.setdefault("back", []).append(b)
            else:
                left.append(b["now"])  # it started and ended at once: its chat shows it Stopped
    if left:
        d = read_cut() or {"id": secrets.token_hex(4), "left": []}
        d["at"] = now()
        d["left"] = list(dict.fromkeys([*d["left"], *left]))
        write_cut(d)
        report.setdefault("not_back", []).extend(left)


def read_cut():
    try:
        with open(CUT) as f:
            d = json.load(f)
        return d if isinstance(d, dict) and isinstance(d.get("left"), list) else None
    except (OSError, ValueError):
        return None


def write_cut(d):
    os.makedirs(STORE, exist_ok=True)
    tmp = f"{CUT}.{os.getpid()}.tmp"
    with open(tmp, "w") as f:
        json.dump(d, f)
    os.replace(tmp, CUT)


def cut_alert_pass(report):
    """Keeps the alert in step with the Assistants a restart left stopped: set (or set again, after the scheduler's
    terminal was replaced) while any is still a plain shell, taken off once none is."""
    d = read_cut()
    if not d:
        return
    from .scheduler import SCHEDULER
    from .settings import machine_name
    from .launch import core_spaces
    sched = hc_json("get", SCHEDULER)
    try:
        held = json.loads(((sched or {}).get("labels") or {}).get("shepherdr.alert") or "null")
    except ValueError:
        held = None
    ours = isinstance(held, dict) and held.get("id") == d.get("id")
    # still stopped: a plain shell, or one that ended at once; restarted (Restart, a message), it is gone
    still = [(a, k) for a, k in ((a, hc_json("get", a)) for a in d["left"]) if k and (k.get("state") != "live" or front(k) == "shell")]
    if not still:
        if ours:
            run(["hc", "label", SCHEDULER, "shepherdr.alert="])
        try:
            os.remove(CUT)
        except OSError:
            pass
        return
    if [a for a, _ in still] != d["left"]:
        d["left"] = [a for a, _ in still]
        write_cut(d)
    names = {str(x["id"]): x.get("name") or os.path.basename(str(x.get("folder") or "").rstrip("/")) for x in core_spaces()}
    who = [names.get(str(space_of(k) or "")) or os.path.basename(str(k.get("cwd") or "").rstrip("/")) or a for a, k in still]
    alert = {"id": d["id"], "at": d.get("at") or now(), "title": CUT_TITLE,
             "body": f"The machine's restart stopped {', '.join(who)}. Restart all, or write to each to start it again.",
             "about": True, "task": machine_name() or "This computer", "restart": [a for a, _ in still]}
    if ours and held == alert:
        return
    if (sched or {}).get("state") == "live" and run(["hc", "label", SCHEDULER, "shepherdr.alert=" + json.dumps(alert, ensure_ascii=False, separators=(",", ":"))]).returncode == 0:
        report["cut_alert"] = alert["body"]


def space_of(k):
    labels = (k or {}).get("labels") or {}
    return labels.get("shepherdr.space") or labels.get("shepherdr.coordinator.space")


# ---- an Assistant whose agent exited gets its message by starting again (SHEP-324) -----------------------------------
# herdr-core keeps an Assistant's terminal when its program is lost (a core restart, a crash): what's left is a plain
# shell, and a message typed there runs as a command. A message for it starts it again instead, as the web's Restart
# does (service/restart.sh): beside the old terminal, on its own conversation (its shepherdr.resume record), with the
# message as its first, then the old terminal ends. Nothing is ever typed into the shell.
RESTARTS = os.path.join(STORE, ".restarts.json")   # {address: when its restart was last tried}
RESTART_GAP_MS = 5 * 60000                          # a failed restart is tried again after this long, never in a loop
# What says where an Assistant lives (its space, tab or chat), carried to the new one as restart.sh does.
PLACE_LABELS = ("shepherdr.space", "shepherdr.tab", "shepherdr.coordinator.space", "shepherdr.coordinator.tab", "shepherdr.chat",
                "shepherdr.chat.slot", "shepherdr.chat.origin")


def restart_assistant(k, message):
    """Starts the Assistant in terminal k (its hc get), its agent gone (a plain shell in front), again with `message` as
    its first message (None: none, its conversation only resumed: back_after_boot); the old terminal ends. A new one from the assistant template, the message its task, when its
    conversation isn't known. This machine's terminals only. -> the new address, or None."""
    from .launch import clean_env, mcp_wrap
    addr = str((k or {}).get("address") or "")
    if not addr or "/" in addr:
        return None
    os.makedirs(STORE, exist_ok=True)
    with open(RESTARTS + ".lock", "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            with open(RESTARTS) as f:
                tried = json.load(f)
        except (OSError, ValueError):
            tried = {}
        tried = {a: at for a, at in tried.items() if now() - at < RESTART_GAP_MS}
        if addr in tried:
            return None
        k = hc_json("get", addr)  # again, under the lock: another restart may have taken it
        if front(k) != "shell":
            return None
        tried[addr] = now()
        with open(RESTARTS, "w") as f:
            json.dump(tried, f)
        labels = k.get("labels") or {}
        place = [x for name in PLACE_LABELS if labels.get(name) for x in ("--label", f"{name}={labels[name]}")]
        keep = ["--keep"] if labels.get("shepherdr.chat") or not labels.get("shepherdr.tab") else []
        rec = read_record(k) or {}
        cwd = rec.get("cwd") or k.get("cwd") or HOME
        base = ["hc", "run", "--bg", "--json", "--no-parent", "--cwd", cwd, *keep, *place, "--label", "shepherdr.role=coordinator"]
        if rec.get("kind") in ("claude", "codex") and rec.get("session") and rec.get("argv"):
            argv = mcp_wrap(resume_argv(rec["kind"], list(rec["argv"]), rec["session"], message), cwd)
            # fork: its own question-card hook stays in its --settings (base_argv keeps it), so its label does too: a
            # global copy of the hook on this machine steps aside for it (question cards for Assistants on other machines)
            asks = ["--label", "shepherdr.asks=chained"] if labels.get("shepherdr.asks") == "chained" else []
            if labels.get("shepherdr.coordinator.space") == "momentum":  # fork: (Fix restart in Momentum) its guard and its own rules
                from .momentum_chat import again_argv
                argv, asks = again_argv(argv, cwd), ["--label", "shepherdr.asks=chained"]
            r = run([*base, *asks, "--label", f"shepherdr.agent={rec['kind']}", "--", *clean_env(argv)])
        elif message:
            # fork: (Momentum space) its own instructions there
            r = run([*base, "momentum" if labels.get("shepherdr.coordinator.space") == "momentum" else "assistant", message])
        else:
            return None
        try:
            new = (json.loads(r.stdout or "{}") or {}).get("address") if r.returncode == 0 else None
        except ValueError:
            new = None
        if not new:
            return None
        run(["hc", "kill", addr])
        run(["hc", "rm", addr])
        return new

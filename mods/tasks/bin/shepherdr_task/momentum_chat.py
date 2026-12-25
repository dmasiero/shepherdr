"""fork: (Momentum space) The Momentum space's chat as the lead of Momentum's runs (momentum.py): no task is made for a
run. The space (service/model.ts, id "momentum") has a folder of its own, momentum_dir()/space, and one lasting chat.

Every run starts a fresh conversation there, with the instructions (templates/momentum.md) and the run's brief as its
first message; the one before it ends, and its log stays above it in the same chat (chat.json, service/momentum/state.ts).
So no run carries the last ones' words, whatever it needs of them is in the memory, the journal and the space's
notes.md, and what the person wrote there since goes along word for word.

In a run's file the lead is {"task": "chat:momentum", "chat": true, "status", "terminal", ...}. A run an older
Shepherdr started has a task there instead, and momentum.py goes on speaking to that one as a task until it is over.

Only documented things are used on it: hc run, hc send (news.person_send, news_send) and, on the person's own tap, hc
interrupt. One that ended starts again when somebody writes to it, as every space's Assistant does (revive.py)."""
import contextlib
import fcntl
import json
import os
import re

from .base import Fail, hc_json, now, run as sh

SPACE = "momentum"
TASK = "chat:momentum"
NAME = "Momentum"
LOGS_KEPT = 20
STARTING_MS = 3 * 60 * 1000     # a start that took its claim and never said more is tried again after this
BUSY_MS = 30 * 60 * 1000        # how long a new run waits for the chat to finish what it is on
GONE_MS = 10 * 60 * 1000        # a lead that ended while pieces work: their news starts it again; given this long
REPORTED_MS = 5 * 60 * 1000     # after its report, how long its own last words may take
WORDS_KEPT = 6000               # of what the person wrote there since the last run
NO_LEAD = "Momentum's chat has no agent at work."


def _dir(*p):
    from .momentum import momentum_dir
    return os.path.join(momentum_dir(), *p)


def folder():
    """The space's own folder, made when it isn't there (service/momentum/state.ts spaceFolder())."""
    f = _dir("space")
    os.makedirs(f, mode=0o700, exist_ok=True)
    return f


def new_lead():
    return {"task": TASK, "chat": True, "folder": folder(), "title": NAME, "status": "starting", "askedAt": now()}


def is_chat(x):
    return bool(x and x.get("chat"))


# ---- whose terminal it is --------------------------------------------------------------------------

def is_lead(labels):
    """Whether an agent with these labels is the Momentum space's own."""
    labels = labels or {}
    return labels.get("shepherdr.role") == "coordinator" and SPACE in (labels.get("shepherdr.coordinator.space"), labels.get("shepherdr.space"))


def caller_is_lead():
    from .launch import caller_labels
    return is_lead(caller_labels())


def terminal(x=None):
    """The space's agent's terminal now (its hc get), or None."""
    from .launch import coordinator_in
    k = hc_json("get", x["terminal"]) if x and x.get("terminal") else None
    if k and k.get("state") == "live" and is_lead(k.get("labels")):
        return k
    at = coordinator_in(SPACE)
    return hc_json("get", at) if at else None


# ---- its conversations, one after the other ----------------------------------------------------------

def logs():
    from .momentum import _read
    return [x for x in ((_read(_dir("chat.json")) or {}).get("logs") or []) if isinstance(x, dict) and x.get("path")]


def log_of(k):
    """(kind, log path) of the conversation in terminal k, or None."""
    from .revive import read_record, record_of
    from .agents import agent_running
    rec = (record_of(k) if agent_running(k) else None) or read_record(k) or {}
    return (rec["kind"], rec["log"]) if rec.get("log") and rec.get("kind") in ("claude", "codex") else None


def keep_log(k):
    """Its conversation kept in the chat's list, newest last, so the chat shows it above the next one."""
    from .momentum import _write
    got = log_of(k) if k else None
    if not got:
        return None
    with _listing():
        had = logs()
        old = next((x for x in had if x["path"] == got[1]), None)
        if old and old.get("terminal") == k.get("address"):
            return got[1]
        new = {**(old or {}), "kind": got[0], "path": got[1], "at": (old or {}).get("at") or now(), "terminal": k.get("address")}
        _write(_dir("chat.json"), {"logs": ([x for x in had if x is not old] + [new])[-LOGS_KEPT:]})
    return got[1]


# ---- fork: (Four Shepherdr suspicions) what the person wrote there goes along whatever became of its terminal: read from
# every conversation no run was told of yet ("told" in the list), not only from the one whose agent still lives

KEEP_MS = 60 * 1000             # how often the chat's conversation is looked up while no run is on
_kept = {"at": 0}


@contextlib.contextmanager
def _listing():
    """The list of conversations changed by one at a time: the scheduler's look and a tap's start can meet."""
    os.makedirs(_dir(), mode=0o700, exist_ok=True)
    with open(_dir(".chat.lock"), "a") as f:
        fcntl.flock(f, fcntl.LOCK_EX)
        yield


def keep_between():
    """Between runs: the conversation its chat has now is kept in the list, so it is known also once its terminal is gone
    (the person's message started an agent there, then the machine restarted)."""
    if not os.path.isdir(_dir("space")) or abs(now() - _kept["at"]) < KEEP_MS:
        return
    _kept["at"] = now()
    try:
        keep_log(terminal())
    except Exception as e:  # never stops the scheduler's round
        print(f"momentum: its chat: {e}", flush=True)


def untold(since):
    """The kept conversations no run was told the person's words of. In a list an older Shepherdr kept (nothing says
    "told"): the ones since the last run began (since, ms)."""
    had = logs()
    if any("told" in x for x in had):
        return [x for x in had if not x.get("told")]
    return [x for x in had if (x.get("at") or 0) >= since]


def words_in(xs):
    text = "\n".join(w for w in (words_since(x["path"]) for x in xs) if w)
    return text if len(text) <= WORDS_KEPT else "…" + text[-WORDS_KEPT:]


def mark_told(xs):
    """Once a run has them: these, and every one before them."""
    from .momentum import _write
    paths = {x["path"] for x in xs}
    with _listing():
        had = logs()
        last = max((i for i, x in enumerate(had) if x["path"] in paths), default=-1)
        if last >= 0:
            _write(_dir("chat.json"), {"logs": [{**x, "told": True} if i <= last else x for i, x in enumerate(had)]})


def own_words(w):
    """A first message without the instructions it starts with: today's, or the ones an earlier Shepherdr shipped (the
    chat began before an update)."""
    from .shipped import BODIES, digest
    w = re.sub(r"\A[\s\S]*?^(?=<shepherdr-momentum event=\"run-started\")", "", w, flags=re.M)  # a run's start: no words of the person's
    body = instructions()
    if body and w.startswith(body):
        return w[len(body):].strip()
    if w.startswith("You are Momentum"):
        for m in re.finditer(r"\n\s*\n|\Z", w):
            if digest(w[:m.start()].strip()) in BODIES["momentum"]:
                return w[m.end():].strip()
    return w


def person_lines(log):
    """fork: (Four Shepherdr suspicions) everything written to its agent in this conversation, the whole log, a line at a
    time (agents.log_tail reads its newest 256 KB, which a long answer fills); a message Claude Code took in while it
    answered too, logged as a queued_command."""
    from .agents import from_person
    try:
        f = open(log, "rb") if log else None
    except OSError:
        f = None
    if not f:
        return
    with f:
        for raw in f:
            if not any(x in raw for x in (b'"user"', b'"user_message"', b'"queued_command"')):
                continue
            try:
                d = json.loads(raw.decode("utf-8", "replace"))
            except ValueError:
                continue  # still being written
            if not isinstance(d, dict):
                continue
            a = d.get("attachment")
            if d.get("type") == "attachment" and isinstance(a, dict) and a.get("type") == "queued_command":
                if d.get("isSidechain") or a.get("commandMode") != "prompt" or (a.get("origin") or {}).get("kind", "human") != "human":
                    continue
                d = {"type": "user", "message": {"content": a.get("prompt")}}
            w = from_person(d)
            if w:
                yield w


def words_since(log):
    """What the person wrote in this conversation, oldest first: Shepherdr's own messages (the run's start, news) and
    the instructions left out."""
    out = []
    for w in person_lines(log):
        w = own_words(w.strip())  # he wrote first: his words follow the instructions
        w = re.sub(r"<(shepherdr-[\w-]+)\b[^>]*>[\s\S]*?</\1\s*>|<system-reminder>[\s\S]*?</system-reminder>|<hc\b[^>]*/>", "", w).strip()
        if not w or w.startswith("<") or w == CARRY_ON or (out and out[-1] == w):
            continue
        out.append(w)
    text = "\n".join("- " + w.replace("\n", "\n  ") for w in out)
    return text if len(text) <= WORDS_KEPT else "…" + text[-WORDS_KEPT:]


CARRY_ON = "Carry on."


# ---- how it stands ---------------------------------------------------------------------------------

def look(x, at):
    """How the lead stands, in the words of a task's view (momentum.status_in reads both)."""
    from .agents import GONE, error_words, front, startup_asked, status_word
    from .provider import provider_cut, provider_error
    k = terminal(x)
    f = front(k)
    if f in ("gone", "shell"):
        if x.get("reportedAt"):
            return {"state": "ready", "status": "ready"}
        return {"state": "running", "status": "needs", "stopped_by": "error", "stopped_why": GONE}
    log = keep_log(k)
    word, seen = status_word(k), {"terminal": k.get("address")}
    if x.get("reportedAt") and (word != "working" or at - x["reportedAt"] > REPORTED_MS):
        return {"state": "ready", "status": "ready", **seen}
    if word == "working":
        return {"state": "running", "status": "working", **seen}
    asked = startup_asked([k])
    if asked:
        return {"state": "running", "status": "needs", "asks": asked[1], **seen}
    if not word and not k.get("turn"):
        return {"state": "running", "status": "working", **seen}  # it just opened
    cut = provider_cut(log) if log else None
    if cut:
        e = provider_error(cut["text"], cut["code"], cut["status"])
        words = " ".join(str(cut.get("text") or "").split())
        why = e["reason"] + (f": {words[:160]}" if words and words.lower() != e["reason"].lower() else "")
        if not (word == "blocked" and e["passing"]):
            return {"state": "running", "status": "needs", "stopped_by": "limit" if e["reason"].startswith("Out of allowance") else "error",
                    "stopped_why": why, **seen}
    elif word == "error":
        return {"state": "running", "status": "needs", "stopped_by": "error", "stopped_why": error_words([k]), **seen}
    return {"state": "running", "status": "needs", **seen}


def speak(x, verb, *more):
    """What momentum.py does to a task by shepherdr-task's command, done to the chat: show, stop (the person's own tap
    only), reply."""
    from .agents import front
    if verb == "show":
        return look(x, now())
    if verb == "stop":
        k = terminal(x)
        if front(k) != "agent":
            raise Fail(NO_LEAD)
        r = sh(["hc", "interrupt", k["address"], "--json"])
        if r.returncode != 0:
            raise Fail((r.stderr or r.stdout).strip() or "hc interrupt failed")
        return {"terminal": k["address"]}
    if verb == "reply":
        return {"terminal": say(x, more[0])}
    raise Fail(f"Momentum's chat knows no {verb}.")


def say(x, text):
    """The words to its agent, which starts again on its own conversation when it ended. -> its terminal"""
    from .news import NO_AGENT, person_send
    from .revive import restart_assistant
    k = terminal(x)
    if k:
        got = person_send(k["address"], text)
        if got and got != NO_AGENT:
            return k["address"]
        new = restart_assistant(k, text) if got == NO_AGENT else None
        if new:
            return new
        raise Fail("Momentum's chat didn't take it. Try again in a few minutes.")
    from .momentum import run_of, state
    run = run_of(state()["run"])
    if not run:
        raise Fail(NO_LEAD)
    xs = untold(run["started"])  # fork: (Four Shepherdr suspicions) with what they wrote to the one that is gone
    new = launch(run, words_in(xs), again=True)  # its terminal is gone for good: a fresh one, on the same run
    if (run_of(state()["run"]) or {}).get("id") == run["id"]:  # fork: (Shepherdr fixes, one merge) else stopped meanwhile: the next run hears them
        mark_told(xs)
    return new


# ---- a run begins -------------------------------------------------------------------------------------

def instructions():
    """templates/momentum.md as installed (the person may have edited it), else this source's, without its head."""
    from .settings import TEMPLATES
    from .templates import FRONT
    here = os.path.dirname(os.path.abspath(__file__))
    for p in (os.path.join(TEMPLATES, "momentum.md"), os.path.join(here, "..", "..", "..", "..", "templates", "momentum.md")):
        try:
            with open(p) as f:
                text = f.read()
        except OSError:
            continue
        m = FRONT.match(text)
        return (text[m.end():] if m else text).strip()
    return "You lead Momentum in its own space of the Shepherdr app. Each run's brief comes as a message here."


def attr(v):
    return str(v or "").replace("&", "&amp;").replace('"', "&quot;").replace("<", "&lt;").replace(">", "&gt;")


def run_message(run, words="", again=False):
    """The message a run starts with. The chat shows its tag as one quiet line (core/chat-log.js runOf)."""
    from .momentum_brief import lead_brief
    text = lead_brief(run["id"], run["budget"]).rstrip()
    if run.get("keepGoing"):  # fork: (Momentum carries work on) else word for word as it was
        from .momentum_brief import going_brief
        text = going_brief(run, text).rstrip()
    if run.get("setOff"):
        text += "\n\n" + run["setOff"]
    if words:
        text += f"\n\nWhat the person wrote in this space since {'this run' if again else 'the last run'} began, word for word (it counts, where it still applies):\n" + words
    if again:
        text += "\n\nThis run was under way already and its agent is gone: read the run's file and the journal first, and carry on from there."
    text = re.sub(r"</?shepherdr-momentum\b", lambda m: m.group(0).replace("<", "&lt;"), text)
    more = ' again="yes"' if again else ""   # not in the braces below: a Mac's own Python is 3.9, which can't read a backslash there
    return f'<shepherdr-momentum event="run-started" run="{attr(run["id"])}" why="{attr(run["why"])}"{more}>\n{text}\n</shepherdr-momentum>'


def pick():
    """What it runs on: the Momentum space's own Assistant choice in Settings, else Everywhere's. Its permissions, when
    that choice names none, are the ones tasks start with: a run works while nobody is there to answer."""
    from .assistant_settings import layers, resolve
    from .settings import read_settings
    cfg = resolve(layers(read_settings(), SPACE))
    p, w = dict(cfg.get("coordinator") or {}), cfg.get("worker") or {}
    p.setdefault("agent", "claude") if not p.get("argv") else None
    if not p.get("argv") and not p.get("perm") and w.get("perm") and (w.get("agent") or "claude") == p["agent"]:
        p["perm"] = w["perm"]
    return p


def again_argv(argv, at):
    """fork: (Fix restart in Momentum) argv (its agent started again on its own conversation: service/restart.sh, revive.py)
    with what launch() gives it: its own commands allowed, its asks on the chat's card, the guard first on PATH."""
    from . import launch as L
    argv, verb = list(argv), []
    if argv[1:2] == ["resume"]:  # codex: its flags go after the verb
        verb = [argv.pop(1)]
        hooks = [i for i in range(len(argv) - 1) if argv[i] == "-c" and argv[i + 1].startswith("hooks.PermissionRequest=")]
        argv = [a for i, a in enumerate(argv) if i not in hooks and i - 1 not in hooks]  # the last start's: said again
    own = L.own_argv(argv, at)
    return L.copy_env() + L.guard_argv(own[:1] + verb + own[1:])


def cmd_lead_argv(args):
    """fork: (Fix restart in Momentum) again_argv for restart.sh: words in and out as a JSON array."""
    print(json.dumps(again_argv(json.loads(args.words), args.at)))


def launch(run, words="", again=False):
    """A fresh agent in the space, the instructions and the run as its first message: its terminal."""
    from . import launch as L
    from .settings import agent_key, argv_for, check_automatic_agent
    at = folder()
    argv = argv_for(pick())
    check_automatic_agent(argv)
    kind = agent_key(argv)
    cmd = L.mcp_wrap(L.own_argv(list(argv), at), at) + [f"{instructions()}\n\n{run_message(run, words, again)}"]
    labels = ["shepherdr.role=coordinator", f"shepherdr.coordinator.space={SPACE}", f"shepherdr.space={SPACE}", f"shepherdr.agent={kind}", L.ASKS_LABEL]
    r = sh(["hc", "run", "--bg", "--json", "--no-parent", "--keep", "--cwd", at, *[w for x in labels for w in ("--label", x)], "--",
            *L.clean_env(["env", *L.copy_env()[1:], *L.in_shell(L.guard_argv(cmd))])])
    try:
        out = json.loads(r.stdout)
    except ValueError:
        out = {}
    if r.returncode != 0 or not out.get("address"):
        raise Fail((r.stderr or r.stdout).strip() or "hc run failed")
    return out["address"]


def busy(k):
    """Whether its agent is in the middle of something a new run must not cut off: its turn, or the person writing."""
    from .agents import front, status_word
    from .news import typing
    return front(k) == "agent" and (status_word(k) == "working" or bool(typing(k["address"], k)))


def start(rid):
    """The run's lead, when its run waits for one: a fresh conversation in the space, the one before it ended. One at a
    time, whoever asks (Run now, the scheduler's round). -> its terminal, or None: not now, or no longer wanted. A start
    that fails ends the run and raises why."""
    from . import momentum as M
    with M.changing() as (st, run):
        lead = (run or {}).get("lead")
        if not run or run["id"] != rid or not is_chat(lead) or lead["status"] != "starting" or st["status"] != "running":
            return None
        if now() - lead.get("claim", 0) < STARTING_MS:
            return None
        lead["claim"] = now()
        run = json.loads(json.dumps(run))
    new, error, xs = None, None, []
    try:
        old = terminal()
        if old and busy(old):
            if now() - run["lead"]["askedAt"] < BUSY_MS:
                with M.changing() as (_, cur):
                    if cur and cur["id"] == rid:
                        cur["lead"].pop("claim", None)
                return None
            raise Fail("Its chat was still busy with something else.")
        keep_log(old)
        xs = untold((M.run_of(st.get("lastRun")) or {}).get("started") or 0)  # fork: (Four Shepherdr suspicions) also of one that is gone
        new = launch(run, words_in(xs))
        if old:
            sh(["hc", "kill", old["address"]])
            sh(["hc", "rm", old["address"]])
    except Exception as e:  # never a run that says it is running with nobody in it
        error = e if isinstance(e, Fail) else Fail(str(e)[:200])
    with M.changing() as (st, cur):
        mine = cur if cur and cur["id"] == rid else None
        if mine:
            mine["lead"].pop("claim", None)
            if error:
                mine["lead"]["status"], mine["error"] = "stopped", str(error)
                M.end_run(st, mine)
            else:
                mine["lead"].update(status="working", terminal=new, lookedAt=now())
        wanted = bool(mine) and st["status"] in ("running", "limit")
    if error:
        raise error
    if mine:  # fork: (Shepherdr fixes, one merge) stopped while it was starting, no run had their words: the next one hears them
        mark_told(xs)
    if not wanted:
        M.halt([{**run["lead"], "terminal": new}])  # paused or switched off while it was starting: it stops too
    return new


# ---- its pieces' news -----------------------------------------------------------------------------------

def news_of():
    """(folder, ref) of the pieces on this machine whose news goes to the lead: the current run's, when a chat leads it."""
    from . import momentum as M
    run = M.run_of(M.state()["run"])
    if not run or run.get("ended") or not is_chat(run.get("lead")):
        return set()
    return {(os.path.realpath(p["folder"]), M.where(p)[1]) for p in run["pieces"] if not p.get("machine") and p.get("folder")}


def news_waits():
    """Whether news for the lead waits now: the run is paused or its lead is still starting (nothing may wake it)."""
    from . import momentum as M
    st = M.state()
    run = M.run_of(st["run"])
    return bool(run) and (st["status"] == "paused" or (is_chat(run.get("lead")) and run["lead"]["status"] == "starting"))


SAID = {"ready": ("ready", "is ready"), "done": ("done", "is done"), "needs": ("needs-you", "needs the person"),
        "stopped": ("failed", "stopped"), "limit": ("failed", "stopped at its plan's limit")}


def far_news(p):
    """A piece on another machine changed: its line for the lead, as a piece here gets one from news.py. Else None."""
    if not p.get("machine") or p["status"] not in SAID:
        return None
    event, words = SAID[p["status"]]
    ref = p["task"].rpartition("/")[2]
    return (f'<shepherdr-news task="{attr(ref)}" event="{event}">"{attr(p["title"])}" {words}'
            f'{" · " + attr(p["note"]) if p.get("note") and event in ("ready", "done") else ""} (on {attr(p["machine"])})</shepherdr-news>')

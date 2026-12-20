"""fork: (Momentum carries work on) A piece of work that goes on from one step to the next, behind the setting "Keep going"
(state.json "keepGoing", off until the person turns it on).

The cycle: an item has a goal. A step is one piece of a run (momentum.py piece --item), proved in its own task. The lead
puts up one ask about it; the person answers; the answer is carried out (keep: their Accept; change: their words to the
task; drop: closed unmerged, its branch kept), becomes a lesson, and sets off the next step. What keeps it in hand:
- Only the person's answer (or their absence, or Run now, as ever) starts work. No answer: nothing more on that item,
  and after a day it rests. An answer's run is a Light one, and a day's answers start at most ALLOWANCE.
- One ask and one open step per item, at most OPEN of them over all items; then the lead may only gather what waits.
- The switch off, paused, at a plan's limit: answers are still carried out, the next step waits.
- A dropped item ends, and is never taken up again under the same title.

Files, under momentum_dir(): carry.json is the truth, written whole under one lock; ongoing.json (what the app reads) and
lessons.md (what the lead reads) are drawn from it, again at the next change when a crash came between. An answer is
written down before it is carried out ("doing"), so one cut off half way is finished by the scheduler's round: what the
task itself says tells whether it was done. Never hold the lock while a task is asked; momentum's own lock comes first."""
import contextlib
import fcntl
import json
import os
import re
import secrets
import time

from . import momentum as M
from .base import Fail, now

OPEN = 4                        # steps at work or waiting for an answer, over all items: one Normal run's worth
ALLOWANCE = {"pieces": 4, "hours": 3}  # what a day's answers may start: below one Normal run (4 and 6), the size already judged
REST_MS = 24 * 3600 * 1000      # unanswered this long, its item rests
LOOK_MS = 60 * 1000             # how often a step's task is looked at outside a run
ANSWERED_ONLY_MS = 5 * 60 * 1000  # a change sent, its task Ready all the while: it answered without new work
TRIES = 2                       # runs that may break on one answer before it waits for the next ordinary run
DOING_MS = 5 * 60 * 1000        # an answer still being carried out after this was cut off (its task is asked three times at most)
QUIET_MS = 10 * 60 * 1000       # an answer's run whose lead only waits
LESSONS = 40
TASK_OPTIONS = [{"id": "keep", "label": "Keep it"}, {"id": "change", "label": "Change it"}, {"id": "drop", "label": "Drop it"}]
ITEM = ("id", "title", "goal", "space", "spaceName", "folder", "machine", "state", "next", "updated", "steps", "ask")
OFF = "Keep going is off: Momentum carries nothing on. The person turns it on."


# ---- the file -----------------------------------------------------------------------------------------

def _at(name):
    return os.path.join(M.momentum_dir(), name)


def load():
    d = M._read(_at("carry.json"))
    if d is None:
        if os.path.exists(_at("carry.json")):
            raise Fail("Momentum's list of ongoing work can't be read (carry.json): nothing is changed.")
        d = {"version": 1, "items": [], "answered": {}, "lessons": []}
    return d


def seen():
    """The list for the run's own bookkeeping: one that can't be read never stops a run, it only carries nothing on."""
    try:
        return load()
    except Fail:
        return {"version": 1, "items": [], "answered": {}, "lessons": []}


def shape(d):
    """What the app reads: the agreed shape, nothing of the engine's own."""
    return {"version": 1, "items": [{k: it.get(k) for k in ITEM} for it in d["items"]]}


def lessons_text(d):
    head = "# What the person answered, newest first\n\nRead before proposing anything: never the same thing twice.\n\n"
    return head + "".join(
        f"- {time.strftime('%Y-%m-%d', time.localtime(x['at'] / 1000))} · {x['label'].upper()} · {x['space'] or 'no space'} · {x['title']}: {x['about']}"
        + (f" · “{x['words']}”" if x.get("words") else "") + "\n" for x in reversed(d["lessons"]))


def _draw(d):
    if M._read(_at("ongoing.json")) != shape(d):
        M._write(_at("ongoing.json"), shape(d))
    text, path = lessons_text(d), _at("lessons.md")
    try:
        with open(path) as f:
            same = f.read() == text
    except OSError:
        same = not d["lessons"]
    if not same:
        tmp = f"{path}.{os.getpid()}.tmp"
        with open(tmp, "w") as f:
            f.write(text)
        os.replace(tmp, path)


@contextlib.contextmanager
def changing():
    os.makedirs(M.momentum_dir(), mode=0o700, exist_ok=True)
    with open(_at(".ongoing.lock"), "a") as f:
        fcntl.flock(f, fcntl.LOCK_EX)
        d = load()
        was = json.dumps(d, sort_keys=True)
        yield d
        if json.dumps(d, sort_keys=True) != was:
            M._write(_at("carry.json"), d)
            _draw(d)


def find(d, iid):
    return next((it for it in d["items"] if it["id"] == iid), None)


def need(d, iid):
    it = find(d, iid)
    if not it:
        raise Fail(f"No ongoing item {iid}. Make one: momentum item \"<title>\" --goal \"<goal>\" --space <space id> --folder <folder>.")
    return it


def own(it):
    """The engine's own notes on an item, never shown."""
    return it.setdefault("own", {})


def put(it, state=None, next_=None):
    if (state or it["state"]) != it["state"] or (next_ is not None and next_ != it["next"]):
        it["state"], it["next"], it["updated"] = state or it["state"], it["next"] if next_ is None else next_, now()


def last_step(it):
    return it["steps"][-1] if it["steps"] else None


def open_step(it):
    """Its step nobody has answered yet, or whose change is being made."""
    s = last_step(it)
    return s if s and (s["outcome"] is None or own(it).get("watch")) and not own(it).get("gone") else None


def task_of(it, task):
    return {"task": task, **(own(it).get("where", {}).get(task) or {"machine": it.get("machine"), "folder": it.get("folder")})}


def line(text, most):
    text = " ".join(str(text or "").split())
    return text if len(text) <= most else text[:most - 1].rstrip() + "…"


def going(st=None, run=None):
    return bool((st or M.state()).get("keepGoing") or (run or {}).get("keepGoing"))


# ---- the lead's commands --------------------------------------------------------------------------------

def leads():
    M.leads_only()
    st = M.state()
    if not going(st, M.run_of(st["run"])):
        raise Fail(OFF)


def item(title, goal, space, space_name, folder, machine=None):
    """A new item, or the open one of that title."""
    title, goal = line(title, 60), line(goal, 300)
    if not (title and goal and space):
        raise Fail("momentum item \"<title>\" --goal \"<what is true once it is done>\" --space <space id> --space-name <name> --folder <folder>")
    with changing() as d:
        for it in d["items"]:
            if it["title"].casefold() != title.casefold() or it["space"] != space:
                continue
            if it["state"] != "done":
                return it
            if own(it).get("dropped"):
                said = next((x["words"] for x in reversed(d["lessons"]) if x["item"] == it["id"] and x.get("words")), None)
                raise Fail(f"The person dropped “{it['title']}”" + (f" (“{said}”)" if said else "") + ": don't propose it again.")
        it = {"id": "i-" + secrets.token_hex(4), "title": title, "goal": goal, "space": space, "spaceName": space_name or space, "folder": folder,
              "machine": machine, "state": "resting", "next": "Not started yet", "updated": now(), "steps": [], "ask": None, "own": {}}
        d["items"].append(it)
        return it


def proof_of(v):
    p = v.get("proof")
    return (p.get("id") if isinstance(p, dict) else p) or None


def step(iid, task, folder=None, machine=None, title=None):
    """Takes a task that waits already (from before, or not started by piece) into an item as its step."""
    from .machines import core_name
    ref = str(task or "").rpartition("/")[2]
    if not ref:
        raise Fail("momentum step <item id> --task <task> [--folder <folder>] [--on <machine>]")
    with changing() as d:
        folder = folder or need(d, iid)["folder"]
    x = {"task": f"{machine or core_name()}/{ref}", "machine": machine, "folder": folder}
    v = M.tell_task(x, "show")
    with changing() as d:
        it = need(d, iid)
        if any(s["task"] == x["task"] for o in d["items"] for s in o["steps"]):
            return it
        if open_step(it) or it["ask"] or own(it).get("doing"):
            raise Fail(f"“{it['title']}” has an open step already: one at a time.")
        add_step(it, x, title or v.get("title") or ref, None, now(), v.get("summary"))
        return it


def add_step(it, x, title, run, at, note=None):
    e = own(it)
    it["steps"].append({"task": x["task"], "title": title, "run": run, "at": at, "note": note or None, "proof": None, "outcome": None, "words": None})
    e.setdefault("where", {})[x["task"]] = {"machine": x.get("machine"), "folder": x.get("folder")}
    for k in ("carry", "watch", "seen", "gone", "looked"):
        e.pop(k, None)
    put(it, "working", f"At work: {title}")


def waiting_count(d, but=()):
    return sum(1 for it in d["items"] if it["id"] not in but and it["state"] != "done" and (it["ask"] or open_step(it) or own(it).get("doing")))


def ask(iid, question, why, options=None, recommended=None):
    """The lead's one question about an item: about its step, once that is Ready, or (options given, no open step) any other."""
    question, why = line(question, 200), line(why, 500)
    if not question or not why:
        raise Fail("momentum ask <item id> \"<one question>\" --why \"<why, a line or two>\" --recommended <option id> [--option <id>=<label> …]")
    opts = []
    for o in options or []:
        oid, _, label = o.partition("=")
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,30}", oid) or not label.strip() or oid in {x["id"] for x in opts}:
            raise Fail("An option is <id>=<label>: a short lower-case id of its own, then the words on its button.")
        opts.append({"id": oid, "label": line(label, 30)})
    with changing() as d:
        it = need(d, iid)
        s = open_step(it)
        x = task_of(it, s["task"]) if s else None
    v = M.tell_task(x, "show") if x else None
    if v is not None and v.get("state") != "ready":
        raise Fail(f"“{s['title']}” isn't Ready yet: ask once it is handed in, with its proof.")
    if s:
        opts = [next((o for o in opts if o["id"] == t["id"]), t) for t in TASK_OPTIONS] + [o for o in opts if o["id"] not in {t["id"] for t in TASK_OPTIONS}]
    if not 2 <= len(opts) <= 5:
        raise Fail("Give two to four options: --option <id>=<label>, once each.")
    recommended = recommended or ""
    if recommended not in {o["id"] for o in opts}:
        raise Fail(f"Say which one you recommend: --recommended {'|'.join(o['id'] for o in opts)}.")
    with changing() as d:
        it = need(d, iid)
        now_open = open_step(it)
        if it["state"] == "done":
            raise Fail(f"“{it['title']}” is done.")
        if it["ask"]:
            raise Fail(f"“{it['title']}” has a question up already: one at a time.")
        if own(it).get("doing") or own(it).get("gathered") or (own(it).get("carry") or {}).get("wait") or (now_open or {}).get("task") != (s or {}).get("task"):
            raise Fail(f"“{it['title']}” just changed: look at it again (momentum ongoing).")
        if not s and waiting_count(d, (iid,)) >= OPEN:
            raise Fail(f"{OPEN} pieces of work are open already: let the person answer one first.")
        raise_ask(it, now_open, v, question, why, opts, recommended)
        return it


def raise_ask(it, s, v, question, why, options, recommended):
    e = own(it)
    it["ask"] = {"id": "a-" + secrets.token_hex(5), "task": s["task"] if s else None, "question": question, "why": why, "options": options,
                 "recommended": recommended, "at": now()}
    e["why"] = why
    for k in ("watch", "watchAt", "looked", "carry"):
        e.pop(k, None)
    if s:
        s["note"], s["proof"], s["outcome"] = v.get("summary") or s["note"], proof_of(v) or s["proof"], None
        e["seen"] = v.get("ready_at")
    put(it, "asks", line(question, 120))
    it["updated"] = now()


def rest(iid, why, done=False):
    """The lead has no next step for it: done (its goal is reached), or it rests."""
    with changing() as d:
        it = need(d, iid)
        if it["ask"] or open_step(it) or own(it).get("doing"):
            raise Fail(f"“{it['title']}” is still open: its step or its question comes first.")
        own(it).pop("carry", None)
        put(it, "done" if done else "resting", line(why, 120) or ("Done" if done else "Nothing to do now"))
        return it


# ---- a piece of a run belongs to an item (momentum.piece) ------------------------------------------------

def today():
    """What the answers of today have started so far: (pieces, hours), read from the runs' own files."""
    day, pieces, ms = time.strftime("%Y%m%d", time.localtime(now() / 1000)), 0, 0
    try:
        names = sorted(n for n in os.listdir(_at("runs")) if n.startswith(day) and n.endswith(".json"))
    except OSError:
        names = []
    for n in names:
        run = M.run_of(n[:-5]) or {}
        if run.get("byAnswer"):
            pieces += len(run["pieces"])
            ms += sum(p.get("workedMs", 0) for p in run["pieces"])
    return pieces, ms / 3600000


def used_up():
    pieces, hours = today()
    if pieces >= ALLOWANCE["pieces"]:
        return f"today's {ALLOWANCE['pieces']} steps from answers are used"
    if hours >= ALLOWANCE["hours"]:
        return f"today's {ALLOWANCE['hours']} agent-hours for answers are used"
    return None


def may_start(run, iid, gathers):
    """Momentum's lock held: the fields that tie a new piece to its item, or Fail. A run from before the setting: none."""
    if not run.get("keepGoing"):
        if iid or gathers:
            raise Fail(OFF)
        return {}
    d = load()
    if not iid:
        raise Fail("Say which item it carries on: --item <item id> (a new one: momentum item \"<title>\" …).")
    it = need(d, iid)
    if it["state"] == "done":
        raise Fail(f"“{it['title']}” is done: nothing more starts for it.")
    e = own(it)
    s = open_step(it)
    piece_ = next((p for p in run["pieces"] if s and p["task"] == s["task"]), None)
    if s and (piece_ or {}).get("status") == "stopped":
        s = None
    taken = {x["task"] for x in it["steps"]}
    if s or it["ask"] or e.get("doing") or e.get("gathered") or (e.get("carry") or {}).get("wait") or \
            any(p.get("item") == iid and p["task"] not in taken for p in run["pieces"]):
        raise Fail(f"“{it['title']}” has a step open already: one at a time. Its next one starts once the person has answered.")
    gathers = [g for g in gathers or [] if g != iid]
    for g in gathers:
        o = need(d, g)
        if not o["ask"] or not o["ask"]["task"]:
            raise Fail(f"“{o['title']}” has no finished step waiting: only those are gathered.")
    coming = sum(1 for p in run["pieces"] if p.get("item") and p["status"] == "starting")
    if not gathers and waiting_count(d) + coming >= OPEN:
        raise Fail(f"{OPEN} pieces of work are open already: start nothing new. Gather what waits into one (--gathers <item id>,<item id>), "
                   "or let the person answer.")
    if run.get("byAnswer") and used_up():
        raise Fail(f"Not started: {used_up()}. It goes on tomorrow, or when the person taps Run now.")
    return {"item": iid, **({"gathers": gathers} if gathers else {})}


def take_in(runs):
    """Each piece of these runs that belongs to an item is its step, also one whose command was cut off after its start."""
    for run in runs:
        for p in (run or {}).get("pieces", []):
            if not p.get("item") or "/" not in p["task"] or p["status"] == "starting" or p.get("late"):
                continue  # one cut off as it started: a look tells first whether it came through (momentum_pass)
            with changing() as d:
                it = find(d, p["item"])
                if not it:
                    continue
                s = next((s for s in it["steps"] if s["task"] == p["task"]), None)
                if s:
                    s["note"] = p.get("note") or s["note"]
                    continue
                add_step(it, p, p["title"], run["id"], p.get("askedAt") or now())
                for g in p.get("gathers") or []:
                    o = find(d, g)
                    if o and o["ask"]:
                        own(o)["gathered"], o["ask"] = {"by": it["id"], "ask": o["ask"]}, None
                        put(o, "resting", f"Goes into “{it['title']}”")


def let_go(d, it, kept):
    """What was gathered into it: closed with it once kept, else their own questions come back."""
    for o in d["items"]:
        g = own(o).get("gathered")
        if not g or g["by"] != it["id"]:
            continue
        own(o).pop("gathered")
        if kept:
            put(o, "done", f"Went into “{it['title']}”")
        else:
            o["ask"] = g["ask"]
            put(o, "asks", line(g["ask"]["question"], 120))


# ---- the person's answer ---------------------------------------------------------------------------------

def answer(aid, option, words=None):
    """The person's tap. Written down first, then carried out; the same tap twice is one answer."""
    M.not_an_agent("Only the person answers Momentum's questions, never an agent.")
    words = str(words or "").strip() or None
    with changing() as d:
        if aid in d["answered"]:
            if d["answered"][aid] == option:
                return
            raise Fail("You answered this one already.")
        it = next((i for i in d["items"] if (i["ask"] or {}).get("id") == aid), None)
        if not it:
            busy = any((own(i).get("doing") or {}).get("ask", {}).get("id") == aid for i in d["items"])
            raise Fail("Your answer is being carried out." if busy else "This question is no longer open.")
        q = it["ask"]
        if option not in {o["id"] for o in q["options"]}:
            raise Fail(f"Its options are {', '.join(o['id'] for o in q['options'])}.")
        if option == "change" and not words:
            raise Fail("Say what to change.")
        own(it)["doing"] = {"ask": q, "option": option, "words": words, "at": now(), "stage": "noted"}
        it["ask"] = None
        put(it, "working", {"keep": "Keeping it", "change": "Passing your words on", "drop": "Closing it"}.get(option, "Taking up your answer"))
        iid = it["id"]
    carry_out(iid, aid)


def carry_out(iid, aid, again=False):
    with changing() as d:
        it = find(d, iid)
        do = own(it).get("doing") if it else None
        if not do or do["ask"]["id"] != aid or (again and now() - do["at"] < DOING_MS):
            return
        do["at"] = now()
        do, it = json.loads(json.dumps(do)), json.loads(json.dumps(it))
    try:
        waits = act(it, do)
    except M.NoAnswer:
        raise Fail("Your answer is written down, but its task didn't answer in time. Momentum looks again in a few minutes.")
    except Fail as e:
        with changing() as d:
            cur = find(d, iid)
            if cur and (own(cur).get("doing") or {}).get("ask", {}).get("id") == aid:
                own(cur).pop("doing")
                cur["ask"] = {**do["ask"], "why": line(f"{e} {own(cur).get('why') or do['ask']['why']}", 500)}
                if getattr(e, "ready_at", None):
                    own(cur)["seen"] = e.ready_at
                put(cur, "asks", line(do["ask"]["question"], 120))
        raise
    with changing() as d:
        it = find(d, iid)
        if it and (own(it).get("doing") or {}).get("ask", {}).get("id") == aid:
            own(it).pop("doing")
            settle(d, it, do["ask"], do["option"], do["words"], waits)


def act(it, do):
    """Does what the answer says to its task; True when a merge is still to come. What the task says now tells what an
    earlier try, cut off half way, did already."""
    task, option = do["ask"]["task"], do["option"]
    if not task or option not in ("keep", "change", "drop"):
        return False
    x = task_of(it, task)
    v = M.tell_task(x, "show")
    done, seen, title = v.get("state") == "done", own(it).get("seen"), f"“{v.get('title') or task}”"
    if option == "keep":
        if done and v.get("closed_unmerged"):
            raise Fail(f"{title} was closed without merging meanwhile.")
        if done:
            return False
        if v.get("accepted_at") and v.get("state") == "ready":
            return True
        if v.get("state") != "ready":
            raise Fail(f"{title} isn't Ready any more, so nothing was merged.")
        if seen and v.get("ready_at") != seen:
            e = Fail(f"{title} was handed in again after this question, so nothing was merged: look at it once more.")
            e.ready_at = v.get("ready_at")
            raise e
        got = M.tell_task(x, "accept")
        return got.get("accepted") in ("checks", "approval", "queue", "agent")
    if option == "change":
        if done:
            raise Fail(f"{title} is done already.")
        if do["stage"] == "sending":  # cut off while they were sent: never twice
            if v.get("state") != "ready" or v.get("ready_at") != seen:
                return False
            raise Fail("I was cut off while passing your words on and can't tell whether they arrived: look in its chat, then answer again.")
        sending(it, do)
        M.tell_task(x, "reply", do["words"])
        return False
    if done and not v.get("closed_unmerged") and not (do["stage"] == "sending" and not v.get("merged")):
        raise Fail(f"{title} is done already.")
    if not done:
        sending(it, do)
        if v.get("status") == "working":
            M.tell_task(x, "stop")
        M.tell_task(x, "done")
    return False


def sending(it, do):
    """Noted before the one command that can't be told from its task afterwards, should this be cut off."""
    with changing() as d:
        cur = own(find(d, it["id"])).get("doing")
        if cur and cur["ask"]["id"] == do["ask"]["id"]:
            cur["stage"] = "sending"


def settle(d, it, q, option, words, waits=False):
    """The answer is carried out: its outcome, its lesson, and what comes next."""
    e, label = own(it), next((o["label"] for o in q["options"] if o["id"] == option), option)
    s = next((s for s in it["steps"] if s["task"] == q["task"]), None) if q["task"] else None
    if s and option in ("keep", "change", "drop"):
        s["outcome"], s["words"] = option, words
    d["answered"][q["id"]] = option
    d["answered"] = dict(list(d["answered"].items())[-200:])
    d["lessons"] = (d["lessons"] + [{"at": now(), "item": it["id"], "label": label if option not in ("keep", "change", "drop") else option,
                                     "space": it["spaceName"], "title": it["title"], "about": s["title"] if s else q["question"],
                                     "words": line(words, 300) or None}])[-LESSONS:]
    if option == "change" and s:
        e["watch"], e["watchAt"] = True, now()
        return put(it, "working", "Your change is being made")
    if option == "drop":
        e["dropped"] = True
        e.pop("carry", None)
        let_go(d, it, False)
        return put(it, "done", "Dropped")
    if s and option == "keep":
        let_go(d, it, True)
    e["carry"] = {"ask": q["id"], "question": q["question"], "option": option, "label": label, "words": words, "task": q["task"], "at": now(),
                  "tries": 0, "run": None, **({"wait": True} if waits else {})}
    put(it, "working", "Kept: it merges once its checks pass" if waits else "Kept: the next step comes" if option == "keep" else "Your answer is taken up")


# ---- each round -------------------------------------------------------------------------------------------

def said(it, q_task, words):
    """A question that stands in for one nobody tapped: what the person did on the task's own card."""
    return it["ask"] or {"id": "card-" + secrets.token_hex(5), "task": q_task, "question": words, "options": TASK_OPTIONS}


def look_at(d, it, v, run_on):
    """One item against its task now (v, or the Fail it gave)."""
    e, s = own(it), last_step(it)
    if isinstance(v, Fail):
        if str(v).startswith("No task"):
            e["gone"], it["ask"] = True, None
            e.pop("carry", None)
            put(it, "resting", "Its task was removed")
        return
    state, carry = v.get("state"), e.get("carry") or {}
    if carry.get("wait"):
        if state == "done":
            carry.pop("wait")
            put(it, "working", "Kept: the next step comes")
        elif state != "ready":  # it didn't merge and is back with its agent
            e.pop("carry")
            s["outcome"], e["watch"], e["watchAt"] = None, True, now()
            put(it, "working", "It didn't merge: its agent is on it")
        return
    if state == "done":
        q = said(it, s["task"], f"Keep “{s['title']}”?")
        it["ask"] = None
        e.pop("watch", None)
        return settle(d, it, q, "drop" if v.get("closed_unmerged") else "keep", None)
    if it["ask"]:
        if state != "ready":
            it["ask"], e["watch"], e["watchAt"] = None, True, now()
            put(it, "working", "It is being worked on again")
        elif v.get("ready_at") != e.get("seen"):
            e["seen"] = v.get("ready_at")
            s["note"], s["proof"] = v.get("summary") or s["note"], proof_of(v) or s["proof"]
            it["ask"]["why"] = line("Handed in again since I asked. " + (v.get("summary") or e.get("why") or ""), 500)
            it["updated"] = now()
        return
    if state == "ready" and v.get("status") in (None, "ready"):
        changed = e.get("watch")
        if changed and v.get("ready_at") == e.get("seen") and now() - e.get("watchAt", 0) < ANSWERED_ONLY_MS:
            return
        if changed or not run_on:
            first = "Your change is in." if changed and v.get("ready_at") != e.get("seen") else \
                "It answered in its chat and handed in nothing new." if changed else "It is handed in; I haven't looked at it closely."
            raise_ask(it, s, v, line(f"Keep “{s['title']}”?", 200), line(f"{first} {v.get('summary') or ''}", 500), TASK_OPTIONS, "keep")
    elif not run_on and v.get("status") == "needs":
        put(it, "resting", line(f"“{s['title']}” needs you in its own chat", 120))


def mark(d, st):
    """Which answers a run has taken, and which of those came to nothing."""
    live = M.run_of(st["run"])
    for run in (M.run_of(st.get("lastRun")), live):
        for it in d["items"]:
            c = own(it).get("carry")
            if not c or not run or c["ask"] not in (run.get("carries") or []) or c.get("not") == run["id"]:
                continue
            if run.get("ended") and c["run"] != "over":
                # its lead went without a step for it, a question or a word: once more if the run broke, else with the next run
                c["tries"] += 1
                c["run"] = None if run.get("error") and c["tries"] < TRIES else "over"
                c["not"] = run["id"]
                if c["run"]:
                    put(it, "resting", "Goes along with the next run")
            elif not run.get("ended") and c["run"] != run["id"]:
                c["run"] = run["id"]
                put(it, "working", "Working out the next step")


def carried(run):
    """The answers this run takes up, in words for its lead."""
    out = []
    for it in seen()["items"]:
        c = own(it).get("carry")
        if c and c["ask"] in (run.get("carries") or []):
            out.append(answered_words(it, c))
    return out


def answered_words(it, c):
    s = next((s for s in it["steps"] if s["task"] == c["task"]), None)
    return (f"{it['id']} “{it['title']}” (goal: {it['goal']}; space {it['space']}, folder {it['folder']}{', on ' + it['machine'] if it.get('machine') else ''}). "
            f"You asked: “{c['question']}” They answered: {c['label']}." + (f" In their words: “{c['words']}”" if c.get("words") else "")
            + (f" The step was “{s['title']}” ({s['task']}){': ' + s['note'] if s['note'] else ''}." if s else ""))


def new_run(st, why):
    """The fields a run gets as it begins (momentum's lock held): none with the setting off."""
    if not st.get("keepGoing"):
        return {}
    cs = [own(it)["carry"] for it in seen()["items"] if own(it).get("carry") and not own(it)["carry"].get("wait")]
    mine = {"keepGoing": True, "carries": [c["ask"] for c in cs if why != "answer" or not c["run"]]}
    if why == "answer":
        mine.update(byAnswer=True, budget="light", allow=round(max(0, ALLOWANCE["hours"] - today()[1]), 2))
    return mine


def full():
    return waiting_count(seen()) >= OPEN


def deliver():
    """An answer sets off the next step: told to the run that is on, else a small run of its own."""
    from .momentum_chat import attr, is_chat
    with M.changing() as (st, run):
        d = load()
        cs = [(it, c) for it in d["items"] for c in [own(it).get("carry")] if c and not c["run"] and not c.get("wait")]
        if not cs:
            return
        wait = None
        if not st.get("keepGoing"):
            wait = "Waits: Keep going is off"
        elif not st["on"]:
            wait = "Waits until Momentum is on again"
        elif st["status"] == "limit" or st.get("limit"):
            wait = "Waits: a plan's limit was reached"
        elif st["status"] == "paused":
            wait = "Waits: Momentum is paused"
        elif (st["status"] == "waiting" or (run or {}).get("byAnswer")) and used_up():
            wait = "Goes on tomorrow: " + used_up()
        begin = not wait and st["status"] == "waiting"
        if not wait and not begin and run and not run.get("ended") and run.get("keepGoing") and is_chat(run.get("lead")) and not run.get("finishing") \
                and not run.get("wrapped") and run["lead"]["status"] in ("working", "needs") and not run["lead"].get("reportedAt") and not M.over_budget(run):
            new = [(it, c) for it, c in cs if c["ask"] not in run["carries"]]
            run["carries"] += [c["ask"] for _, c in new]
            run["tell"] = (run.get("tell") or []) + [f'<shepherdr-news event="answered">{attr(answered_words(it, c))} Carry it on now: its next step '
                                                     "(momentum piece --item), or momentum rest.</shepherdr-news>" for it, c in new]
    if wait:
        with changing() as d:
            for it, _ in cs:
                cur = find(d, it["id"])
                if cur and own(cur).get("carry") and not own(cur)["carry"]["run"]:
                    put(cur, "resting", wait)
    elif begin:
        M.before_fire("answer", "Set off by: the person's answer, so they may be around. They tapped it just now.")


def ongoing_pass():
    """Every scheduler round, before the run is looked at. Nothing to read: nothing done."""
    if not os.path.exists(_at("carry.json")):
        return
    st = M.state()
    live = M.run_of(st["run"])
    live = live if live and not live.get("ended") else None
    take_in([M.run_of(st.get("lastRun")), live])
    d, at = load(), now()
    _draw_again(d)
    for it in d["items"]:
        do = own(it).get("doing")
        if do and at - do["at"] >= DOING_MS:
            try:
                carry_out(it["id"], do["ask"]["id"], again=True)
            except Fail as e:
                print(f"{time.strftime('%H:%M:%S')} momentum: {it['title']}: {e}", flush=True)
    d = load()
    in_run = {p["task"] for p in (live or {}).get("pieces", []) if p["status"] != "done"}  # those are its lead's to ask about
    xs = []
    for it in d["items"]:
        e, s = own(it), last_step(it)
        if not s or it["state"] == "done" or e.get("doing") or e.get("gone") or e.get("gathered"):
            continue
        if (it["ask"] and it["ask"]["task"]) or e.get("watch") or (e.get("carry") or {}).get("wait") or (s["outcome"] is None and s["task"] not in in_run and not it["ask"]):
            if at - e.get("looked", 0) >= LOOK_MS:
                xs.append({"item": it["id"], "is": json.dumps([it["ask"], it["steps"], e.get("doing")]), **task_of(it, s["task"])})
    looks = M.each(xs, lambda x: M.tell_task(x, "show"))
    with changing() as d:
        for x, v in looks:
            it = find(d, x["item"])
            if it and json.dumps([it["ask"], it["steps"], own(it).get("doing")]) == x["is"]:  # else they answered meanwhile
                own(it)["looked"] = at
                look_at(d, it, v, x["task"] in in_run)
        for it in d["items"]:
            if it["ask"] and it["state"] == "asks" and at - it["ask"]["at"] >= REST_MS:
                put(it, "resting", "Waits for your answer")
        mark(d, M.state())
    deliver()


def _draw_again(d):
    """A crash between the truth and what is drawn from it: drawn now."""
    if M._read(_at("ongoing.json")) != shape(d) or (d["lessons"] and not os.path.exists(_at("lessons.md"))):
        with changing() as d:
            _draw(d)


def quiet_ms(run, usual):
    """How long a lead that only waits holds its run open. An answer's run needs no report: over once all is asked."""
    if not run.get("byAnswer"):
        return usual
    ids = {p.get("item") for p in run["pieces"]}
    open_ = any(it["id"] in ids and not it["ask"] and it["state"] == "working" for it in seen()["items"]) or bool(run.get("tell"))
    return QUIET_MS if open_ or not run["pieces"] else M.OFF_QUIET_MS


# ---- the command ---------------------------------------------------------------------------------------------

LEAD = {"item", "step", "ask", "rest"}


def cmd(args):
    """item, step, ask, rest (the lead's), answer, keep-going (the person's), ongoing: (its JSON, its words)."""
    get = lambda k: getattr(args, k, None)
    what = args.what
    if what == "ongoing":
        return shape(load()), "\n".join(f"{it['id']} {it['title']} · {it['state']} · {it['next']}" for it in load()["items"]) or "Nothing ongoing."
    if what == "keep-going":
        if args.title not in ("on", "off"):
            raise Fail("momentum keep-going on|off")
        with M.changing() as (st, _):
            st["keepGoing"] = args.title == "on"
        return {**M.shown(), "ongoing": shape(load())}, f"Keep going is {args.title}." + (
            " An answer sets off the next step while Momentum is on." if args.title == "on" else " What is at work finishes; an answer sets off nothing more.")
    if what == "answer":
        if not args.title or not get("more"):
            raise Fail("momentum answer <ask id> <option id> [--words \"<your words>\"]")
        from .scheduler import ensure_scheduler
        ensure_scheduler(quiet=True)  # it finishes an answer cut off half way, and starts the next step
        answer(args.title, args.more, get("words"))
        return {**M.shown(), "ongoing": shape(load())}, "Answered."
    leads()
    if what == "item":
        it = item(args.title, get("goal"), args.space, args.space_name, args.folder or os.getcwd(), args.on)
    elif what == "step":
        it = step(args.title, get("task"), args.folder, args.on)
    elif what == "ask":
        it = ask(args.title, get("more"), get("why"), get("option"), get("recommended"))
    else:
        it = rest(args.title, get("more"), bool(get("done")))
    return {k: it.get(k) for k in ITEM}, f"{it['id']} “{it['title']}”: {it['state']}. {it['next']}"

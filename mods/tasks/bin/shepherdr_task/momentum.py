"""fork: (Momentum switch and runs) Momentum: one switch. While it is on, a run starts once the person has been away
(away.py; 30 minutes unless they picked another), off means never.

A run is led from the Momentum space by that chat's agent (momentum_chat.py: no task is made for it), set off by a
schedule the switch owns (its record has "momentum": true: kept out of the Scheduled list, changed only by the switch) or
by the person's Run now, and the pieces of work the lead starts with "shepherdr-task momentum piece". That one command is
where the rules hold, so the lead can't step over them: the budget, the effort of each kind, and nothing new while
paused, off or stopped at a plan's limit. A run an older Shepherdr began is led by a task, and goes on so to its end.

Files, under momentum_dir(): state.json (the switch) and runs/<id>.json (each run), both written here only; memory.json
is the Momentum memory page's (service/momentum/memory.ts), which takes each focus's progress from the runs' pieces
(their "note": the words a piece handed in with).

The person's Run now (why "manual") starts the same run at once, the switch on or off, and leaves the switch as it was.
Never past a limit: `limit` stays in the state, switched off too, until Start again takes it away.

Status: off | waiting | running | paused | limit.
- limit: a piece (or the lead) stopped at its plan's limit, or its provider refused it. Nothing new starts until the
  person taps Start again, and no absence does it for them. Never another agent instead.
- paused: the person's Pause all. Each agent was stopped as their Stop does (files and conversation kept); their Resume
  or their next absence carries them on.

fork: (Off lets running work finish) switched off while a run is on, the run finishes: run["finishing"] (since when) is set and the status
stays. The pieces at work go on, none starts any more (one still queued is taken back), the lead is told and writes its
report, then the run ends at off. Switched on again before that, it goes on as a normal run. Paused or at a limit it
stays so: nothing is at work, the person's Resume or Start again still carries on what was cut short, and no more.
Stop run ("stop") is the other one: every agent stopped at once, the run over, the switch off.
Agent-hours are Momentum's own count: the time its pieces' agents were seen working. No plan's usage is ever read.
"""
import contextlib
import fcntl
import json
import os
import secrets
import subprocess
import sys
import threading
import time

from . import momentum_chat as chat
from . import momentum_ongoing as ongoing  # fork: (Momentum carries work on)
from .base import ENTRY, Fail, now, WHERE

BUDGETS = {"light": {"pieces": 2, "hours": 2}, "normal": {"pieces": 4, "hours": 6}, "heavy": {"pieces": 6, "hours": 8}}
# each kind's effort: what it starts on, and what the lead may pick instead
EFFORTS = {"focus": ("high", ("medium", "high")), "housekeeper": ("medium", ("low", "medium"))}
AWAY = (15, 30, 60)
CARRY_ON = "Carry on."
RUN_NOW = "run now"            # the why of the person's own start ("away" is the other)
BY_HAND = "Set off by: the person tapped Run now, so they may be around while it runs. Everything else is as written: the same budget, the same rules."
WRAP_UP = ("From Momentum, not typed by the person: this run's budget of working time is used up. Wrap up now: finish or undo the "
           "step you are on, commit what is good, and hand it in with your usual ready, saying plainly what is left. Start nothing new.")
# fork: (Off lets running work finish) what the lead hears of the switch, while its run goes on; in a tag, so never as the person's words
SWITCHED_OFF = ('<shepherdr-news event="switched-off">The person turned Momentum\'s switch off. The pieces at work go on and finish, but start '
                "nothing new: no more pieces in this run, and one still waiting for a free place doesn't start. Once they are ready, stopped or "
                "wait for the person, write and hand in your report as usual; that ends the run. If no piece was started at all, write no "
                "report: say so in one line and end your turn.</shepherdr-news>")
SWITCHED_ON = ('<shepherdr-news event="switched-on">The person turned Momentum\'s switch on again before this run ended: it goes on as a normal '
               "run, with the budget and the rules it had. You may start pieces again.</shepherdr-news>")
NAME = "Momentum"
LOOK_AWAY_MS = 60 * 1000       # how often a piece on another machine is looked at
MOST_BETWEEN_MS = 2 * 60 * 1000  # a longer gap between two looks (asleep, restarted) counts as this much work at most
QUIET_MS = 30 * 60 * 1000      # nothing at work and a lead that only waits: the run is over after this
OFF_QUIET_MS = 2 * 60 * 1000   # the same, once switched off with no piece ever started
CALL_S = 90
PROVIDER_STOPS = ("Rate limited", "Signed out", "Provider refused it")
CARRY_ON_MS = 10 * 60 * 1000   # fork: (Shepherdr review, part two) how long an absence goes on trying to carry a paused run on, once a minute
STARTED_MS = (2 * CALL_S + 30) * 1000  # momentum piece adds and starts in this; one still "starting" after it was cut off


class NoAnswer(Fail):
    """A command that gave no answer in time: it may have done its work all the same."""


# ---- files ---------------------------------------------------------------------------------------

def momentum_dir():
    """Momentum's folder: Shepherdr's data, or a test copy's own (SHEPHERDR_TASK_STORE); service/paths.ts momentumDir()."""
    copy = os.environ.get("SHEPHERDR_TASK_STORE")
    return os.path.join(os.path.abspath(copy) if copy else WHERE.roots["data"], "momentum")


def _read(path):
    try:
        with open(path) as f:
            d = json.load(f)
        return d if isinstance(d, dict) else None
    except (OSError, ValueError):
        return None


def _write(path, d):
    os.makedirs(os.path.dirname(path), mode=0o700, exist_ok=True)
    tmp = f"{path}.{os.getpid()}.{threading.get_ident()}.tmp"
    with open(tmp, "w") as f:
        json.dump(d, f, indent=1, ensure_ascii=False)
    os.replace(tmp, path)


def state():
    s = {"on": False, "budget": "normal", "status": "off", "run": None, "since": 0, "awayMinutes": 30}
    s.update(_read(os.path.join(momentum_dir(), "state.json")) or {})
    return s


def run_path(rid):
    return os.path.join(momentum_dir(), "runs", f"{rid}.json")


def run_of(rid):
    return _read(run_path(rid)) if rid else None


@contextlib.contextmanager
def changing():
    """The switch and its current run, read fresh, changed and saved under one lock: (state, run or None). Never hold it
    while a task list is opened or an agent is spoken to."""
    os.makedirs(momentum_dir(), mode=0o700, exist_ok=True)
    with open(os.path.join(momentum_dir(), ".lock"), "a") as f:
        fcntl.flock(f, fcntl.LOCK_EX)
        st = state()
        run = run_of(st["run"])
        was = json.dumps([st, run], sort_keys=True)
        yield st, run
        if json.dumps([st, run], sort_keys=True) == was:
            return
        if run:
            _write(run_path(run["id"]), run)
        _write(os.path.join(momentum_dir(), "state.json"), st)


def put(st, status):
    st["status"], st["since"] = status, max(now(), st.get("since", 0) + 1)


def end_run(st, run):
    """The run is over: kept as the last one. At a plan's limit it stays the current one, for Start again."""
    run["ended"] = run.get("ended") or now()
    st["lastRun"] = run["id"]
    if st["status"] != "limit":
        st["run"] = None
        st.pop("awayAt", None)
        put(st, "waiting" if st["on"] else "off")


# ---- speaking to its tasks -------------------------------------------------------------------------

def call(machine, argv):
    """shepherdr-task's own command on a task, here or on its machine: its JSON. Raises Fail with its words."""
    if machine and os.environ.get("SHEPHERDR_TASK_STORE"):
        raise Fail("A test copy works on this machine only.")
    try:
        r = subprocess.run([sys.executable, ENTRY, *(["--on", machine] if machine else []), *argv, "--json"], stdin=subprocess.DEVNULL,
                           stdout=subprocess.PIPE, stderr=subprocess.PIPE, universal_newlines=True, timeout=CALL_S)
    except subprocess.TimeoutExpired:
        raise NoAnswer(f"{machine or 'shepherdr-task'} didn't answer.")
    d = None
    for line in reversed(r.stdout.splitlines()):
        if line.startswith("{"):
            try:
                d = json.loads(line)
            except ValueError:
                pass
            break
    if r.returncode != 0 or not isinstance(d, dict) or d.get("error"):
        raise Fail((d or {}).get("error") or ((r.stderr or "").strip().splitlines() or ["It didn't answer."])[-1])
    return d


def where(x):
    """(machine or None for this one, ref) of a piece or the lead."""
    return x.get("machine"), x["task"].rpartition("/")[2]


def tell_task(x, verb, *more):
    if chat.is_chat(x):
        return chat.speak(x, verb, *more)
    m, ref = where(x)
    return call(m, [verb, ref, *more, "--folder", x["folder"]])


def each(xs, fn):
    """fn on every one at once: [(x, its answer or the Fail)]."""
    out = [None] * len(xs)

    def one(i, x):
        try:
            out[i] = (x, fn(x))
        except Exception as e:  # one that can't be reached never stops the rest
            out[i] = (x, e if isinstance(e, Fail) else Fail(str(e)[:200]))
    ts = [threading.Thread(target=one, args=(i, x)) for i, x in enumerate(xs)]
    for t in ts:
        t.start()
    for t in ts:
        t.join()
    return out


def status_in(v):
    """A task's view (show --json) as a piece's status: queued | working | needs | paused | limit | stopped | ready | done."""
    st = v.get("state")
    if st == "done":
        return "done"
    if st == "ready":
        return "ready"
    if st in ("todo", "queued", "scheduled"):
        return "queued"
    by, why = v.get("stopped_by"), str(v.get("stopped_why") or "")
    if by == "limit" or (by == "error" and why.startswith(PROVIDER_STOPS)):
        return "limit"
    if by:
        return "paused" if by == "you" else "stopped"
    return "working" if v.get("status") == "working" else "needs"


def everyone(run):
    return ([run["lead"]] if run.get("lead") else []) + run["pieces"]


def same(a, b):
    return a["task"] == b["task"] and a.get("folder") == b.get("folder")


# ---- the schedule the switch owns --------------------------------------------------------------------

def all_spaces():
    """Every space a run looks for work in, other machines' too: [{id, name, folder, machine or None}], Momentum's own left
    out. The app's own
    list (the shared "shepherdr" document, service/spaces.ts), read as a file; launch.core_spaces reads the older
    "herdr-app" one, which misses the spaces made since."""
    from .base import SESSION
    from .launch import core_spaces
    path = os.path.join(os.environ.get("XDG_STATE_HOME") or os.path.join(os.path.expanduser("~"), ".local", "state"), "herdr-core", SESSION, "docs.json")
    own = (((_read(path) or {}).get("shepherdr") or {}).get("value") or {}).get("spaces") or core_spaces()
    return [x for x in own if isinstance(x, dict) and x.get("id") and x.get("folder") and x["id"] != chat.SPACE]


def set_schedule(st, live):
    """Its schedule as the switch says: there and counting from now, or not firing. Kept with the Momentum space's own
    folder; one an older Shepherdr kept with a repository's moves here."""
    from .automations import away_set, next_run, parse_when
    from .scheduler import ensure_scheduler
    from .store import locate, Store
    if not live and not st.get("folder"):
        return
    home = locate(chat.folder())["folder"] if live else st["folder"]
    if st.get("folder") and st["folder"] != home and os.path.isdir(st["folder"]):
        with Store(locate(st["folder"])) as s:
            autos = s.data.get("automations") or []
            if any(a.get("momentum") for a in autos):
                s.data["automations"] = [a for a in autos if not a.get("momentum")]
                s.dirty = True
    if not os.path.isdir(home):
        return
    st["space"], st["folder"] = chat.SPACE if live else st.get("space"), home
    with Store(locate(home)) as s:
        autos = s.data.setdefault("automations", [])
        a = next((a for a in autos if a.get("momentum")), None)
        if a is None:
            if not live:
                return
            a = {"id": s.data.get("auto_next", 1), "title": NAME, "prompt": "", "created": now(), "momentum": True, "mode": "here", "runs": []}
            s.data["auto_next"] = a["id"] + 1
            autos.append(a)
        a["paused"] = not live
        if live:
            a["space"] = st["space"]
            a.pop("space_paused", None)
            a.pop("last_error", None)
            a["every"], a["on"] = parse_when(f"when I've been away {st['awayMinutes']} minutes")
            a["next_run"] = next_run(a["every"], now())
            away_set(a)
        s.dirty = True
    if live:
        ensure_scheduler(quiet=True)


def cant_run(st):
    """Why Run now starts nothing, in words, or None. (Running already is no refusal: there is simply no second run.)"""
    if st.get("limit") or st["status"] == "limit":
        what = "A plan's limit was reached" if (st.get("limit") or {}).get("plan", True) else "A provider refused a task"
        return f"{what}: nothing new starts until you tap Start again."
    if st["status"] == "paused":
        return "Momentum is paused: Resume carries its run on."
    return None


def not_an_agent(words):
    """The person's own: refused to a task's agent, to Momentum's own lead, and (Shepherdr review) to every other agent
    Shepherdr started, a space's Assistant or a task's reviewer: those have no SHEPHERDR_BROWSER_TASK, their terminal's
    labels tell. The person's own terminal in a space has neither label."""
    from .launch import caller_labels
    if os.environ.get("SHEPHERDR_BROWSER_TASK") or chat.caller_is_lead() or {"shepherdr.role", "shepherdr.task"} & set(caller_labels()):
        raise Fail(words)


def before_fire(why, set_off=None):
    """The schedule wants a run (automations.automations_pass, its folder's list open), or the person does (RUN_NOW): the
    new run's id, or None when none starts now. Paused: this absence carries the paused ones on instead (momentum_pass,
    with no list open). The one place a run begins, under the lock: two taps at once start one. Its lead is started right
    after (chat.start: run_now, or the same round's momentum_pass). set_off: what set it off, in words for the lead."""
    if why == RUN_NOW:
        not_an_agent("Only the person starts a Momentum run, never an agent.")
    with changing() as (st, run):
        if why == RUN_NOW:
            no = cant_run(st)
            if no:
                raise Fail(no)
            if st["status"] == "running":
                return None
        elif why == "answer" and st["status"] != "waiting":  # fork: (Momentum carries work on) the person tapped something meanwhile
            return None
        else:
            if not st["on"] or st["status"] in ("off", "limit"):
                return None
            if st["status"] == "running":
                if run and run["why"] == "manual" and why == "away":
                    st["awayAt"] = now()  # they left the run they started: the banner asks when they are back
                return None
            if st["status"] == "paused" and run:
                st["carryOn"] = True
                return None
        if why == "away" and st.get("keepGoing") and ongoing.full():  # fork: (Momentum carries work on) enough waits for them
            return None
        rid = time.strftime("%Y%m%d-%H%M%S", time.localtime(now() / 1000)) + "-" + secrets.token_hex(2)
        away = why == "away"
        st["run"] = rid
        put(st, "running")
        if away:
            st["awayAt"] = now()
        else:
            st.pop("awayAt", None)
        _write(run_path(rid), {"id": rid, "started": now(), "ended": None, "why": "away" if away else "manual", "budget": st["budget"],
                               "lead": chat.new_lead(), "setOff": BY_HAND if why == RUN_NOW else set_off,
                               "pieces": [], "agentHours": 0, "stoppedBy": None, "page": None,
                               **ongoing.new_run(st, why)})  # fork: (Momentum carries work on)
        return rid


def fire_run(s, a, why, brief=None):
    """The switch's schedule fires (its folder's list open in s): the new run's id, or None when none starts now. No task
    is added: the run is led from the Momentum space."""
    rid = before_fire(why, brief)
    if rid:
        a["last_run"] = now()
        a["runs"] = (a.get("runs") or [])[-19:] + [{"at": now(), "why": why, "run": rid}]
        s.dirty = True
    return rid


# ---- what the person taps ---------------------------------------------------------------------------

def run_now():
    """The person's Run now: one run at once, as an absence starts it. The switch stays as it is."""
    from .scheduler import ensure_scheduler
    rid = before_fire(RUN_NOW)
    if not rid:
        return []  # one is on, or another tap was first
    ensure_scheduler(quiet=True)  # it looks after the run, also with the switch off
    try:
        chat.start(rid)
    except Fail as e:
        raise Fail(f"Momentum couldn't start: {e}")
    return []


def failed_words(failed):
    return [{"title": x.get("title") or x["task"], "why": str(e)} for x, e in failed]


def halt(xs, only_queued=False):
    """Stops each one at work, as the person's Stop does, and takes back one still waiting to start. Marks what it did
    (held: "stopped" | "queued"), so Resume carries on exactly those. Returns the ones it couldn't: [(x, why)]."""
    def one(x):
        st = status_in(tell_task(x, "show"))
        if st == "queued":
            tell_task(x, "reopen")
            return "queued"
        if st == "working" and not only_queued:
            tell_task(x, "stop")
            return "stopped"
        return None
    done = each(xs, one)
    with changing() as (_, run):
        for x, got in done:
            for p in everyone(run) if run else []:
                if same(p, x) and isinstance(got, str):
                    p["held"], p["status"] = got, "paused"
    return [(x, e) for x, e in done if isinstance(e, Fail)]


def cut_off(p, at):
    """fork: (Shepherdr review) a piece still "starting" long after its command could have ended: the command was killed half way (an
    agent's CLI ends one that takes too long), so nobody says any more how it went. Only one that has its task is there."""
    return p["status"] == "starting" and not chat.is_chat(p) and "/" in p["task"] and at - (p.get("askedAt") or at) > STARTED_MS


def pause():
    with changing() as (st, run):
        if st["status"] != "running" or not run:
            raise Fail("Momentum isn't running anything now.")
        put(st, "paused")
        run["stoppedBy"] = "paused"
        xs = [x for x in everyone(run) if x["status"] != "starting" or cut_off(x, now())]  # one just starting is stopped by piece()
    return failed_words(halt(xs))


def go_on(x):
    return tell_task(x, "start") if x.get("held") == "queued" else tell_task(x, "reply", CARRY_ON)


def went_on(run, done):
    """Marks each one that took it as working again."""
    for x, got in done:
        for p in everyone(run):
            if same(p, x) and not isinstance(got, Fail):
                p.pop("held", None)
                p.pop("again", None)
                p["status"], p["lookedAt"] = "working", now()


def try_again(rid, xs):
    """fork: (Four Shepherdr suspicions) the paused ones their Resume (or their absence) couldn't reach, told once more. Paused or
    switched off while they were told: they stop too, as the rest did."""
    done = each(xs, go_on)
    for x, e in done:
        if isinstance(e, Fail):
            print(f"{time.strftime('%H:%M:%S')} momentum: {x['title']}: {e}", flush=True)
    with changing() as (st, run):
        mine = bool(run) and run["id"] == rid and not run.get("ended") and st["status"] == "running"
        if mine:
            went_on(run, done)
    if not mine:
        halt([x for x, e in done if not isinstance(e, Fail)])


def carry_on(away=False, again=False):
    """Resume (the person's, or their next absence's), and after a plan's limit their Start again."""
    with changing() as (st, run):
        st.pop("carryOn", None)
        if not (st["status"] == "limit" or st.get("limit") if again else st["status"] == "paused") or (away and not st["on"]):
            raise Fail("There is nothing to start again." if again else "Momentum isn't paused.")
        xs = [x for x in everyone(run) if x.get("held") or (again and x.get("status") == "limit")] if run else []
        rid = run["id"] if run else None
        if run and run.get("finishing"):  # fork: (Off lets running work finish) one that never began stays in To do: the switch is off
            xs = [x for x in xs if x.get("held") != "queued"]
        if not xs:  # nothing was cut short: the next absence, or Run now, starts a new run
            st.pop("limit", None)
            if run and any(x.get("status") in ("working", "needs", "starting") for x in everyone(run)) and not run.get("ended"):
                put(st, "running")
                run["stoppedBy"] = None
            else:
                put(st, "waiting" if st["on"] else "off")
                if run:
                    end_run(st, run)
    if xs:
        done = each(xs, go_on)
        bad = [(x, e) for x, e in done if isinstance(e, Fail)]
        if len(bad) == len(xs):
            raise Fail(f"Couldn't carry on: {bad[0][1]}")
        with changing() as (st, run):
            over = not run or run["id"] != rid or st["status"] == "off"  # fork: (Shepherdr fixes, one merge) Stop run meanwhile
            if not over and st["status"] not in ("limit", "paused"):
                return failed_words(bad)  # another tap carried it on
            if not over:
                went_on(run, done)
                for x, _ in bad:  # fork: (Four Shepherdr suspicions) not reached: tried again (momentum_pass), not left paused for good
                    for p in everyone(run):
                        if same(p, x) and p.get("held") and p["status"] != "limit":
                            p["again"] = {"since": now(), "tried": now()}
                run["ended"], run["stoppedBy"] = None, None
                st.pop("limit", None)
                put(st, "running")
                if away:
                    st["awayAt"] = now()
        if over:
            halt([x for x, e in done if not isinstance(e, Fail)])  # the ones just told stop too, as the rest did
            return failed_words(bad)
    else:
        bad = []
    if again:
        set_schedule_kept(state()["on"])
    return failed_words(bad)


def set_schedule_kept(live=True):
    """The schedule set from the switch's state, and where it is kept on it."""
    st = state()
    set_schedule(st, live)
    with changing() as (cur, _):
        for k in ("space", "folder"):
            if st.get(k):
                cur[k] = st[k]


def switch(on):
    """The switch itself. fork: (Off lets running work finish) off never stops what is at work: that is stop_run()."""
    if on:
        if state()["on"]:
            return []
        set_schedule_kept()
        back = []
        with changing() as (st, run):
            st["on"] = True
            if not run or run.get("ended") and st["status"] != "limit":  # a run started by hand goes on as it is
                put(st, "limit" if st.get("limit") else "waiting")
            elif run.pop("finishing", None):  # it goes on as a normal run
                put(st, st["status"])
                if not run.get("ended"):
                    run["tell"] = (run.get("tell") or []) + [SWITCHED_ON]
                if st["status"] == "running" and not run.get("wrapped"):
                    back = [x for x in run["pieces"] if x.get("held") == "queued"]  # paused, at a limit: Resume or Start again does it
        return start_queued(back)
    with changing() as (st, run):
        begun = run and not (chat.is_chat(run.get("lead")) and run["lead"]["status"] == "starting")
        if begun and st["status"] in ("running", "paused", "limit"):
            st["on"], st["kept"] = False, now()  # they were just asked: no banner about this run any more
            put(st, st["status"])  # a round looking right now looks again
            st.pop("carryOn", None)
            if not run.get("finishing"):
                run["finishing"] = now()
                if not run.get("ended"):
                    run["tell"] = (run.get("tell") or []) + [SWITCHED_OFF]
            waits = [x for x in run["pieces"] if x["status"] == "queued" and not x.get("held")]
        else:
            begun = False
    if not begun:
        return stop_run()  # none is on, or its lead hasn't started: nothing is at work, and nothing will be
    set_schedule_kept(False)
    if waits:
        halt(waits, only_queued=True)  # one that can't be reached now: the next rounds try again
    return []


def start_queued(xs):
    """The ones taken back while the run was only finishing start again: the ones it couldn't, in words."""
    if not xs:
        return []
    done = each(xs, lambda x: tell_task(x, "start"))
    with changing() as (_, run):
        for x, got in done:
            for p in everyone(run) if run else []:
                if same(p, x) and not isinstance(got, Fail):
                    p.pop("held", None)
                    p.pop("again", None)  # fork: (Four Shepherdr suspicions) started: no longer one to try again
                    p["status"], p["lookedAt"] = "queued" if got.get("queued") else "working", now()
                elif same(p, x) and p.get("held"):  # fork: (Shepherdr fixes, one merge) not reached: tried again (momentum_pass), as after a Resume
                    p["again"] = {"since": now(), "tried": now()}
    return failed_words([(x, e) for x, e in done if isinstance(e, Fail)])


def stop_run():
    """fork: (Off lets running work finish) the person's Stop run: each one at work stopped at once, the run over, the switch off."""
    with changing() as (st, run):
        st["on"] = False  # a limit stays: switching off and on is no way past it
        st.pop("carryOn", None)
        xs = [x for x in everyone(run) if x["status"] != "starting" or cut_off(x, now())] if run and not run.get("ended") else []
        put(st, "off")
        if run and chat.is_chat(run.get("lead")) and run["lead"]["status"] == "starting":
            run["lead"]["status"] = "stopped"  # none was started yet: none will be (chat.start)
    set_schedule_kept(False)
    bad = halt(xs) if xs else []
    with changing() as (st, run):
        if run and not st["on"]:
            run["stoppedBy"] = run.get("stoppedBy") or "paused"
            end_run(st, run)
    return failed_words(bad)


def set_budget(name):
    if name not in BUDGETS:
        raise Fail(f"The budget is one of {', '.join(BUDGETS)}.")
    with changing() as (st, run):
        st["budget"] = name
        if run and not run.get("ended"):
            run["budget"] = name
            if run.get("wrapped") and run["agentHours"] < BUDGETS[name]["hours"]:  # fork: (Shepherdr review) used up no more: it wraps up at this one's end
                run.pop("wrapped")
                run["stoppedBy"] = None if run.get("stoppedBy") == "budget" else run.get("stoppedBy")


def set_away(minutes):
    if minutes not in AWAY:
        raise Fail(f"Away for {', '.join(map(str, AWAY))} minutes.")
    with changing() as (st, _):
        st["awayMinutes"] = minutes
        on = st["on"] and st["status"] != "limit"
    if on:
        set_schedule_kept()


def keep():
    """Keep going, or the banner closed: not asked again until the next absence."""
    with changing() as (st, _):
        st["kept"] = now()


# ---- the lead's own commands ---------------------------------------------------------------------------

def hours_of(run):
    """fork: (Momentum carries work on) a run an answer set off: what is left of the day's hours, where that is less."""
    return min(BUDGETS[run["budget"]]["hours"], run.get("allow", BUDGETS[run["budget"]]["hours"]))


def over_budget(run):
    b = {**BUDGETS[run["budget"]], "hours": hours_of(run)}
    if len(run["pieces"]) >= b["pieces"]:
        return f"this run's budget is {b['pieces']} pieces, and all are used"
    if run["agentHours"] >= b["hours"]:
        return f"this run's budget is {b['hours']} agent-hours, and they are used up"
    return None


def effort_for(kind, effort):
    if kind not in EFFORTS:
        raise Fail("A piece is --kind focus or --kind housekeeper.")
    default, may = EFFORTS[kind]
    if effort and effort not in may:
        raise Fail(f"A {kind} piece runs on {' or '.join(may)} effort, not {effort}.")
    return effort or default


def leads_only():
    if not chat.caller_is_lead():
        raise Fail("Only the agent in the Momentum space leads its run: it starts the pieces and hands in the report.")


def piece(args):
    """Adds and starts one piece of the run, when its rules let it: its record."""
    from .machines import core_name
    effort = effort_for(args.kind, args.effort)
    if args.kind == "focus" and not args.focus:
        raise Fail("Say which focus it is for: --focus <its id in memory.json>.")
    if not args.prompt_file:
        raise Fail("Give its brief: --prompt-file <file>.")
    with open(args.prompt_file) as f:
        prompt = f.read()
    folder = args.folder or os.getcwd()
    slot = secrets.token_hex(4)
    with changing() as (st, run):
        if run and chat.is_chat(run.get("lead")):
            leads_only()
        if st["status"] != "running" or not run:
            raise Fail({"paused": "Momentum is paused: start nothing new.", "off": "Momentum is off: start nothing new.",
                        "limit": "A plan's limit was reached: start nothing new until the person taps Start again. Never use another agent "
                                 "instead. Let what still works finish, then write the report."}.get(st["status"], "No run is on."))
        if run.get("finishing"):
            raise Fail("The person turned Momentum off: start nothing new in this run. Let the ones at work finish, then write the report.")
        why = over_budget(run)
        if why:
            raise Fail(f"Not started: {why}. Let the ones at work finish, then write the report.")
        run["pieces"].append({"task": slot, "title": args.title, "space": args.space_name or args.space, "kind": args.kind, "focus": args.focus or None,
                              "agent": None, "model": args.model or None, "effort": effort, "status": "starting", "hours": 0, "workedMs": 0,
                              "folder": folder, "slot": slot, "askedAt": now()})
        run["pieces"][-1].update(ongoing.may_start(run, getattr(args, "item", None), [x for x in (getattr(args, "gathers", None) or "").split(",") if x]))  # fork: (Momentum carries work on)
        rid = run["id"]

    def record(fields):
        with changing() as (st, run):
            mine = run if run and run["id"] == rid else run_of(rid)  # fork: (Shepherdr review) switched off meanwhile: no longer the current one
            for i, p in enumerate((mine or {}).get("pieces", [])):
                if p.get("slot") == slot:
                    if fields is None:
                        mine["pieces"].pop(i)
                    else:
                        p.update(fields)
                    break
            if mine is run:
                return "finishing" if st["status"] == "running" and run.get("finishing") else st["status"]
            if mine:
                _write(run_path(rid), mine)
            return "off"
    def stop_if(after, x):
        """The person paused or stopped it (or a limit came) while this one was starting: it stops with the rest. Only
        switched off: it counts as at work and finishes, unless it still waits for a free place."""
        if after == "finishing" and x["status"] != "queued" or after not in ("paused", "off", "limit", "finishing"):
            return
        halt([x], only_queued=after in ("limit", "finishing"))
        if after == "off":
            record({"status": "paused"})  # its run is over: halt marks the current one's pieces only
    pick = [*(["--agent", args.agent] if args.agent else []), *(["--model", args.model] if args.model else [])]
    try:
        v = call(args.on, ["add", args.title, "--prompt", prompt, "--folder", folder, "--space", args.space, "--effort", effort, *pick])
    except Fail:
        record(None)
        raise
    ref = v["ref"]
    named = {"task": f"{args.on or core_name()}/{ref}", "machine": args.on, "folder": v["folder"]}
    record(named)  # known by its task from here on: a start cut off half way is found again (momentum_pass)
    me = os.environ.get("HC_TERMINAL_ID")
    try:
        v = call(args.on, ["start", ref, "--folder", v["folder"], "--space", args.space, *(["--parent", me] if me and not args.on else [])])
    except NoAnswer as e:
        late = {**named, "status": "working", "lookedAt": now(), "late": True}  # its agent may be at work: it counts until a look says otherwise
        stop_if(record(late), late)
        raise Fail(f"{ref} was added, but its start gave no answer ({e}). It still counts against the budget: look at the run's file in a few "
                   "minutes before you start it again.")
    except Fail as e:
        record(None)
        raise Fail(f"{ref} was added but couldn't start: {e}")
    last = (v.get("agents") or [{}])[-1]
    argv = last.get("argv") or []
    model = args.model or next((argv[i + 1] for i, w in enumerate(argv[:-1]) if w in ("--model", "-m")), None)
    got = {**named, "folder": v["folder"], "agent": last.get("agent") or args.agent or None, "model": model,
           "status": "queued" if v.get("queued") else "working", "lookedAt": now()}
    stop_if(record(got), got)
    if getattr(args, "item", None):
        ongoing.take_in([run_of(rid)])  # fork: (Momentum carries work on)
    return {**got, "title": args.title, "effort": effort, "kind": args.kind, "left": left_words()}


def left_words():
    run = run_of(state()["run"])
    if not run:
        return ""
    b = {**BUDGETS[run["budget"]], "hours": hours_of(run)}
    n = b["pieces"] - len(run["pieces"])
    return f"{n} more {'piece' if n == 1 else 'pieces'} and {max(0, round(b['hours'] - run['agentHours'], 1)):g} agent-hours left"


def set_page(artifact, report=False):
    """The run's page. report: the lead handed it in (momentum report): its run is over once no piece works any more."""
    def put_in(run):
        if chat.is_chat(run.get("lead")):
            leads_only()
            if report:
                run["lead"]["reportedAt"] = now()
        run["page"] = artifact
    with changing() as (st, run):
        if run:
            put_in(run)
            return
        last = run_of(st.get("lastRun"))  # over already (switched off as the lead wrote it)
        if not last:
            raise Fail("No run is on.")
        put_in(last)
        _write(run_path(last["id"]), last)


# ---- each round (the scheduler, every 15 s) --------------------------------------------------------------

def look(x, at):
    m, _ = where(x)
    if m and at - max(x.get("lookedAt") or 0, x.get("triedAt") or 0) < LOOK_AWAY_MS:
        return None
    return tell_task(x, "show")


def momentum_pass(report=None):
    """Looks at the run: how each piece stands, the time they worked, the budget, a plan's limit, its end."""
    try:
        ongoing.ongoing_pass()  # fork: (Momentum carries work on)
    except Exception as e:  # never in the way of the run
        print(f"{time.strftime('%H:%M:%S')} momentum: ongoing: {e}", flush=True)
    st = state()
    if st.get("carryOn"):
        # fork: (Shepherdr review, part two) not one was reached (a link down for a moment): tried again, or the pause would last the whole absence
        tries = st["carryOn"] if isinstance(st["carryOn"], dict) else {}
        if now() - tries.get("tried", 0) < LOOK_AWAY_MS:
            return
        try:
            carry_on(away=True)
        except Fail as e:
            print(f"{time.strftime('%H:%M:%S')} momentum: {e}", flush=True)
            with changing() as (cur, run):
                since = tries.get("since", now())
                if cur["status"] == "paused" and cur["on"] and run and now() - since < CARRY_ON_MS:
                    cur["carryOn"] = {"since": since, "tried": now()}
        return
    run = run_of(st["run"])
    if st["status"] not in ("running", "limit") or not run or run.get("ended"):
        chat.keep_between()  # fork: (Four Shepherdr suspicions)
        return
    if chat.is_chat(run.get("lead")) and run["lead"]["status"] == "starting":
        try:
            chat.start(run["id"])
        except Fail as e:
            print(f"{time.strftime('%H:%M:%S')} momentum: couldn't start: {e}", flush=True)
        return
    began, at = st["since"], now()
    xs = [x for x in everyone(run) if x["status"] not in ("done", "starting")]
    looks = each(xs, lambda x: look(x, at))
    wrap, hold, retry = [], [], []
    answered = [x for x, v in looks if isinstance(v, dict)]
    with changing() as (st, run):
        if st["since"] != began or not run:
            return  # the person tapped something meanwhile: the next round looks again
        for x, v in looks:
            p = next((p for p in everyone(run) if same(p, x)), None)
            if p is None or v is None:
                continue
            if isinstance(v, Fail):
                p["triedAt"] = at  # fork: (Shepherdr review) each try can take CALL_S, and the scheduler's round waits for it
                if str(v).startswith("No task"):
                    p["status"] = "done"  # removed by the person
                continue
            # fork: (Shepherdr review) still To do: nothing starts it by itself any more (queues.not_started_words)
            if v.get("state") == "todo" and p is not run.get("lead"):
                if p.get("held"):
                    pass  # taken back by halt(): it stays as it was marked
                elif not p.get("late"):
                    p["status"] = "stopped"  # the person took it back
                elif at - (p.get("askedAt") or 0) > STARTED_MS:
                    run["pieces"].remove(p)  # its start never came through: its place is free again
                continue
            p.pop("late", None)
            was, p["status"] = p["status"], status_in(v)
            if v.get("terminal"):
                p["terminal"] = v["terminal"]
            if p is run.get("lead"):
                p.pop("asks", None)
                if v.get("asks"):
                    p["asks"] = v["asks"]  # its start screen waits for the person: no quiet counts
            if p is not run.get("lead") and was == "working":
                p["workedMs"] = p.get("workedMs", 0) + max(0, min(at - (p.get("lookedAt") or at), MOST_BETWEEN_MS))
                p["hours"] = round(p["workedMs"] / 3600000, 2)
            p["lookedAt"] = at
            if p["status"] == "limit" and st["status"] != "limit":
                why = str(v.get("stopped_why") or "")
                st["limit"] = {"title": p["title"], "at": at, "why": why, "plan": v.get("stopped_by") == "limit", "agent": p.get("agent")}
                put(st, "limit")
                run["stoppedBy"] = "limit"
            if p is run.get("lead") and not run.get("page") and v.get("proof"):
                run["page"] = v["proof"].get("id") if isinstance(v["proof"], dict) else v["proof"]
            if p["status"] in ("ready", "done") and v.get("summary"):
                p["note"] = v["summary"]  # what came of it: the memory page shows it on its focus
            if was != p["status"] and chat.is_chat(run.get("lead")) and chat.far_news(p):
                run["tell"] = (run.get("tell") or []) + [chat.far_news(p)]
        run["agentHours"] = round(sum(p.get("workedMs", 0) for p in run["pieces"]) / 3600000, 2)
        if run["agentHours"] >= hours_of(run) and not run.get("wrapped"):
            run["wrapped"] = at
            run["stoppedBy"] = run["stoppedBy"] or "budget"
            wrap = [p for p in run["pieces"] if p["status"] == "working"]
        for p in [p for p in run["pieces"] if p["status"] == "starting"]:  # fork: (Shepherdr review) its command was cut off
            p.setdefault("askedAt", at)
            if cut_off(p, at):
                p.update(status="working", lookedAt=at, late=True)  # the next look tells
            elif at - p["askedAt"] > STARTED_MS:
                run["pieces"].remove(p)  # not even its task was there
        # fork: (Four Shepherdr suspicions) paused ones a Resume couldn't reach: once a minute, for as long as a whole run is tried
        for p in [p for p in everyone(run) if p.get("again")]:
            # fork: (Shepherdr fixes, one merge) or it asks them something by now (a chat that was stopped reads "needs" too)
            if p["status"] in ("working", "ready", "done") or (p["status"] == "needs" and not chat.is_chat(p)):
                p.pop("again")  # the person took it up in its own chat
                p.pop("held", None)
            elif st["status"] != "running" or run.get("wrapped") or at - p["again"]["since"] > CARRY_ON_MS:
                p.pop("again")
            elif run.get("finishing") and p.get("held") == "queued":
                p.pop("again")  # switched off meanwhile: one that never began starts no more
            elif at - p["again"]["tried"] >= LOOK_AWAY_MS and any(same(p, x) for x in answered):
                p["again"]["tried"] = at
                retry.append(dict(p))
        if st["status"] == "limit" or run.get("wrapped"):  # or its hours are used: one still queued starts no more
            hold = [p for p in run["pieces"] if p["status"] == "queued" and not p.get("held")]
        if run.get("finishing"):  # fork: (Off lets running work finish) nor does one once the switch is off
            hold = [p for p in run["pieces"] if p["status"] == "queued" and not p.get("held")]
        # over: the lead has handed in (or stopped) and no piece is at work or about to be
        busy = [p for p in run["pieces"] if p["status"] in ("working", "starting") or (p["status"] == "queued" and not p.get("held"))]
        busy += [p for p in everyone(run) if p.get("again")]  # fork: (Four Shepherdr suspicions) still being tried: not over yet
        lead = (run.get("lead") or {}).get("status")
        # a lead that only waits (its turn ended as its last piece did) still has its report to write: given a while
        if busy or lead != "needs" or run["lead"].get("asks"):
            run.pop("quietSince", None)
        elif not run.get("quietSince"):
            run["quietSince"] = at
        # a chat that ended while its run has pieces: their news starts it again (news.py not_typed); given a while
        if lead != "stopped" or not chat.is_chat(run.get("lead")) or not run["pieces"]:
            run.pop("goneSince", None)
        elif not run.get("goneSince"):
            run["goneSince"] = at
        # fork: (Off lets running work finish) switched off before it started a piece, and told so: there is no report to wait for
        quiet = OFF_QUIET_MS if run.get("finishing") and not run["pieces"] and not run.get("tell") else ongoing.quiet_ms(run, QUIET_MS)
        back = lead == "stopped" and run.get("goneSince") and at - run["goneSince"] <= chat.GONE_MS
        if not busy and not back and (lead in ("ready", "done", "stopped", "paused", "limit") or at - run.get("quietSince", at) > quiet):
            if run["lead"]["status"] == "stopped":
                run["error"] = next((str(v.get("stopped_why")) for x, v in looks if same(x, run["lead"]) and isinstance(v, dict) and v.get("stopped_why")), "its agent stopped")
            end_run(st, run)
        tell, lead_x = list(run.get("tell") or []), run.get("lead")
        if run.get("ended"):
            run.pop("tell", None)
    if hold:
        halt(hold, only_queued=True)
    if retry:
        try_again(run["id"], retry)
    if tell and not (run_of(run["id"]) or {}).get("ended"):
        tell_lead(run["id"], lead_x, tell)
    for x, e in each(wrap, lambda x: tell_task(x, "reply", WRAP_UP, "--auto")):
        if isinstance(e, Fail):
            print(f"{time.strftime('%H:%M:%S')} momentum: {x['title']}: {e}", flush=True)


def tell_lead(rid, lead, lines):
    """Other machines' pieces' news to the lead, as news.py tells it of the ones here: only while it is idle, else next time."""
    from .news import news_send
    if lead.get("status") == "limit":
        return  # fork: (Off lets running work finish) nothing is sent to an agent its provider refuses: after Start again
    if chat.is_chat(lead):
        k = chat.terminal(lead)
        sent = bool(k) and news_send(k["address"], "\n".join(lines))
    else:  # an old run's lead is a task
        try:
            sent = bool(tell_task(lead, "reply", "\n".join(lines), "--auto"))
        except Fail:
            sent = False
    if sent:
        with changing() as (_, run):
            if run and run["id"] == rid:
                run["tell"] = (run.get("tell") or [])[len(lines):]
                if not run["tell"]:
                    run.pop("tell")


# ---- the command ------------------------------------------------------------------------------------------

PERSON = {"on", "off", "stop", "run-now", "pause", "resume", "start-again", "budget", "away", "keep", "keep-going", "answer"}


def shown():
    st = state()
    return {"state": st, "run": run_of(st["run"])}


def cmd_momentum(args):
    from .output import say
    what = args.what
    if what in PERSON:
        not_an_agent("Only the person answers Momentum's questions, never an agent." if what == "answer" else  # fork: (Momentum carries work on)
                     "Only the person changes Momentum's switch, never an agent.")
    if what == "piece":
        if not args.title or not args.space:
            raise Fail("momentum piece \"<title>\" --kind focus|housekeeper --folder <folder> --space <space id> --prompt-file <brief>")
        v = piece(args)
        return say(args, v, f"\"{v['title']}\" {'is queued' if v['status'] == 'queued' else 'started'} ({v['task']}, {v['effort']} effort). {v['left']}.")
    if what in ongoing.LEAD or what in ("ongoing", "keep-going", "answer"):  # fork: (Momentum carries work on)
        return say(args, *ongoing.cmd(args))
    if what == "page":
        if not args.title:
            raise Fail("momentum page <artifact id>")
        set_page(args.title)
        return say(args, shown(), "Its report page is kept.")
    if what == "report":
        if not args.title:
            raise Fail("momentum report <artifact id>")
        set_page(args.title, report=True)
        return say(args, shown(), "Handed in. End your turn with two or three lines for the person: what is ready and what to look at first.")
    failed = []
    if what in ("on", "off"):
        failed = switch(what == "on")
    elif what == "stop":
        failed = stop_run()
    elif what == "run-now":
        failed = run_now()
    elif what == "pause":
        failed = pause()
    elif what in ("resume", "start-again"):
        failed = carry_on(again=what == "start-again")
    elif what == "budget":
        set_budget(args.title)
    elif what == "away":
        set_away(int(args.title) if str(args.title or "").isdigit() else 0)
    elif what == "keep":
        keep()
    v = {**shown(), **({"failed": failed} if failed else {})}
    rest = " The switch is off: what is at work finishes, nothing new starts." if what == "off" and v["state"]["status"] == "running" else ""
    say(args, v, f"Momentum: {v['state']['status']}.{rest}" + "".join(f"\n{x['title']}: {x['why']}" for x in failed))

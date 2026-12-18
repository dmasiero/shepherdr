"""fork: (Momentum switch and runs) Momentum: one switch. While it is on, a run starts once the person has been away
(away.py; 30 minutes unless they picked another), off means never.

A run is a lead task, started by a schedule the switch owns (its record has "momentum": true: kept out of the Scheduled
list, changed only by the switch), and the pieces of work the lead starts with "shepherdr-task momentum piece". That
one command is where the rules hold, so the lead can't step over them: the budget, the effort of each kind, and nothing
new while paused, off or stopped at a plan's limit.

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
NAME = "Momentum"
LOOK_AWAY_MS = 60 * 1000       # how often a piece on another machine is looked at
MOST_BETWEEN_MS = 2 * 60 * 1000  # a longer gap between two looks (asleep, restarted) counts as this much work at most
QUIET_MS = 30 * 60 * 1000      # nothing at work and a lead that only waits: the run is over after this
CALL_S = 90
PROVIDER_STOPS = ("Rate limited", "Signed out", "Provider refused it")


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
        raise Fail(f"{machine or 'shepherdr-task'} didn't answer.")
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
    """Every space as the app lists them now, other machines' too: [{id, name, folder, machine or None}]. The app's own
    list (the shared "shepherdr" document, service/spaces.ts), read as a file; launch.core_spaces reads the older
    "herdr-app" one, which misses the spaces made since."""
    from .base import SESSION
    from .launch import core_spaces
    path = os.path.join(os.environ.get("XDG_STATE_HOME") or os.path.join(os.path.expanduser("~"), ".local", "state"), "herdr-core", SESSION, "docs.json")
    own = (((_read(path) or {}).get("shepherdr") or {}).get("value") or {}).get("spaces") or core_spaces()
    return [x for x in own if isinstance(x, dict) and x.get("id") and x.get("folder")]


def home_space(st):
    """(space id, folder) its lead works in: the one it had, else the space on Shepherdr's own checkout (the lead's tools
    and journal are Shepherdr's), else the first space on a git repository. Never the home folder: Claude Code asks
    about trust there at every start, and nobody is there to answer."""
    from .launch import _at_home
    spaces = [x for x in all_spaces() if not x.get("machine") and not _at_home(x["folder"]) and os.path.isdir(os.path.expanduser(x["folder"]))]
    full = lambda x, *p: os.path.join(os.path.expanduser(x["folder"]), *p)  # noqa: E731
    kept = [x for x in spaces if x["id"] == st.get("space")]
    own = [x for x in spaces if os.path.isdir(full(x, "mods", "tasks", "bin", "shepherdr_task"))]
    repos = [x for x in spaces if os.path.exists(full(x, ".git"))]
    for x in kept + own + repos:
        return x["id"], os.path.expanduser(x["folder"])
    raise Fail("Momentum needs a space on a git repository to work from. Make one, then try again.")


def set_schedule(st, live, make=False):
    """Its schedule as the switch says: there and counting from now, or not firing. live False with none there: nothing,
    or with `make` (Run now, the switch off) one that never fires by itself."""
    from .automations import away_set, next_run, parse_when
    from .scheduler import ensure_scheduler
    from .store import locate, Store
    make = make or live
    if not make and not st.get("folder"):
        return
    if make:
        st["space"], st["folder"] = home_space(st)
    with Store(locate(st["folder"])) as s:
        autos = s.data.setdefault("automations", [])
        a = next((a for a in autos if a.get("momentum")), None)
        if a is None:
            if not make:
                return
            a = {"id": s.data.get("auto_next", 1), "title": NAME, "prompt": "", "created": now(), "momentum": True,
                 "mode": "worktree" if s.loc["kind"] == "repo" else "here", "runs": []}
            s.data["auto_next"] = a["id"] + 1
            autos.append(a)
        a["paused"] = not live
        if make:
            a["space"] = st["space"]
            a.pop("space_paused", None)
            a.pop("last_error", None)
            a["every"], a["on"] = parse_when(f"when I've been away {st['awayMinutes']} minutes")
            a["next_run"] = next_run(a["every"], now())
            away_set(a)
        s.dirty = True
    if make:
        ensure_scheduler(quiet=True)


def cant_run(st):
    """Why Run now starts nothing, in words, or None. (Running already is no refusal: there is simply no second run.)"""
    if st.get("limit") or st["status"] == "limit":
        what = "A plan's limit was reached" if (st.get("limit") or {}).get("plan", True) else "A provider refused a task"
        return f"{what}: nothing new starts until you tap Start again."
    if st["status"] == "paused":
        return "Momentum is paused: Resume carries its run on."
    return None


def before_fire(why):
    """The schedule wants a run (automations.automations_pass, its folder's list open), or the person does (RUN_NOW): the
    new run's id, or None when none starts now. Paused: this absence carries the paused ones on instead (momentum_pass,
    with no list open). The one place a run begins, under the lock: two taps at once start one."""
    if why == RUN_NOW and os.environ.get("SHEPHERDR_BROWSER_TASK"):
        raise Fail("Only the person starts a Momentum run, never an agent.")
    with changing() as (st, run):
        if why == RUN_NOW:
            no = cant_run(st)
            if no:
                raise Fail(no)
            if st["status"] == "running":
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
        rid = time.strftime("%Y%m%d-%H%M%S", time.localtime(now() / 1000)) + "-" + secrets.token_hex(2)
        away = why == "away"
        st["run"] = rid
        put(st, "running")
        if away:
            st["awayAt"] = now()
        else:
            st.pop("awayAt", None)
        _write(run_path(rid), {"id": rid, "started": now(), "ended": None, "why": "away" if away else "manual", "budget": st["budget"],
                               "pieces": [], "agentHours": 0, "stoppedBy": None, "page": None})
        return rid


def fired(rid, ref, folder, error=None):
    """The run's lead, or why it couldn't start (the run is over then)."""
    from .machines import core_name
    here = core_name()
    with changing() as (st, run):
        if not run or run["id"] != rid:
            return
        run["lead"] = {"task": f"{here}/{ref}", "folder": folder, "title": NAME, "status": "stopped" if error else "working"}
        if error:
            run["error"] = str(error)
            end_run(st, run)


def fire_run(s, a, why, brief=None):
    """The switch's schedule fires (its folder's list open in s): a new run's lead task, or None when none starts now."""
    from .automations import fire
    from .momentum_brief import lead_brief
    rid = before_fire(why)
    if not rid:
        return None
    try:
        a["prompt"] = lead_brief(rid, run_of(rid)["budget"])
        t = fire(s, a, why, BY_HAND if why == RUN_NOW else brief)
    except Exception as e:  # never a run that says it is running with nobody in it
        with changing() as (st, run):
            if run and run["id"] == rid:
                run["error"] = str(e)
                end_run(st, run)
        raise
    fired(rid, s.ref(t), s.loc["folder"], (a.get("last_error") or {}).get("message"))
    return t


# ---- what the person taps ---------------------------------------------------------------------------

def run_now():
    """The person's Run now: one run at once, as an absence starts it (fire_run). The switch stays as it is."""
    from .machines import core_name
    from .store import locate, Store
    st = state()
    no = cant_run(st)
    if no:
        raise Fail(no)
    if st["status"] == "running":
        return []
    set_schedule_kept(st["on"], make=True)
    with Store(locate(state()["folder"])) as s:
        a = next(a for a in s.data["automations"] if a.get("momentum"))
        t = fire_run(s, a, RUN_NOW)
        if t is None:
            return []  # another tap was first
        lead = {"task": f"{core_name()}/{s.ref(t)}", "folder": s.loc["folder"], "title": NAME}
        error = (a.get("last_error") or {}).get("message")
    if error:
        raise Fail(f"Momentum couldn't start: {error}")
    st = state()
    if st["status"] in ("paused", "off") or ((run_of(st["run"]) or {}).get("lead") or {}).get("task") != lead["task"]:
        return failed_words(halt([lead]))  # paused or switched off while it was starting: it stops too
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


def pause():
    with changing() as (st, run):
        if st["status"] != "running" or not run:
            raise Fail("Momentum isn't running anything now.")
        put(st, "paused")
        run["stoppedBy"] = "paused"
        xs = [x for x in everyone(run) if x["status"] != "starting"]  # one just starting is stopped by piece()
    return failed_words(halt(xs))


def carry_on(away=False, again=False):
    """Resume (the person's, or their next absence's), and after a plan's limit their Start again."""
    with changing() as (st, run):
        st.pop("carryOn", None)
        if not (st["status"] == "limit" or st.get("limit") if again else st["status"] == "paused") or (away and not st["on"]):
            raise Fail("There is nothing to start again." if again else "Momentum isn't paused.")
        xs = [x for x in everyone(run) if x.get("held") or (again and x.get("status") == "limit")] if run else []
        if not xs:  # nothing was cut short: the next absence, or Run now, starts a new run
            st.pop("limit", None)
            if run and any(x.get("status") in ("working", "needs") for x in everyone(run)) and not run.get("ended"):
                put(st, "running")
                run["stoppedBy"] = None
            else:
                put(st, "waiting" if st["on"] else "off")
                if run:
                    end_run(st, run)
    if xs:
        done = each(xs, lambda x: tell_task(x, "start") if x.get("held") == "queued" else tell_task(x, "reply", CARRY_ON))
        bad = [(x, e) for x, e in done if isinstance(e, Fail)]
        if len(bad) == len(xs):
            raise Fail(f"Couldn't carry on: {bad[0][1]}")
        with changing() as (st, run):
            if st["status"] not in ("limit", "paused") or not run:
                return failed_words(bad)  # switched off meanwhile
            for x, got in done:
                for p in everyone(run):
                    if same(p, x) and not isinstance(got, Fail):
                        p.pop("held", None)
                        p["status"], p["lookedAt"] = "working", now()
            run["ended"], run["stoppedBy"] = None, None
            st.pop("limit", None)
            put(st, "running")
            if away:
                st["awayAt"] = now()
    else:
        bad = []
    if again:
        set_schedule_kept(state()["on"], make=True)
    return failed_words(bad)


def set_schedule_kept(live=True, make=False):
    """The schedule set from the switch's state, and where it is kept on it."""
    st = state()
    set_schedule(st, live, make)
    with changing() as (cur, _):
        for k in ("space", "folder"):
            if st.get(k):
                cur[k] = st[k]


def switch(on):
    if on:
        if state()["on"]:
            return []
        set_schedule_kept()
        with changing() as (st, run):
            st["on"] = True
            if not run or run.get("ended") and st["status"] != "limit":  # a run started by hand goes on as it is
                put(st, "limit" if st.get("limit") else "waiting")
        return []
    with changing() as (st, run):
        st["on"] = False  # a limit stays: switching off and on is no way past it
        st.pop("carryOn", None)
        xs = [x for x in everyone(run) if x["status"] != "starting"] if run and not run.get("ended") else []
        put(st, "off")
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

def over_budget(run):
    b = BUDGETS[run["budget"]]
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
        if st["status"] != "running" or not run:
            raise Fail({"paused": "Momentum is paused: start nothing new.", "off": "Momentum is off: start nothing new.",
                        "limit": "A plan's limit was reached: start nothing new until the person taps Start again. Never use another agent "
                                 "instead. Let what still works finish, then write the report."}.get(st["status"], "No run is on."))
        why = over_budget(run)
        if why:
            raise Fail(f"Not started: {why}. Let the ones at work finish, then write the report.")
        run["pieces"].append({"task": slot, "title": args.title, "space": args.space_name or args.space, "kind": args.kind, "focus": args.focus or None,
                              "agent": None, "model": args.model or None, "effort": effort, "status": "starting", "hours": 0, "workedMs": 0,
                              "folder": folder})
        rid = run["id"]

    def record(fields):
        with changing() as (_, run):
            if run and run["id"] == rid:
                for i, p in enumerate(run["pieces"]):
                    if p["task"] == slot:
                        if fields is None:
                            run["pieces"].pop(i)
                        else:
                            p.update(fields)
                        return state()["status"]
        return None
    pick = [*(["--agent", args.agent] if args.agent else []), *(["--model", args.model] if args.model else [])]
    try:
        v = call(args.on, ["add", args.title, "--prompt", prompt, "--folder", folder, "--space", args.space, "--effort", effort, *pick])
    except Fail:
        record(None)
        raise
    ref = v["ref"]
    me = os.environ.get("HC_TERMINAL_ID")
    try:
        v = call(args.on, ["start", ref, "--folder", v["folder"], "--space", args.space, *(["--parent", me] if me and not args.on else [])])
    except Fail as e:
        record(None)
        raise Fail(f"{ref} was added but couldn't start: {e}")
    last = (v.get("agents") or [{}])[-1]
    argv = last.get("argv") or []
    model = args.model or next((argv[i + 1] for i, w in enumerate(argv[:-1]) if w in ("--model", "-m")), None)
    got = {"task": f"{args.on or core_name()}/{ref}", "machine": args.on, "folder": v["folder"], "agent": last.get("agent") or args.agent or None, "model": model,
           "status": "queued" if v.get("queued") else "working", "lookedAt": now()}
    after = record(got)
    if after in ("paused", "off", "limit"):
        # the person paused it (or a limit came) while this one was starting: it stops with the rest
        with changing() as (_, run):
            mine = [p for p in (run or {"pieces": []})["pieces"] if p["task"] == got["task"]]
        halt(mine or [got], only_queued=after == "limit")
    return {**got, "title": args.title, "effort": effort, "kind": args.kind, "left": left_words()}


def left_words():
    run = run_of(state()["run"])
    if not run:
        return ""
    b = BUDGETS[run["budget"]]
    n = b["pieces"] - len(run["pieces"])
    return f"{n} more {'piece' if n == 1 else 'pieces'} and {max(0, round(b['hours'] - run['agentHours'], 1)):g} agent-hours left"


def set_page(artifact):
    with changing() as (st, run):
        if run:
            run["page"] = artifact
            return
        last = run_of(st.get("lastRun"))  # over already (switched off as the lead wrote it)
        if not last:
            raise Fail("No run is on.")
        last["page"] = artifact
        _write(run_path(last["id"]), last)


# ---- each round (the scheduler, every 15 s) --------------------------------------------------------------

def look(x, at):
    m, _ = where(x)
    if m and at - (x.get("lookedAt") or 0) < LOOK_AWAY_MS:
        return None
    return tell_task(x, "show")


def momentum_pass(report=None):
    """Looks at the run: how each piece stands, the time they worked, the budget, a plan's limit, its end."""
    st = state()
    if st.get("carryOn"):
        try:
            carry_on(away=True)
        except Fail as e:
            print(f"{time.strftime('%H:%M:%S')} momentum: {e}", flush=True)
        return
    run = run_of(st["run"])
    if st["status"] not in ("running", "limit") or not run or run.get("ended"):
        return
    began, at = st["since"], now()
    xs = [x for x in everyone(run) if x["status"] not in ("done", "starting")]
    looks = each(xs, lambda x: look(x, at))
    wrap, hold = [], []
    with changing() as (st, run):
        if st["since"] != began or not run:
            return  # the person tapped something meanwhile: the next round looks again
        for x, v in looks:
            p = next((p for p in everyone(run) if same(p, x)), None)
            if p is None or v is None:
                continue
            if isinstance(v, Fail):
                if str(v).startswith("No task"):
                    p["status"] = "done"  # removed by the person
                continue
            was, p["status"] = p["status"], status_in(v)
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
        run["agentHours"] = round(sum(p.get("workedMs", 0) for p in run["pieces"]) / 3600000, 2)
        if run["agentHours"] >= BUDGETS[run["budget"]]["hours"] and not run.get("wrapped"):
            run["wrapped"] = at
            run["stoppedBy"] = run["stoppedBy"] or "budget"
            wrap = [p for p in run["pieces"] if p["status"] == "working"]
        if st["status"] == "limit":
            hold = [p for p in run["pieces"] if p["status"] == "queued" and not p.get("held")]
        # over: the lead has handed in (or stopped) and no piece is at work or about to be
        busy = [p for p in run["pieces"] if p["status"] in ("working", "starting") or (p["status"] == "queued" and not p.get("held"))]
        lead = (run.get("lead") or {}).get("status")
        # a lead that only waits (its turn ended as its last piece did) still has its report to write: given a while
        if busy or lead != "needs":
            run.pop("quietSince", None)
        elif not run.get("quietSince"):
            run["quietSince"] = at
        if not busy and (lead in ("ready", "done", "stopped", "paused", "limit") or at - run.get("quietSince", at) > QUIET_MS):
            if run["lead"]["status"] == "stopped":
                run["error"] = next((str(v.get("stopped_why")) for x, v in looks if same(x, run["lead"]) and isinstance(v, dict) and v.get("stopped_why")), "its agent stopped")
            end_run(st, run)
    if hold:
        halt(hold, only_queued=True)
    for x, e in each(wrap, lambda x: tell_task(x, "reply", WRAP_UP, "--auto")):
        if isinstance(e, Fail):
            print(f"{time.strftime('%H:%M:%S')} momentum: {x['title']}: {e}", flush=True)


# ---- the command ------------------------------------------------------------------------------------------

PERSON = {"on", "off", "run-now", "pause", "resume", "start-again", "budget", "away", "keep"}


def shown():
    st = state()
    return {"state": st, "run": run_of(st["run"])}


def cmd_momentum(args):
    from .output import say
    what = args.what
    if what in PERSON and os.environ.get("SHEPHERDR_BROWSER_TASK"):
        raise Fail("Only the person changes Momentum's switch, never an agent.")
    if what == "piece":
        if not args.title or not args.space:
            raise Fail("momentum piece \"<title>\" --kind focus|housekeeper --folder <folder> --space <space id> --prompt-file <brief>")
        v = piece(args)
        return say(args, v, f"\"{v['title']}\" {'is queued' if v['status'] == 'queued' else 'started'} ({v['task']}, {v['effort']} effort). {v['left']}.")
    if what == "page":
        if not args.title:
            raise Fail("momentum page <artifact id>")
        set_page(args.title)
        return say(args, shown(), "Its report page is kept.")
    failed = []
    if what in ("on", "off"):
        failed = switch(what == "on")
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
    say(args, v, f"Momentum: {v['state']['status']}." + "".join(f"\n{x['title']}: {x['why']}" for x in failed))

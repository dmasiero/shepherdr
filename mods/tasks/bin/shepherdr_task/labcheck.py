"""fork: the lab check (scripts/lab-check, docs/develop.md), as Shepherdr's GitHub news reads it: a commit status, not a
workflow run, its log on the machine that ran it."""

import json
import os
import re
import secrets

from .base import hc_json, now, run, STORE
from .github import gh
from .scheduler import SCHEDULER
from .settings import machine_name

CONTEXT = "lab check"   # scripts/lab-check's name on GitHub
TAIL = 3000
CANT_START = "Its checks can't start: "   # on a Ready task's card, then why
FEW_RUNS = 5   # the timer's runs in a row that failed (about 10 minutes) before it's trouble: GitHub or the network may blink
TOLD = os.path.join(STORE, ".lab-check.json")
UNIT = "shepherdr-lab-check"   # its timer's name (scripts/lab-check)
ALERT_TITLE = "The lab check doesn't run"

STATUSES = """query($owner: String!, $name: String!, $base: String!) { repository(owner: $owner, name: $name) {
  ref(qualifiedName: $base) { target { ... on Commit { history(first: 50) { nodes { oid
    status { contexts { context state } } } } } } } } }"""

# a lab error is no verdict on the commit: still to come, never red
AS_RUN = {"SUCCESS": ("completed", "success"), "FAILURE": ("completed", "failure"), "ERROR": ("queued", ""),
          "PENDING": ("in_progress", ""), "EXPECTED": ("queued", "")}


def base_runs(repo, base):
    """A base branch's lab checks on its newest commits, as `gh run list`'s rows; [] when it has none or GitHub didn't say."""
    owner, _, name = repo.partition("/")
    ok, out, _ = gh("api", "graphql", "-f", f"query={STATUSES}", "-f", f"owner={owner}", "-f", f"name={name}",
                    "-f", f"base=refs/heads/{base}")
    try:
        commits = json.loads(out)["data"]["repository"]["ref"]["target"]["history"]["nodes"] if ok else []
        rows = [(c["oid"], x["state"]) for c in commits for x in (c.get("status") or {}).get("contexts") or []
                if x["context"] == CONTEXT]
    except (ValueError, TypeError, KeyError):
        return []
    return [{"headSha": sha, "status": AS_RUN[state][0], "conclusion": AS_RUN[state][1], "workflowName": CONTEXT,
             "url": f"https://github.com/{repo}/commit/{sha}"} for sha, state in rows if state in AS_RUN]


def home():
    return os.environ.get("LAB_CHECK_HOME") or os.path.join(
        os.environ.get("XDG_STATE_HOME") or os.path.expanduser("~/.local/state"), "shepherdr-lab-check")


def trouble(repo=None):
    """Why this machine's checker itself can't work (scripts/lab-check's note()): {why, since, repo}; None when it does, isn't
    on here, or checks another repo than the one asked about."""
    try:
        with open(os.path.join(home(), "health.json")) as f:
            h = json.load(f)
        if not h.get("why") or h["failed"] < FEW_RUNS or (repo and repo.lower() != h["repo"].lower()):
            return None
        return {"why": str(h["why"]), "since": h["since"], "repo": h["repo"]}
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return None


def tell_pass(report):
    """An alert from the scheduler's terminal once the checker can't work: once until it has worked again, which takes
    the alert off."""
    bad = trouble()
    try:
        with open(TOLD) as f:
            told = json.load(f)
    except (OSError, ValueError):
        told = None
    if (told or {}).get("since") == (bad or {}).get("since"):
        return
    k = hc_json("get", SCHEDULER)
    if not k or k.get("state") != "live":
        return
    if not bad:
        try:
            held = json.loads((k.get("labels") or {}).get("shepherdr.alert") or "null")
        except ValueError:
            held = None
        if isinstance(held, dict) and held.get("id") == told.get("id"):
            run(["hc", "label", SCHEDULER, "shepherdr.alert="])
        os.remove(TOLD)
        return
    # a tool that moved is found again by switching it on once more; for the rest its log says what to do
    fix = f"In the {bad['repo'].split('/')[-1]} repo: scripts/lab-check on" if "missing" in bad["why"] else f"Its log: journalctl --user -u {UNIT}"
    alert = {"id": secrets.token_hex(4), "at": now(), "title": ALERT_TITLE,
             "body": f"{bad['why'][:120]}. Pull requests get no check until it works again. {fix}",
             "about": True, "task": machine_name() or "This computer"}
    if run(["hc", "label", SCHEDULER, "shepherdr.alert=" + json.dumps(alert, ensure_ascii=False, separators=(",", ":"))]).returncode == 0:
        report["lab_check"] = bad["why"]
        tmp = f"{TOLD}.{os.getpid()}.tmp"
        with open(tmp, "w") as f:
            json.dump({"since": bad["since"], "id": alert["id"]}, f)
        os.replace(tmp, TOLD)


def lines_for(sha):
    """What this machine knows of the commit's lab check that isn't a pass, for its agent: whose trouble it is, and the
    end of its log. None when it ran elsewhere."""
    if not re.fullmatch(r"[0-9a-f]{40}", sha or ""):
        return None
    try:
        with open(os.path.join(home(), "results", f"{sha}.json")) as f:
            r = json.load(f)
        if r.get("state") == "error":
            return [f"  {r.get('text')}. Nothing to fix in the code: it is tried again by itself up to 3 times; "
                    "`scripts/lab-check run --pr <number>` tries it now."]
        if r.get("state") != "failure":
            return None
        log = os.path.join(home(), "logs", f"{sha}.log")
        with open(log, errors="replace") as f:
            text = f.read()
    except (OSError, ValueError, AttributeError):
        return None
    return [f"  Its log: {log}", f"  The end of it:\n{text[-TAIL:]}"]

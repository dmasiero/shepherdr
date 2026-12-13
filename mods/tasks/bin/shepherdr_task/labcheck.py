"""fork: the lab check (scripts/lab-check, docs/develop.md), as Shepherdr's GitHub news reads it: a commit status, not a
workflow run, its log on the machine that ran it."""

import json
import os
import re

from .github import gh

CONTEXT = "lab check"   # scripts/lab-check's name on GitHub
TAIL = 3000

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

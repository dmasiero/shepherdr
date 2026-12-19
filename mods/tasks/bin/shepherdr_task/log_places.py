"""fork: (Shepherdr rests when idle) How far each agent's session log was read, kept from one tick to the next.

Whether an agent still has work of its own running is read off its whole log (agents.background_jobs()): the first look
reads it from its start, the next ones only what was added. The scheduler stays running and remembers; a tick is a new
process every 15 s, so each one read every running and ready task's log whole again (180 MB on Doug's machine: most of
the tick's processor time, and 350 MB of memory). The tick now leaves here what it learned, and the next one goes on
from there. Nothing is looked at less often: a log's new lines are read by every tick, as before.

A kept place counts only when it is surely that log's: the same file (inode), at least as long, the same bytes just before
the place, and read by this very version of the reader. Else the log is read from its start, as without it."""

import hashlib
import json
import os

from .base import now, STORE

PLACES = os.path.join(STORE, ".log-places")  # no .json: never taken for a task list
BEFORE = 4096                  # how many bytes before a place must be the same
KEEP_MS = 7 * 86400000         # a log no tick read for this long is forgotten
BIGGEST = 2 * 1048576          # one log's record bigger than this isn't kept (it is read whole again)

_read = {"sig": None, "logs": {}}  # the file as last read here, and its stat


def reader_version(source):
    """What a record must have been read by: the reader's own code."""
    return hashlib.sha1(source.encode("utf-8")).hexdigest()


def _kept():
    try:
        st = os.stat(PLACES)
        if st.st_uid != os.geteuid():
            return {}
        sig = (st.st_ino, st.st_mtime_ns, st.st_size)
        if sig != _read["sig"]:
            with open(PLACES, encoding="utf-8") as f:
                d = json.load(f)
            _read["sig"], _read["logs"] = sig, {k: r for k, r in d.items() if isinstance(r, dict)} if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}
    return _read["logs"]


def mark(log, offset):
    """The bytes just before a place, as one word; None when the log can't be read. Taken as the log is read: at the
    tick's end it could be another log's, written over this one meanwhile."""
    try:
        with open(log, "rb") as f:
            f.seek(max(0, offset - BEFORE))
            return hashlib.sha1(f.read(min(offset, BEFORE))).hexdigest()
    except OSError:
        return None


def _plain(seen):
    """A reading as JSON keeps it: its tuples (open's calls) come back as lists."""
    return dict(seen, open={k: list(v) for k, v in (seen.get("open") or {}).items()})


def recall(log, st, version):
    """What an earlier tick learned of this log (background_jobs()'s own record, a copy), or None. st: its stat now."""
    r = _kept().get(log)
    try:
        if not version or r["version"] != version:
            return None
        seen = json.loads(r["seen"])
        if seen["ino"] != st.st_ino or st.st_size < seen["offset"] or not seen["mark"] or mark(log, seen["offset"]) != seen["mark"]:
            return None
        seen["open"] = {k: tuple(v) for k, v in seen["open"].items()}
        return seen
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return None


def keep(cache, version):
    """Leaves what this tick learned ({log: record}) for the next one. Writes only when a log grew; only the tick calls
    it, one at a time (its lock)."""
    if not version:
        return False
    old, at = _kept(), now()
    new = {}
    for log, seen in cache.items():
        try:
            text = json.dumps(_plain(seen), separators=(",", ":"))
            r = old.get(log)
            if r and r.get("seen") == text and r.get("version") == version:
                new[log] = r
                continue
            # only what comes back exactly as it was (a key that isn't text wouldn't)
            if seen.get("cut") or not seen.get("mark") or len(text) > BIGGEST or json.loads(text) != _plain(seen):
                continue
            new[log] = {"version": version, "at": at, "seen": text}
        except (OSError, ValueError, TypeError):
            continue
    if all(old.get(log) is r for log, r in new.items()):
        return False
    for log, r in old.items():
        if log not in cache and at - (r.get("at") or 0) < KEEP_MS and os.path.exists(log):
            new[log] = r
    tmp = f"{PLACES}.{os.getpid()}.tmp"
    try:
        with open(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f:
            json.dump(new, f, separators=(",", ":"))
        os.replace(tmp, PLACES)
    except OSError:
        return False
    return True

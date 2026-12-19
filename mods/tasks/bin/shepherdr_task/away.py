"""fork: (Away trigger for schedules) a schedule that runs "when I've been away 6 hours": once the person has been away
that long, then not again until they have been back and away again.

"Away" is read from personal analytics (analytics.py, docs/analytics.md): the newest of the person's OWN events there,
on any of their machines (analytics.OWN: the app opened, a message sent, a question answered, a setting changed, and
the app's "seen" ping: the page says "still here" at most every 5 minutes while it is visible and touched, scrolled or
typed in). Agents' events (a task ready, started, stopped...) never count: a schedule's own run would otherwise end the
absence it fired for. Other machines are asked over herdr-core's own links (`shepherdr-task analytics last` there),
as every `analytics` read already does, at most every LOOK_MS; nothing goes anywhere else.

Stored as a time rule of its own kind, beside upstream's at/interval/once and the fork's monthly:
{"kind": "away", "text": "when I've been away 6 hours", "minutes": 360}. The schedule keeps `away_fired` (when it
last fired) and `away_since` (when this rule was set): it fires when now - max(newest own event, away_since or
created) >= minutes, and not again until an own event comes after `away_fired`. Both are saved with the list, so a
restart of the scheduler never fires it twice for one absence.
"""
import re
import threading

UNITS = r"(minutes?|mins?|m|hours?|hrs?|h)"
# "when I've been away 6 hours", "after 6 hours away", "away 6h", "after being away for 2 hours"
SAID = [r"(?:(?:when(?:ever)?|once|after|if) )?(?:i'?ve|i have|you'?ve|you have|the person has) been away (?:for )?(\d+) ?" + UNITS,
        r"(?:after|when) (?:being away (?:for )?)?(\d+) ?" + UNITS + r" (?:away|of being away|idle)",
        r"(?:after being away|away|idle) (?:for )?(\d+) ?" + UNITS]
MAX_MINUTES = 30 * 24 * 60
LOOK_MS = 2 * 60 * 1000  # how often other machines are asked for their newest own event
UNSURE = "unsure"  # fork: (Four Shepherdr suspicions) the check itself broke: nothing is known this round, so no away schedule fires in it


def parse_away(text):
    """The away rule these words say, {"kind": "away", "bad": True} for an away of a length it won't take, or None
    when they say something else."""
    t = " ".join(str(text or "").replace("\N{RIGHT SINGLE QUOTATION MARK}", "'").lower().split()).strip(" .")
    for rx in SAID:
        m = re.fullmatch(rx, t)
        if m:
            n, unit = int(m.group(1)), m.group(2)
            minutes = n * (60 if unit.startswith("h") else 1)
            if not 1 <= minutes <= MAX_MINUTES:
                return {"kind": "away", "bad": True}
            return {"kind": "away", "text": away_text(minutes), "minutes": minutes}
    return None


def span(minutes):
    if minutes % 60 == 0:
        h = minutes // 60
        return f"{h} hour{'' if h == 1 else 's'}"
    return f"{minutes} minute{'' if minutes == 1 else 's'}"


def away_text(minutes):
    """Its words as --when takes them back."""
    return f"when I've been away {span(minutes)}"


def away_trigger(rule):
    """What sets it off, for people: "After 6 hours away"."""
    return f"After {span(rule['minutes'])} away"


def newest_own(ask_others=True):
    """The newest of the person's own events on this machine and, unless ask_others is False, on their other machines
    (over herdr-core's links, in parallel): (ms or None, machines not reached)."""
    from . import analytics
    best = analytics.last_own()
    if not ask_others:
        return best, []
    got = {}

    def ask(m):
        got[m] = analytics._theirs(m, ["last"])
    threads = [threading.Thread(target=ask, args=(m,)) for m in analytics._others()]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    unreached = []
    for m, r in got.items():
        if not isinstance(r, dict):
            unreached.append(m)  # off or unlinked now: its app can't be in use through this link either; skipped
        elif isinstance(r.get("t"), (int, float)) and (best is None or r["t"] > best):
            best = int(r["t"])
    return best, sorted(unreached)


def last_seen(cache, now_ms, wanted, ask=None):
    """The newest own event for this round, or None when no schedule wants it. Other machines are asked at most every
    LOOK_MS (kept in the scheduler's .seen.json as cache["_away"]); this machine's own record is read every round.
    A machine that can't be asked this time takes nothing back (Shepherdr review, part two): what it said last still counts, or a link
    down for a moment would start a run while the person is in the app."""
    if not wanted:
        return None
    from . import analytics
    held = cache.get("_away") if isinstance(cache.get("_away"), dict) else {}
    if now_ms - (held.get("at") or 0) >= LOOK_MS:
        t, unreached = (ask or newest_own)(True)
        held = {"at": now_ms, "t": max([x for x in (held.get("t"), t) if isinstance(x, (int, float))], default=None), "unreached": unreached}
        cache["_away"] = held
    here = analytics.last_own(now_ms)
    return max([x for x in (held.get("t"), here) if isinstance(x, (int, float))], default=None)


def due(a, last, now_ms):
    """Whether this away schedule fires now: away its minutes since the person's newest own event (or since the rule
    was set), and not fired yet for this absence."""
    r = a.get("every") or {}
    if r.get("kind") != "away":
        return False
    since = max([x for x in (last, a.get("away_since") or a.get("created")) if isinstance(x, (int, float))], default=None)
    if since is None:
        return False
    fired = a.get("away_fired")
    if fired and since <= fired:
        return False  # the same absence: not back since it fired
    return now_ms - since >= r["minutes"] * 60000

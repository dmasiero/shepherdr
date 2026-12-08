"""When: a one-off time in plain words (--at), a span from now (--in), and how people read them.
Times are this machine's time zone. Automations' "once …" uses parse_at too."""

import datetime
import re

from .base import Fail

# fork: (SHEP-79) "1800" too: a time typed without the colon (fiddly on a phone)
AT_HOW = ('Write a time like "2026-11-06 09:00", "tomorrow 9:00", "fri 8:15", "today 18:00", "18:00" or "1800" '
          '(this machine\'s time zone).')
IN_HOW = 'Write a span like "6h", "90m", "2 days", "6 hours" or "1h 30m".'
UNITS = {"m": 1, "min": 1, "mins": 1, "minute": 1, "minutes": 1, "h": 60, "hr": 60, "hrs": 60, "hour": 60, "hours": 60,
         "d": 1440, "day": 1440, "days": 1440, "w": 10080, "wk": 10080, "week": 10080, "weeks": 10080}


def _now(now_ms):
    return datetime.datetime.fromtimestamp(now_ms / 1000) if now_ms is not None else datetime.datetime.now()


def _ms(d):
    return int(d.timestamp() * 1000)


def parse_clock(text, how=AT_HOW):
    """"9:00", "18.30", "1830", "230", "9am", "9:30 pm", "noon", "midnight" -> (hour, minute)."""
    t = text.strip().lower()
    if t in ("noon", "midday"):
        return 12, 0
    if t == "midnight":
        return 0, 0
    m = re.fullmatch(r"(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?", t)
    # fork: (SHEP-79) 3 or 4 digits without the colon are H:MM / HH:MM, the last two the minutes ("230" is "2:30")
    m = m or re.fullmatch(r"(\d{1,2})(\d{2})\s*(am|pm|a\.m\.|p\.m\.)?", t)
    if not m or (m.group(2) is None and m.group(3) is None):
        raise Fail(f"Unknown time {text.strip()!r}. " + how)
    h, mi, ap = int(m.group(1)), int(m.group(2) or 0), (m.group(3) or "").replace(".", "")
    if ap:
        if not 1 <= h <= 12:
            raise Fail(f"Unknown time {text.strip()!r}. " + how)
        h = (h % 12) + (12 if ap == "pm" else 0)
    if h > 23 or mi > 59:
        raise Fail(f"Unknown time {text.strip()!r}. " + how)
    return h, mi


def parse_at(text, now_ms=None, how=AT_HOW):
    """A moment from plain words, strictly (anything else is refused with `how`), as ms:
    "2026-11-06 09:00", "tomorrow 9:00", "fri 8:15" (the next Friday, today if still to come),
    "today 18:00", "18:00" (today, else tomorrow). It may be in the past only for a full date."""
    t = re.sub(r"\s+", " ", (text or "").strip().lower())
    t = re.sub(r"(^| )at (?=\d|noon|midnight)", r"\1", t).strip()
    t = re.sub(r",", " ", t).strip()
    t = re.sub(r"\s+", " ", t)
    if not t:
        raise Fail("Say when. " + how)
    now = _now(now_ms)
    m = re.fullmatch(r"(\d{4})-(\d{1,2})-(\d{1,2})(?:[ t](.+))?", t)
    if m:
        if not m.group(4):
            raise Fail(f"Give a time of day too, like \"{m.group(1)}-{int(m.group(2)):02d}-{int(m.group(3)):02d} 09:00\".")
        h, mi = parse_clock(m.group(4), how)
        try:
            return _ms(datetime.datetime(int(m.group(1)), int(m.group(2)), int(m.group(3)), h, mi))
        except ValueError:
            raise Fail(f"No such date: {text.strip()}")
    m = re.fullmatch(r"(?:((?:next |this )?[a-z]+) )?(.+)", t)
    day_word, clock = m.group(1), m.group(2)
    if day_word is None and day_of(t) is not None:
        raise Fail(f"Give a time of day too, like \"{t} 9:00\". " + how)
    ahead = day_of(day_word, now) if day_word else None
    if day_word and ahead is None:
        raise Fail(f"Unknown day {day_word!r}. " + how)
    h, mi = parse_clock(clock, how)
    base = now.replace(hour=h, minute=mi, second=0, microsecond=0)
    if day_word is None:
        return _ms(base if base > now else base + datetime.timedelta(days=1))
    d = base + datetime.timedelta(days=ahead)
    if day_word in ("today", "tonight") and d <= now:
        raise Fail(f"{clock} today has passed. " + how)
    if d <= now:
        d += datetime.timedelta(days=7)
    return _ms(d)


NAMES = "monday tuesday wednesday thursday friday saturday sunday".split()


def day_of(word, now=None):
    """Days ahead of today for a day word ("today" 0, "tomorrow" 1, "fri" the next Friday's,
    today's when it is Friday), or None for a word that isn't a day."""
    w = re.sub(r"^(next|this) ", "", (word or "").strip().lower())
    if w in ("today", "tonight"):
        return 0
    if w in ("tomorrow", "tmrw", "tmr"):
        return 1
    hit = [i for i, n in enumerate(NAMES) if len(w) >= 2 and n.startswith(w) or w in (n[:3], n[:3] + "s", n[:4])]
    if not hit:
        return None
    return (hit[0] - (now or datetime.datetime.now()).weekday()) % 7


def parse_in(text, how=IN_HOW):
    """A span from now in plain words, strictly: "6h", "90m", "2 days", "6 hours", "1h 30m",
    "in 6 hours" -> ms."""
    t = re.sub(r"\s+", " ", (text or "").strip().lower())
    t = re.sub(r"^in ", "", t).replace(" and ", " ").replace(",", " ").strip()
    if not t:
        raise Fail("Say how long from now. " + how)
    total, pos = 0.0, 0
    for m in re.finditer(r"\s*(\d+(?:\.\d+)?)\s*([a-z]+)\s*", t):
        if m.start() != pos or m.group(2) not in UNITS:
            raise Fail(f"Unknown span {text.strip()!r}. " + how)
        total += float(m.group(1)) * UNITS[m.group(2)]
        pos = m.end()
    if pos != len(t) or total <= 0:
        raise Fail(f"Unknown span {text.strip()!r}. " + how)
    return int(round(total * 60000))


def when_from(at=None, within=None, now_ms=None):
    """--at / --in to a moment (ms). Refuses both at once and a moment already passed."""
    import time
    now_ms = now_ms if now_ms is not None else int(time.time() * 1000)
    if at is not None and within is not None:
        raise Fail("Give --at or --in, not both.")
    if within is not None:
        return now_ms + parse_in(within)
    try:
        ms = parse_at(at, now_ms)
    except Fail as e:
        # A span typed where a time goes ("6h", "in 6 hours": the web's Other time… field) is from now.
        try:
            return now_ms + parse_in(at)
        except Fail:
            raise Fail(f"{e} Or a span from now, like \"6h\" or \"in 2 days\".")
    if ms <= now_ms:
        raise Fail(f"{at.strip()} has passed. " + AT_HOW)
    return ms


def span(ms):
    """"45m", "6h", "6h 30m", "2d" (rounded as people read a countdown)."""
    m = max(0, -(-ms // 60000))
    if m < 60:
        return f"{max(1, m)}m"
    if m < 24 * 60:
        h, r = divmod(m, 60)
        return f"{h}h" + (f" {r}m" if r and h < 10 else "")
    return f"{round(m / 1440)}d"


def clock_words(ms, now_ms):
    """"Today 18:00", "Tomorrow 9:00", "Fri 09:00", "Nov 20 09:00" (as core/tasks.js startsAt())."""
    d, n = datetime.datetime.fromtimestamp(ms / 1000), datetime.datetime.fromtimestamp(now_ms / 1000)
    hm = f"{d.hour}:{d.minute:02d}"
    days = (d.date() - n.date()).days
    if days == 0:
        return f"Today {hm}"
    if days == 1:
        return f"Tomorrow {hm}"
    if 1 < days < 7:
        return f"{d.strftime('%a')} {hm}"
    return f"{d.strftime('%b')} {d.day} {hm}"


def starts_words(ms, now_ms):
    """A scheduled task's why: "Starts Fri 9:00 (in 6h)", or "Starts now" once due."""
    if ms <= now_ms:
        return "Starts now"
    return f"Starts {clock_words(ms, now_ms)} (in {span(ms - now_ms)})"


# ---- monthly (SHEP-133) -------------------------------------------------------------------------------------
# fork: (SHEP-133) a schedule on a day of the month: "monthly on the 4th 10:00", "last day of the month 17:00",
# "first monday of the month 9:00", "quarterly on the 20th 9:00", "every 3 months on the 20th 9:00 from jan",
# "... until 2031-06-04". Stored as its own kind ("monthly"), beside upstream's at/interval/once, which stay as they
# were. A day the month doesn't have (29-31) is its last day. "Every N months" counts from the month of its first
# run (or the month "from <date>" names): the stored "anchor", so an edit or a restart never shifts the cycle.
import calendar

MONTH_HOW = ('Or a day of the month: "monthly on the 4th 10:00", "monthly on the last day 17:00", '
             '"first monday of the month 9:00", "quarterly on the 20th 9:00" or "every 2 months on the 1st 9:00 from jan" '
             '(add "until 2031-06-04" to end it). A day the month doesn\'t have (29-31) runs on its last day.')
MONTHS = "january february march april may june july august september october november december".split()
ORDINALS = {"first": 1, "1st": 1, "second": 2, "2nd": 2, "third": 3, "3rd": 3, "fourth": 4, "4th": 4, "last": -1}
_TIME = r"\d{1,2}(?:[:.]\d{2})?(?: ?[ap]m)|\d{1,2}[:.]\d{2}|noon|midnight"
_TIMES = r"(?:%s)(?: ?(?:,|and) ?(?:%s))*" % (_TIME, _TIME)
_STEPS = {"other": 2, "two": 2, "three": 3, "four": 4, "six": 6, "twelve": 12}
# The words that make it monthly, each with how many months apart; they may stand anywhere in the day part.
_PERIODS = [(r"\b(?:every|each) (\d+|other|two|three|four|six|twelve) months?\b", None),
            (r"\bquarterly\b|\b(?:every|each|a|per) quarter\b|\bof (?:each|every|the|a) quarter\b", 3),
            (r"\bmonthly\b|\b(?:every|each|a|per) month\b|\bof (?:each|every|the|a) month\b", 1)]


def _month_of(word):
    w = word.strip(". ")
    hit = [i + 1 for i, n in enumerate(MONTHS) if len(w) >= 3 and n.startswith(w)]
    return hit[0] if hit else None


def _weekday_of(word):
    w = word.strip(". ")
    hit = [i for i, n in enumerate(NAMES) if w in (n, n + "s", n[:3], n[:3] + "s", n[:4])]
    return hit[0] if hit else None


def parse_date_words(text, today, end=False):
    """A day for "from"/"until": "2031-06-04", "2031-06", "jun 4 2031", "4 june 2031", "june 2031", "jan" (the next
    January, this one if it's now). A month without a day is its first day (its last for an end)."""
    t = re.sub(r"[,\s]+", " ", text.strip().lower()).strip()
    y = mo = d = None
    m = re.fullmatch(r"(\d{4})-(\d{1,2})(?:-(\d{1,2}))?", t)
    if m:
        y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3)) if m.group(3) else None
    else:
        m = (re.fullmatch(r"(?P<mo>[a-z]+) (?P<d>\d{1,2})(?:st|nd|rd|th)?(?: (?P<y>\d{4}))?", t)
             or re.fullmatch(r"(?:the )?(?P<d>\d{1,2})(?:st|nd|rd|th)?(?: of)? (?P<mo>[a-z]+)(?: (?P<y>\d{4}))?", t)
             or re.fullmatch(r"(?P<mo>[a-z]+)(?: (?P<y>\d{4}))?", t))
        mo = _month_of(m.group("mo")) if m else None
        if not mo:
            raise Fail(f"Unknown date {text.strip()!r}: write it like \"2031-06-04\", \"jun 4 2031\" or \"june 2031\".")
        d = int(m.group("d")) if "d" in m.groupdict() and m.group("d") else None
        y = int(m.group("y")) if m.group("y") else today.year + (1 if mo < today.month else 0)
    if not 1 <= mo <= 12:
        raise Fail(f"No such date: {text.strip()}")
    last = calendar.monthrange(y, mo)[1]
    if d is not None and not 1 <= d <= last:
        raise Fail(f"No such date: {text.strip()}")
    return datetime.date(y, mo, d if d is not None else (last if end else 1))


def month_day(year, month, rule):
    """The day a monthly rule falls on in that month: its day (the last day for one the month lacks, or -1),
    or its nth weekday ("first monday": nth 1, weekday 0; "last friday": nth -1)."""
    last = calendar.monthrange(year, month)[1]
    if "day" in rule:
        return datetime.date(year, month, last if rule["day"] == -1 else min(rule["day"], last))
    if rule["nth"] == -1:
        d = datetime.date(year, month, last)
        return d - datetime.timedelta(days=(d.weekday() - rule["weekday"]) % 7)
    first = datetime.date(year, month, 1)
    return first + datetime.timedelta(days=(rule["weekday"] - first.weekday()) % 7 + 7 * (rule["nth"] - 1))


def _local_ms(day, hhmm):
    h, mi = map(int, hhmm.split(":"))
    return _ms(datetime.datetime(day.year, day.month, day.day, h, mi))


def monthly_next(rule, after):
    """A monthly rule's first time after `after` (ms), or None once past its "until". Local time, as the other forms:
    09:00 stays 09:00 across a DST change."""
    ay, am = map(int, rule["anchor"].split("-"))
    step = rule.get("months", 1)
    a = datetime.datetime.fromtimestamp(after / 1000)
    k = max(0, (a.year - ay) * 12 + a.month - am)
    k = -(-k // step) * step  # the first month of its cycle at or after this one
    until = datetime.date.fromisoformat(rule["until"]) if rule.get("until") else None
    for i in range(0, 3):
        n = am - 1 + k + i * step
        day = month_day(ay + n // 12, n % 12 + 1, rule)
        if until and day > until:
            return None
        for hhmm in rule["times"]:
            at = _local_ms(day, hhmm)
            if at > after:
                return at
    return None


def _ordinal(n):
    return f"{n}{'th' if 10 <= n % 100 <= 20 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


def parse_monthly(text, now_ms=None):
    """A monthly rule from plain words, or None when the words don't say monthly ("monthly", "every month",
    "of each month", "quarterly", "every 3 months"): those are left to the other forms. Said monthly but not
    understood: refused with MONTH_HOW."""
    t = re.sub(r"\s+", " ", (text or "").strip().lower())
    if not any(re.search(rx, t) for rx, _ in _PERIODS):
        return None
    now = _now(now_ms)
    start = until = None
    # "from <date>" / "until <date>", in either order, at the end
    bound = r"(?:from|starting(?: (?:on|in))?|beginning(?: (?:on|in))?|until|till|through|ending(?: (?:on|in))?)"
    while True:
        m = re.search(r",? (%s) ((?:(?!,? %s ).)+)$" % (bound, bound), t)
        if not m or re.fullmatch(_TIMES, m.group(2)):
            break
        if m.group(1) in ("until", "till", "through") or m.group(1).startswith("ending"):
            until = parse_date_words(m.group(2), now.date(), end=True)
        else:
            start = parse_date_words(m.group(2), now.date())
        t = t[:m.start()].strip()
    t = re.sub(r"(^| )at (?=\d|noon|midnight)", r"\1", t).strip(" ,")
    m = re.fullmatch(r"(.*?),? ?(%s)" % _TIMES, t) or re.fullmatch(r"(%s),? ?(.*)" % _TIMES, t)
    if not m:
        raise Fail(f"Give a time of day too, like \"monthly on the 4th 9:00\". " + MONTH_HOW)
    days, times = (m.group(1), m.group(2)) if re.fullmatch(_TIMES, m.group(2)) else (m.group(2), m.group(1))
    times = sorted({"%02d:%02d" % parse_clock(x, MONTH_HOW) for x in re.split(r" ?(?:,|and) ?", times)})
    step = 1
    for rx, n in _PERIODS:
        for hit in re.finditer(rx, days):
            n2 = n or (int(hit.group(1)) if hit.group(1).isdigit() else _STEPS[hit.group(1)])
            step = n2 if step == 1 else step
        days = re.sub(rx, " ", days)
    if not 1 <= step <= 12:
        raise Fail("Every 1 to 12 months. " + MONTH_HOW)
    words = [w for w in re.split(r"[\s,]+", days) if w and w not in ("on", "the", "of", "day", "in", "at", "and", "once")]
    rule = {"text": (text or "").strip(), "kind": "monthly", "times": times, "months": step}
    w = " ".join(words)
    if not words:
        raise Fail("Which day of the month? " + MONTH_HOW)
    if re.fullmatch(r"\d{1,2}(?:st|nd|rd|th)?", w):
        n = int(re.match(r"\d+", w).group())
        if not 1 <= n <= 31:
            raise Fail(f"No month has a day {n}. " + MONTH_HOW)
        rule["day"] = n
    elif len(words) == 1 and words[0] in ORDINALS:
        rule["day"] = ORDINALS[words[0]]
    elif len(words) == 2 and _weekday_of(words[1]) is not None and (words[0] in ORDINALS or words[0] in ("fifth", "5th")):
        if words[0] in ("fifth", "5th"):
            raise Fail(f"Not every month has a fifth {NAMES[_weekday_of(words[1])].capitalize()}: say \"last {NAMES[_weekday_of(words[1])]}\". " + MONTH_HOW)
        rule.update(nth=ORDINALS[words[0]], weekday=_weekday_of(words[1]))
    else:
        raise Fail(f"Unknown day of the month {w!r}. " + MONTH_HOW)
    # The cycle counts from the month of its first run on or after now (or the "from" day).
    first = datetime.datetime.combine(start, datetime.time()) if start else now
    probe = dict(rule, anchor=f"{first.year:04d}-{first.month:02d}", months=1)
    at = monthly_next(probe, _ms(first) - (1 if start else 0))
    d = datetime.datetime.fromtimestamp(at / 1000)
    rule["anchor"] = f"{d.year:04d}-{d.month:02d}"
    if until:
        if d.date() > until:
            raise Fail(f"It would end ({until.isoformat()}) before its first run ({d.date().isoformat()}).")
        rule["until"] = until.isoformat()
    return rule


def monthly_words(rule):
    """For people, in the app's voice: "Monthly on the 4th at 10:00", "Monthly on the last day at 17:00",
    "Monthly on the first Monday at 9:00", "Quarterly on the 20th at 9:00 from Dec 2026", ", until 4 Jun 2031".
    The words parse back to the same rule."""
    step = rule.get("months", 1)
    head = "Monthly" if step == 1 else "Quarterly" if step == 3 else f"Every {step} months"
    if "day" in rule:
        day = "the last day" if rule["day"] == -1 else f"the {_ordinal(rule['day'])}"
    else:
        day = f"the {'last' if rule['nth'] == -1 else ['first', 'second', 'third', 'fourth'][rule['nth'] - 1]} {NAMES[rule['weekday']].capitalize()}"
    times = [x.lstrip("0") if not x.startswith("00") else x[1:] for x in rule["times"]]
    out = f"{head} on {day} at {', '.join(times[:-1]) + ' and ' + times[-1] if len(times) > 1 else times[0]}"
    if step > 1:
        y, m = map(int, rule["anchor"].split("-"))
        out += f" from {MONTHS[m - 1][:3].capitalize()} {y}"
    if rule.get("until"):
        u = datetime.date.fromisoformat(rule["until"])
        out += f", until {u.day} {MONTHS[u.month - 1][:3].capitalize()} {u.year}"
    return out

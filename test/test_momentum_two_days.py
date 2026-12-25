"""fork: (Momentum carries work on) Two days of Momentum with stand-in agents and a moved clock: once with Keep going, once
as without it. The switch, runs, items and answers are the real code on real files; the lead, the pieces (20 minutes each)
and the person follow a script. "python3 test/test_momentum_two_days.py <out.json>" writes both timelines."""
import home_guard  # noqa: F401  (first: a throwaway HOME for the run)
import contextlib
import json
import sys
import unittest

import test_momentum_ongoing as O

MIN, H, DAY = O.MIN, O.H, 24 * O.H
PLAN = {"Label printer": ["Bigger labels", "Print from the phone", "Reprint a label"], "Invoices": ["Find late invoices", "Draft the reminders"],
        "Dark page": ["A darker page"], "Backups": ["Check last night's backup", "A test restore"]}
MORE = {"Search": ["Search finds order numbers"], "Stock list": ["Stock list loads faster"]}


class TwoDays(O.World):
    def at(self, day, hhmm):
        h, m = hhmm.split(":")
        return self.t0 - 9 * H + (day - 1) * DAY + int(h) * H + int(m) * MIN

    def say(self, who, text):
        ms = self.clock - (self.t0 - 9 * H)
        self.lines.append({"day": ms // DAY + 1, "time": f"{ms % DAY // H:02d}:{ms % H // MIN:02d}", "who": who, "text": text})

    def play(self, on):
        self.on, self.lines, self.begun, self.limit_at = on, [], {}, None
        self.ids, self.next, self.fresh, self.shown_ = {}, {k: 0 for k in {**PLAN, **MORE}}, list(PLAN) + list(MORE), set()
        self.last, self.starts, self.answered_at, self.done_steps, self.kept = self.t0, {}, {}, 0, {}
        self.do("on")
        if on:
            self.do("keep-going", "on")
        self.say("Doug", "Momentum is on" + (", Keep going too" if on else "") + ". He leaves.")
        script = sorted(((self.at(d, t), fn) for d, t, fn in self.script()), key=lambda x: x[0])
        here = [(self.at(*a), self.at(*b)) for a, b in (((1, "12:00"), (1, "13:45")), ((1, "18:00"), (1, "18:20")), ((2, "08:00"), (2, "08:30")), ((2, "14:00"), (2, "14:15")))]
        while self.clock < self.at(2, "18:00"):
            self.clock += MIN
            if any(a <= self.clock <= b for a, b in here):
                self.last = self.clock
            while script and script[0][0] <= self.clock:
                script.pop(0)[1]()
            self.work()
            self.look()
            self.lead_acts()
        return self.lines

    # ---- the person
    def script(self):
        return [(1, "12:00", lambda: self.person("Label printer", "keep")), (1, "12:02", lambda: self.person("Invoices", "change", "Only those over 30 days late")),
                (1, "12:04", lambda: self.person("Dark page", "drop", "I like it light")),
                (1, "12:30", lambda: self.person("Invoices", "keep", kill=True)), (1, "12:45", lambda: self.person("Label printer", "keep")),
                (1, "13:00", self.off), (1, "13:30", lambda: self.person("Invoices", "keep")), (1, "18:00", self.back_on),
                (2, "08:00", self.again), (2, "08:10", lambda: self.person("Label printer", "keep")), (2, "08:12", lambda: self.person("Invoices", "keep")),
                (2, "14:00", lambda: self.person("Backups", "keep")), (2, "14:05", lambda: self.person("Label printer", "keep")),
                (2, "14:06", lambda: self.person("Invoices", "keep"))]

    def person(self, name, option, words=None, kill=False):
        """The same wish in both: here a tap on the question, without Keep going the task's own card."""
        ref = next((r for r in reversed(list(self.tasks)) if self.tasks[r].get("item") == name), None)
        t = self.tasks.get(ref)
        if not t or t["state"] != "ready":
            return
        word = {"keep": "keeps", "change": "wants a change in", "drop": "drops"}[option]
        self.say("Doug", f"{word} “{t['title']}”" + (f": “{words}”" if words else ""))
        if option == "keep":
            self.kept[ref] = self.clock
        if self.on:
            it = next(i for i in self.ongoing()["items"] if i["title"] == name)
            self.do("answer", it["ask"]["id"], option, words=words)
            if kill:
                self.kill_next = True
        else:
            self.call(None, [{"keep": "accept", "change": "reply", "drop": "done"}[option], ref, words or ""])
        if option == "change":
            self.begun[ref] = self.clock

    def off(self):
        self.do("off")
        self.say("Doug", "turns Momentum off. What is at work finishes.")

    def back_on(self):
        self.do("on")
        self.limit_at = self.clock + 5 * MIN
        self.say("Doug", "turns Momentum on again.")

    def again(self):
        if self.M.state().get("limit"):
            stopped = [r for r, t in self.tasks.items() if t.get("stopped_by") == "limit"]
            self.do("start-again")
            self.begun.update({r: self.clock for r in stopped})
            self.say("Doug", "taps Start again after the plan's limit.")

    # ---- the pieces' agents
    def work(self):
        for ref, t in self.tasks.items():
            if t["state"] != "running" or t["status"] != "working":
                continue
            since = self.begun.setdefault(ref, self.clock)
            if self.limit_at and self.clock >= self.limit_at and self.clock - since >= 5 * MIN:
                t.update(status="needs", stopped_by="limit", stopped_why="Out of allowance")
                self.limit_at = None
                self.say("Limit", f"“{t['title']}” stops at its plan's limit. Nothing new starts.")
            elif self.clock - since >= 20 * MIN:
                self.hand_in(ref, f"{t['title']} works.", f"proof-{ref}")
                self.begun.pop(ref)
                self.say("Work", f"“{t['title']}” is Ready.")

    # ---- the scheduler
    def look(self):
        report = {"started": [], "done": [], "attention": [], "fired": []}
        for folder in dict.fromkeys((self.C.folder(), self.folder)):
            with self.store_mod.Store(self.store_mod.locate(folder)) as s:
                self.au.automations_pass(s, {}, report, last_own=self.last)
        real = self.M._write

        def dies(path, d):
            if path.endswith("state.json"):
                raise O.Killed()
            real(path, d)
        if getattr(self, "kill_next", False) and self.st == "waiting":
            self.kill_next = False
            self.say("Crash", "Shepherdr is killed right as the next step's run begins. It starts again a minute later.")
            with self.mock.patch.object(self.M, "_write", dies), contextlib.suppress(O.Killed):
                self.M.momentum_pass(report)
            return
        before = len(self.opened)
        self.M.momentum_pass(report)
        if len(self.opened) > before:
            r = self.run_
            self.say("Momentum", "starts a small run for his answer." if r.get("byAnswer") else "starts a run: he has been away 30 minutes.")
        if self.on and self.ids:
            for it in self.ongoing()["items"]:
                if it["ask"] and (it["ask"]["id"], "up") not in self.shown_:
                    self.shown_.add((it["ask"]["id"], "up"))
                    self.say("Momentum", f"asks: {it['ask']['question']}")
                if it["state"] == "resting" and it["ask"] and (it["ask"]["id"], "rest") not in self.shown_:
                    self.shown_.add((it["ask"]["id"], "rest"))
                    self.say("Momentum", f"lets “{it['title']}” rest: no answer for a day. It doesn't ask again.")

    # ---- the lead
    def start_next(self, name):
        steps = {**PLAN, **MORE}[name]
        n = self.next[name]
        kw = {"item": self.ids.get(name)} if self.on else {}
        ref = self.piece(steps[n], **kw)
        self.tasks[ref]["item"], self.next[name] = name, n + 1
        was = next((r for r in reversed(list(self.tasks)) if r != ref and self.tasks[r].get("item") == name), None)
        self.starts[ref] = (name, n, self.clock, self.kept.get(was))
        self.say("Momentum", f"starts “{steps[n]}” ({name}, step {n + 1}).")

    def lead_acts(self):
        run = self.run_
        if self.st != "running" or run["lead"]["status"] == "starting" or run["lead"].get("reportedAt"):
            return
        with contextlib.suppress(self.Fail):
            self.lead_on(run) if self.on else self.lead_as_today(run)
        self.rests()

    def lead_as_today(self, run):
        if not run["pieces"] and not run.get("finishing"):
            going = [n for n in self.next if 0 < self.next[n] < len({**PLAN, **MORE}[n])
                     and all(t.get("merged") for t in self.tasks.values() if t.get("item") == n)]
            for name in (going + [n for n in self.fresh if n not in going])[:4]:
                if name in self.fresh:
                    self.fresh.remove(name)
                self.start_next(name)
        elif run["pieces"] and all(self.tasks[p["task"].split("/")[1]]["state"] in ("ready", "done") for p in run["pieces"]):
            self.say("Momentum", "hands in its report.")
            self.do("report", "page")

    def lead_on(self, run):
        items = {i["id"]: i for i in self.ongoing()["items"]} if self.ids else {}
        for it in self.O.load()["items"]:
            c = it["own"].get("carry")
            if c and c["ask"] in (run.get("carries") or []) and not c.get("wait"):
                if self.next[it["title"]] < len({**PLAN, **MORE}[it["title"]]):
                    self.start_next(it["title"])
                else:
                    self.do("rest", it["id"], "Its goal is reached", done=True)
                    self.say("Momentum", f"closes “{it['title']}”: its goal is reached.")
        if not run.get("byAnswer") and not run.get("finishing") and not getattr(self, "picked", None) == run["id"]:
            self.picked = run["id"]
            for name in list(self.fresh):
                self.ids[name] = self.do("item", name, goal=f"{name} is done")["id"]
                self.start_next(name)
                self.fresh.remove(name)
        waits = [p for p in run["pieces"] if self.tasks[p["task"].split("/")[1]]["state"] == "ready" and not items.get(p["item"], {}).get("ask")
                 and items.get(p["item"], {}).get("state") == "working"]
        for p in waits:
            self.do("ask", p["item"], f"Keep “{p['title']}”?", why="It works.", recommended="keep")
        if not run.get("byAnswer") and run["pieces"] and all(self.tasks[p["task"].split("/")[1]]["state"] != "running" for p in run["pieces"]):
            self.say("Momentum", "hands in its report: the sum of what happened.")
            self.do("report", "page")

    def sums(self):
        waits = [(at - kept) / MIN for _, n, at, kept in self.starts.values() if n and kept]
        return {"steps": len(self.starts), "ready": sum(1 for t in self.tasks.values() if t["state"] in ("ready", "done")),
                "merged": sum(1 for t in self.tasks.values() if t.get("merged")), "follow_ups": len(waits),
                "wait_minutes": [round(w) for w in sorted(waits)], "taps": sum(1 for x in self.lines if x["who"] == "Doug") - 1,
                "open": sum(1 for t in self.tasks.values() if t["state"] == "ready")}

    def test_two_days_with_it(self):
        self.play(True)
        said = [x["text"] for x in self.lines]
        for part in ("asks: Keep “Bigger labels”?", "starts “Print from the phone”", "starts “Draft the reminders”", "lets “Backups” rest", "starts “A test restore”"):
            self.assertEqual(sum(part in x for x in said), 1, part)
        titles = [t["title"] for t in self.tasks.values()]
        self.assertEqual(len(titles), len(set(titles)))  # nothing started twice
        self.assertEqual(len([x for x in self.said if x[1] == "accept"]), sum(1 for t in self.tasks.values() if t.get("merged")))
        self.assertNotIn("Dark page", [x[0] for x in self.starts.values() if x[1]])
        self.assertTrue(any(x["who"] == "Crash" for x in self.lines) and any(x["who"] == "Limit" for x in self.lines))
        self.assertLessEqual(max(self.sums()["wait_minutes"][:2]), 5)

    def test_the_same_two_days_without_it(self):
        self.play(False)
        self.assertGreater(self.sums()["steps"], 4)
        self.assertNotIn("asks:", json.dumps(self.lines))


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1].endswith(".json"):
        out = {}
        for on in (True, False):
            t = TwoDays("test_two_days_with_it")
            t.setUp()
            t.play(on)
            out["with" if on else "without"] = {"lines": t.lines, **t.sums(), **({"items": t.ongoing()["items"]} if on else {})}
            t.doCleanups()
        with open(sys.argv[1], "w") as f:
            json.dump(out, f, indent=1, ensure_ascii=False)
    else:
        unittest.main()

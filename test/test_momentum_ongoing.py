"""fork: (Momentum carries work on) The setting "Keep going" (shepherdr_task/momentum_ongoing.py): items, asks, the person's
answers and the next step. Real files, the real switch and runs; the clock, the agents and the tasks they speak to are
stand-ins (test_momentum.py's). two_days() plays two days of it, and the same two days with the setting off."""
import home_guard  # noqa: F401  (first: a throwaway HOME for the run)
import argparse
import contextlib
import hashlib
import io
import json
import os
import re
import unittest

import test_momentum as TM
import test_shepherdr_task as T

H, MIN = TM.H, TM.MIN
GOAL = "The label printer works from a phone"


class Killed(BaseException):
    """The process ends right here: nothing after it runs, nothing catches it."""


class World(unittest.TestCase):
    """test_momentum's stand-in world, with tasks that can be handed in, accepted and closed."""
    X = TM.Momentum
    base, auto, run_cmd = X.base, X.auto, X.run_cmd
    launch_, sh_, person_, rests, list_, round, running = X.launch_, X.sh_, X.person_, X.rests, X.list_, X.round, X.running
    st, run_, report = X.st, X.run_, X.report

    def setUp(self):
        TM.Momentum.setUp(self)
        from shepherdr_task import momentum_ongoing
        from shepherdr_task import news
        self.O, self.told = momentum_ongoing, []
        for p in (self.mock.patch.object(momentum_ongoing, "now", lambda: self.clock), self.mock.patch.object(news, "news_send", self.news_)):
            p.start()
            self.addCleanup(p.stop)

    def news_(self, address, text, check=True):
        if self.lead["status"]["state"] == "working":
            return False
        self.told.append(text)
        self.lead["status"] = {"state": "working"}
        return True

    def call(self, machine, argv):
        verb, ref = argv[0], argv[1]
        t = self.tasks.get(ref)
        if verb not in ("accept", "done"):
            if verb == "reply" and t and t["state"] == "done":
                raise self.Fail("done already")
            return TM.Momentum.call(self, machine, argv)
        self.said.append((machine, *argv))
        if ref in self.down:
            raise self.M.NoAnswer("mini didn't answer.")
        if verb == "accept":
            if t["state"] != "ready":
                raise self.Fail(f"“{t['title']}” isn't ready.")
            if t.get("refuses"):
                raise self.Fail(t["refuses"])
            t["accepted_at"] = self.clock
            if t.get("checks"):
                return {**t, "accepted": "checks"}
            t.update(state="done", status="done", merged=True)
            return {**t, "accepted": "github"}
        t.update(state="done", status="done", closed_unmerged=True)
        return dict(t)

    def do(self, what, title=None, more=None, lead=None, **kw):
        base = dict(what=what, title=title, more=more, kind=None, focus=None, folder=self.folder, space="sp1", space_name="app", on=None, prompt_file=None,
                    effort=None, agent=None, model=None, json=True)
        out, was = io.StringIO(), self.as_lead
        self.as_lead = what in ("piece", "page", "report", "item", "step", "ask", "rest") if lead is None else lead
        try:
            with contextlib.redirect_stdout(out):
                self.M.cmd_momentum(argparse.Namespace(**{**base, **kw}))
        finally:
            self.as_lead = was
        return json.loads(out.getvalue())

    def piece(self, title="Fix it", item=None, gathers=None, **kw):
        path = os.path.join(self.tmp, "brief.md")
        with open(path, "w") as f:
            f.write("Do it.")
        ref = self.do("piece", title, kind="housekeeper", prompt_file=path, item=item, gathers=gathers, **kw)["task"].split("/")[1]
        self.tasks[ref]["title"] = title
        return ref

    def hand_in(self, ref, summary="It prints.", proof="proof-1"):
        self.tasks[ref].update(state="ready", status="ready", ready_at=self.clock, summary=summary, proof={"id": proof})

    def ongoing(self):
        with open(os.path.join(self.M.momentum_dir(), "ongoing.json")) as f:
            return json.load(f)

    def item(self, i=0):
        return self.ongoing()["items"][i]

    def rounds(self, minutes, each=None):
        for _ in range(minutes):
            self.round(self.clock + MIN)
            if each:
                each()

    def verbs(self, *verbs):
        return [x[1:3] for x in self.said if x[1] in verbs]

    def asked(self, title="Print labels", question="Keep the bigger label?"):
        """A run with one item whose step is Ready and asked about: (item id, its task, the ask's id)."""
        self.do("keep-going", "on")
        if self.st != "running":
            self.running()
        iid = self.do("item", title, goal=GOAL)["id"]
        ref = self.piece(f"{title} 1", item=iid)
        self.rounds(1)
        self.hand_in(ref)
        self.rounds(1)
        return iid, ref, self.do("ask", iid, question, why="Easier to read.", recommended="keep")["ask"]["id"]

    def end_run(self):
        self.report()
        self.rounds(2)
        self.assertEqual(self.st, "waiting")


class Ongoing(World):
    # ---- the agreed shape
    def test_the_file_has_the_agreed_shape_and_nothing_of_the_engines(self):
        iid, ref, aid = self.asked()
        d = self.ongoing()
        self.assertEqual((sorted(d), d["version"]), (["items", "version"], 1))
        it = d["items"][0]
        self.assertEqual(sorted(it), sorted(["id", "title", "goal", "space", "spaceName", "folder", "machine", "state", "next", "updated", "steps", "ask"]))
        self.assertEqual(it["steps"], [{"task": f"mini/{ref}", "title": "Print labels 1", "run": self.run_["id"], "at": self.run_["pieces"][0]["askedAt"],
                                        "note": "It prints.", "proof": "proof-1", "outcome": None, "words": None}])
        self.assertEqual(sorted(it["ask"]), sorted(["id", "task", "question", "why", "options", "recommended", "at"]))
        self.assertEqual((it["state"], [o["id"] for o in it["ask"]["options"]], it["ask"]["recommended"]), ("asks", ["keep", "change", "drop"], "keep"))

    # ---- whose command is whose
    def test_only_the_person_answers_and_only_the_lead_asks(self):
        iid, ref, aid = self.asked()
        for env, lead in (({"SHEPHERDR_BROWSER_TASK": "x"}, False), ({}, True)):
            with self.mock.patch.dict(os.environ, env):
                for what, a, b in (("answer", aid, "keep"), ("keep-going", "off", None)):
                    with self.assertRaisesRegex(self.Fail, "Only the person"):
                        self.do(what, a, b, lead=lead)
        for what in ("item", "step", "ask", "rest"):
            with self.assertRaisesRegex(self.Fail, "Only the agent in the Momentum space"):
                self.do(what, iid, "x", lead=False)
        self.assertEqual((self.verbs("accept", "reply", "done"), self.item()["state"]), ([], "asks"))

    def test_with_the_setting_off_nothing_of_it_is_there(self):
        self.running()
        for what in ("item", "step", "ask", "rest"):
            with self.assertRaisesRegex(self.Fail, "Keep going is off"):
                self.do(what, "x", "y")
        with self.assertRaisesRegex(self.Fail, "Keep going is off"):
            self.piece(item="i-1")
        self.piece()
        self.rounds(5)
        self.assertEqual(sorted(f for f in os.listdir(self.M.momentum_dir()) if "ongoing" in f or f in ("carry.json", "lessons.md")), [])
        self.assertFalse({"keepGoing", "carries", "byAnswer", "allow"} & set(self.run_))

    # ---- the three answers
    def test_keep_is_their_accept_and_sets_off_the_next_step(self):
        iid, ref, aid = self.asked()
        self.end_run()
        self.do("answer", aid, "keep")
        self.assertEqual((self.verbs("accept"), self.tasks[ref]["merged"], self.item()["steps"][0]["outcome"]), ([("accept", ref)], True, "keep"))
        self.rounds(1)
        self.assertEqual((self.st, len(self.opened), self.run_["byAnswer"], self.run_["budget"], self.run_["allow"]), ("running", 2, True, "light", 3))
        brief = self.C.run_message(self.run_)
        for words in (iid, "They answered: Keep it.", "Keep the bigger label?", GOAL, "look for no other work", "Never, whatever a space's rules say"):
            self.assertIn(words, brief)
        self.assertNotIn("Catch up, reading only", brief)
        two = self.piece("Print labels 2", item=iid)
        self.assertEqual(([s["task"] for s in self.item()["steps"]], self.item()["state"]), ([f"mini/{ref}", f"mini/{two}"], "working"))
        self.rounds(30)
        self.assertEqual((len(self.opened), len(self.tasks)), (2, 2))  # nothing more by itself

    def test_change_sends_their_words_and_asks_again_once_it_is_handed_in(self):
        iid, ref, aid = self.asked()
        self.end_run()
        with self.assertRaisesRegex(self.Fail, "Say what to change"):
            self.do("answer", aid, "change")
        self.do("answer", aid, "change", words="Bold, please")
        self.assertEqual(self.spoken_("reply"), [("reply", ref, "Bold, please")])
        self.rounds(10)
        self.assertEqual((self.item()["state"], self.item()["ask"], self.item()["steps"][0]["outcome"], len(self.opened)), ("working", None, "change", 1))
        self.hand_in(ref, "Bold now.")
        self.rounds(2)
        again = self.item()["ask"]
        self.assertNotEqual(again["id"], aid)
        self.assertEqual((again["why"], len(self.opened)), ("Your change is in. Bold now.", 1))  # no lead was needed
        self.do("answer", again["id"], "keep")
        self.assertEqual([x["outcome"] for x in self.item()["steps"]], ["keep"])

    def spoken_(self, *verbs):
        return [x[1:4] for x in self.said if x[1] in verbs]

    def test_drop_closes_it_unmerged_ends_the_item_and_is_never_proposed_again(self):
        iid, ref, aid = self.asked()
        self.end_run()
        self.do("answer", aid, "drop", words="I use the old labels")
        self.rounds(30)
        self.assertEqual((self.tasks[ref].get("merged"), self.tasks[ref]["closed_unmerged"], self.item()["state"], len(self.opened)), (None, True, "done", 1))
        with self.assertRaisesRegex(self.Fail, "dropped “Print labels” \\(“I use the old labels”\\)"):
            self.do("item", "print LABELS", goal=GOAL)
        with open(os.path.join(self.M.momentum_dir(), "lessons.md")) as f:
            self.assertIn("DROP · app · Print labels: Print labels 1 · “I use the old labels”", f.read())

    def test_one_tap_twice_is_one_answer_and_another_option_after_it_is_refused(self):
        _, ref, aid = self.asked()
        self.do("answer", aid, "keep")
        self.do("answer", aid, "keep")
        with self.assertRaisesRegex(self.Fail, "answered this one already"):
            self.do("answer", aid, "drop")
        self.assertEqual(self.verbs("accept", "done"), [("accept", ref)])

    def test_keep_never_merges_what_was_handed_in_after_the_question(self):
        _, ref, aid = self.asked()
        self.clock += MIN
        self.hand_in(ref, "Something else.")
        with self.assertRaisesRegex(self.Fail, "handed in again after this question"):
            self.do("answer", aid, "keep")
        self.assertEqual((self.verbs("accept"), self.item()["ask"]["id"], self.item()["state"]), ([], aid, "asks"))
        self.do("answer", aid, "keep")  # they looked once more
        self.assertEqual(self.verbs("accept"), [("accept", ref)])

    def test_a_merge_that_fails_puts_the_question_back_with_why(self):
        _, ref, aid = self.asked()
        self.tasks[ref]["refuses"] = "Its checks failed."
        with self.assertRaisesRegex(self.Fail, "checks failed"):
            self.do("answer", aid, "keep")
        self.assertEqual((self.item()["ask"]["id"], self.item()["ask"]["why"]), (aid, "Its checks failed. Easier to read."))

    def test_kept_while_its_checks_run_the_next_step_waits_for_the_merge(self):
        iid, ref, aid = self.asked()
        self.end_run()
        self.tasks[ref]["checks"] = True
        self.do("answer", aid, "keep")
        self.rounds(5)
        self.assertEqual((len(self.opened), self.item()["next"]), (1, "Kept: it merges once its checks pass"))
        self.tasks[ref].update(state="done", status="done", merged=True)
        self.rounds(2)
        self.assertEqual(len(self.opened), 2)

    def test_accepted_on_its_card_counts_as_the_answer(self):
        iid, ref, aid = self.asked()
        self.end_run()
        self.tasks[ref].update(state="done", status="done", merged=True)
        self.rounds(2)
        self.assertEqual((self.item()["ask"], self.item()["steps"][0]["outcome"], len(self.opened)), (None, "keep", 2))
        with self.assertRaisesRegex(self.Fail, "answered this one already"):
            self.do("answer", aid, "drop")

    def test_a_question_without_a_step_is_taken_up_by_the_run_that_is_on(self):
        self.do("keep-going", "on")
        self.running()
        iid = self.do("item", "Printer", goal=GOAL)["id"]
        with self.assertRaisesRegex(self.Fail, "two to four options"):
            self.do("ask", iid, "Which?", why="Both fit.")
        v = self.do("ask", iid, "Which?", why="Both fit.", option=["zebra=The Zebra", "dymo=The Dymo"], recommended="zebra")
        self.rests()
        self.do("answer", v["ask"]["id"], "dymo", words="It is on my desk")
        self.rounds(5)
        self.assertEqual((len(self.opened), len(self.told)), (1, 1))
        self.assertIn("They answered: The Dymo. In their words: “It is on my desk”", self.told[0])

    # ---- in hand
    def test_one_step_at_a_time_and_at_most_four_open(self):
        self.do("budget", "heavy")
        ids = [self.asked(f"Item {n}")[0] for n in range(4)]
        for iid in (ids[0], self.do("item", "Item 5", goal=GOAL)["id"]):
            with self.assertRaisesRegex(self.Fail, "one at a time|open already"):
                self.piece(item=iid)
        with self.assertRaisesRegex(self.Fail, "Say which item"):
            self.piece()
        self.assertEqual(len(self.tasks), 4)

    def test_nothing_new_starts_by_itself_while_four_wait(self):
        self.do("budget", "heavy")
        for n in range(4):
            self.asked(f"Item {n}")
        self.end_run()
        self.rounds(26 * 60 // 10)
        self.round(self.clock + 26 * H)
        self.round(self.clock + MIN)
        self.assertEqual((self.st, len(self.opened), {i["state"] for i in self.ongoing()["items"]}), ("waiting", 1, {"resting"}))
        self.do("off")
        self.do("on")  # a fresh absence
        self.round(self.clock + 31 * MIN)
        self.assertEqual((self.st, len(self.opened)), ("waiting", 1))

    def test_gathered_steps_close_with_the_one_that_holds_them_or_come_back(self):
        self.do("budget", "heavy")
        for option, state in (("keep", "done"), ("drop", "asks")):
            with self.subTest(option):
                a, _, asked_a = self.asked(f"A {option}")
                b, _, _ = self.asked(f"B {option}")
                g = self.do("item", f"Both {option}", goal=GOAL)["id"]
                ref = self.piece("One merge", item=g, gathers=f"{a},{b}")
                get = lambda i: next(x for x in self.ongoing()["items"] if x["id"] == i)
                self.assertEqual([(get(i)["ask"], get(i)["state"]) for i in (a, b)], [(None, "resting")] * 2)
                self.hand_in(ref)
                self.rounds(1)
                self.do("answer", self.do("ask", g, "Keep both?", why="One merge.", recommended="keep")["ask"]["id"], option)
                self.assertEqual([get(i)["state"] for i in (a, b)], [state] * 2)
                self.assertEqual((get(a)["ask"] or {}).get("id"), asked_a if option == "drop" else None)

    def test_a_days_answers_start_four_steps_and_the_fifth_goes_on_tomorrow(self):
        iid, ref, aid = self.asked()
        self.end_run()
        for n in range(4):
            self.do("answer", self.item()["ask"]["id"], "keep")
            self.rounds(1)
            ref = self.piece(f"Step {n + 2}", item=iid)
            self.hand_in(ref)
            self.rounds(1)
            self.do("ask", iid, "Keep it?", why="It works.", recommended="keep")
            self.rests()
            self.rounds(5)
            self.assertEqual(self.st, "waiting")  # no report: over once it has asked
        self.do("answer", self.item()["ask"]["id"], "keep")
        self.rounds(5)
        self.assertEqual((len(self.opened), self.item()["next"]), (5, "Goes on tomorrow: today's 4 steps from answers are used"))
        self.round(self.clock + 24 * H)
        self.assertEqual(len(self.opened), 6)

    def test_an_answers_run_has_only_what_is_left_of_the_days_hours(self):
        iid, _, aid = self.asked()
        self.end_run()
        with self.mock.patch.object(self.O, "today", lambda: (1, 2.5)):
            self.do("answer", aid, "keep")
            self.rounds(1)
            self.assertEqual(self.run_["allow"], 0.5)
            self.piece("Long", item=iid)
            self.rounds(40)
        self.assertEqual((self.run_["stoppedBy"], len(self.spoken_("reply"))), ("budget", 1))  # told once to wrap up

    def test_off_at_a_limit_or_paused_an_answer_is_carried_out_and_its_next_step_waits(self):
        iid, ref, aid = self.asked()
        self.end_run()
        self.do("off")
        self.do("answer", aid, "keep")
        self.rounds(30)
        self.assertEqual((self.verbs("accept"), len(self.opened), self.item()["next"]), ([("accept", ref)], 1, "Waits until Momentum is on again"))
        with self.M.changing() as (s, _):
            s["limit"] = {"title": "x", "at": self.clock, "why": "", "plan": True}
        self.do("on")
        self.rounds(10)
        self.assertEqual((self.st, len(self.opened), self.item()["next"]), ("limit", 1, "Waits: a plan's limit was reached"))
        self.do("start-again")
        self.rounds(2)
        self.assertEqual(len(self.opened), 2)

    def test_a_lead_that_does_nothing_with_an_answer_is_not_started_again_and_again(self):
        iid, _, aid = self.asked()
        self.end_run()
        self.do("answer", aid, "keep")
        self.rounds(1)
        self.rests()
        self.rounds(90)
        self.assertEqual((len(self.opened), self.st, self.item()["state"], self.item()["next"]), (2, "waiting", "resting", "Goes along with the next run"))

    def test_a_list_that_cant_be_read_is_never_written_over(self):
        _, _, aid = self.asked()
        path = os.path.join(self.M.momentum_dir(), "carry.json")
        with open(path, "w") as f:
            f.write("{half")
        with self.assertRaisesRegex(self.Fail, "can't be read"):
            self.do("answer", aid, "keep")
        self.round(self.clock + MIN)  # the run itself goes on
        with open(path) as f:
            self.assertEqual((f.read(), self.st), ("{half", "running"))

    # ---- a crash anywhere between the answer and the next step
    def killed_at(self, n, option):
        """Keep (or change) answered and carried on, the process killed at its n-th write or command (None: never): what
        came of it, and whether there was such a point."""
        World.setUp(self)
        iid, ref, aid = self.asked()
        self.end_run()
        left, hit, calm = [n], [], 0
        real_write, real_call = self.M._write, self.M.call

        def point():
            if left[0] is not None:
                left[0] -= 1
                if left[0] < 0:
                    left[0] = None
                    hit.append(True)
                    raise Killed()

        def write(path, d):
            point()
            real_write(path, d)  # killed after it is killed before the next one

        def call(machine, argv):
            if argv[0] == "show":
                return real_call(machine, argv)
            point()
            v = real_call(machine, argv)
            point()
            return v

        def lead():  # takes each run up once more whenever it isn't through: refused when its step is under way
            # its agent works from its first message on, also when the process that started it was killed before it noted so
            if self.st == "running" and self.opened[-1][0] == self.run_["id"] and iid in self.C.run_message(self.run_):
                with contextlib.suppress(self.Fail, Killed):
                    self.piece("Next", item=iid)
                self.rests()

        with self.mock.patch.object(self.M, "_write", write), self.mock.patch.object(self.M, "call", call):
            with contextlib.suppress(Killed, self.Fail):
                self.do("answer", aid, option, words="Bold" if option == "change" else None)
            for m in range(60):
                calm = calm + 1 if len(self.verbs("start")) == 2 or (option == "change" and self.verbs("reply") and not self.item()["ask"]) else 0
                if calm == 3 and left[0] is not None:
                    left[0] = None  # through: no more points to be killed at
                if calm > 15:
                    break
                with contextlib.suppress(Killed):
                    self.round(self.clock + MIN)
                with contextlib.suppress(Killed):
                    lead()
                it = self.item()
                if it["ask"] and it["ask"]["id"] == aid and m > 10:  # back up, with why: they tap again
                    with contextlib.suppress(Killed, self.Fail):
                        self.do("answer", aid, option, words="Bold" if option == "change" else None)
        return bool(hit), self.item(), ref

    def test_killed_anywhere_nothing_is_lost_and_nothing_starts_twice(self):
        points = 0
        for option in ("keep", "change"):
            n = 0
            while True:
                hit, it, ref = self.killed_at(n, option)
                with self.subTest(option=option, killed_at=n):
                    if option == "keep":
                        self.assertEqual(self.verbs("accept"), [("accept", ref)])
                        self.assertEqual(len(self.verbs("start")), 2)  # the first step's and the next one's
                        self.assertEqual([s["outcome"] for s in it["steps"]], ["keep", None])
                    else:
                        sent = self.spoken_("reply")
                        self.assertIn(len(sent), (1, 2))
                        self.assertEqual(len(self.verbs("start")), 1)
                        self.assertEqual(it["steps"][0]["outcome"], "change")
                if not hit:
                    break
                n += 1
            points += n
        self.assertGreater(points, 30)  # 28 on the way of a Keep, 9 of a Change when written


class WordForWord(World):
    """With the setting off, the lead's brief and instructions are what they were (main, 2026-12-19, 6f6f6383)."""

    def test_the_brief_and_the_instructions_are_unchanged_with_the_setting_off(self):
        self.running()
        text = self.C.run_message(self.run_, "- hello")
        self.assertNotIn("Keep going", text)
        for path, was in (("templates/momentum.md", TEMPLATE), ("mods/tasks/bin/shepherdr_task/momentum_brief.py", BRIEF)):
            with open(os.path.join(os.path.dirname(__file__), "..", path), "rb") as f:
                now_ = f.read().split(b"\n\n\n# ---- fork: (Momentum carries work on)")[0].rstrip()
            self.assertEqual(hashlib.sha256(now_).hexdigest(), was, path)

    def test_with_it_on_the_safety_rules_stand_last_and_once(self):
        self.do("keep-going", "on")
        self.running()
        text = self.C.run_message(self.run_)
        self.assertEqual(len(re.findall("Never, whatever a space's rules say", text)), 1)
        self.assertIn("Catch up, reading only", text)
        self.assertIn("Only their tap does that", text)


TEMPLATE = "c389588297e32a9da063b80c67f1d4de482ee17580e46cff59ed901d9cd14519"
BRIEF = "a33ab8314058f1759cc10f80eb06510d0d9bac8fe853dfc7455a965436bd7b11"


if __name__ == "__main__":
    unittest.main()

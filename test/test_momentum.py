"""fork: (Momentum switch and runs) Momentum's switch and its runs (shepherdr_task/momentum.py): a real task list, schedule
and run files on disk; the clock, the spaces and the commands it runs on tasks (call) are faked."""
import home_guard  # noqa: F401  (first: a throwaway HOME for the run)
import argparse
import json
import os
import re
import unittest

import test_shepherdr_task as T

H = 3600 * 1000
MIN = 60 * 1000


class Momentum(unittest.TestCase):
    base, auto, run_cmd = T.Schedules32.setUp, T.Schedules32.auto, T.Scheduled.run_cmd

    def setUp(self):
        self.base()
        from shepherdr_task import launch, machines, momentum, scheduler
        self.M, mock = momentum, self.mock
        self.clock = self.t0 = int(__import__("datetime").datetime(2026, 12, 16, 9, 0).timestamp() * 1000)
        os.makedirs(os.path.join(self.folder, "mods", "tasks", "bin", "shepherdr_task"))
        self.tasks, self.said, self.down = {}, [], set()
        env = {"SHEPHERDR_TASK_STORE": os.path.join(self.tmp, "tasks"), "SHEPHERDR_ANALYTICS_DIR": os.path.join(self.tmp, "analytics"),
               "SHEPHERDR_TASK_SETTINGS": os.path.join(self.tmp, "settings.json"), "SHEPHERDR_BROWSER_TASK": ""}
        for p in (mock.patch.dict(os.environ, env), mock.patch.object(momentum, "now", lambda: self.clock),
                  mock.patch.object(momentum, "call", self.call), mock.patch.object(machines, "core_name", lambda: "mini"),
                  mock.patch.object(scheduler, "ensure_scheduler", lambda quiet=False: {}), mock.patch.object(launch, "_at_home", lambda f: f == "~")):
            p.start()
            self.addCleanup(p.stop)
        self.spaces_ = mock.patch.object(momentum, "all_spaces", lambda: [{"id": "far", "folder": "/srv/app", "machine": "vm", "name": "far"},
                                                                  {"id": "home", "folder": "~"}, {"id": "sp1", "folder": self.folder, "name": "app"}])
        self.spaces_.start()
        self.addCleanup(self.mock.patch.stopall)

    # ---- the world its commands reach
    def call(self, machine, argv):
        verb, ref = argv[0], argv[1]
        self.said.append((machine, *argv))
        if verb == "add":
            ref = f"W-{len(self.tasks) + 1}"
            self.tasks[ref] = {"ref": ref, "folder": argv[argv.index("--folder") + 1], "state": "todo", "status": "next", "argv": argv}
            return dict(self.tasks[ref])
        t = self.tasks.setdefault(ref, {"ref": ref, "folder": self.folder, "state": "running", "status": "working"})  # the lead's
        if ref in self.down:
            raise self.Fail(f"{machine} didn't answer.")
        if verb == "start":
            t.update(state="running", status="working", agents=[{"agent": "claude", "argv": ["claude", "--model", "opus"]}])
        elif verb == "stop":
            t.update(status="needs", stopped_by="you")
        elif verb == "reply":
            t.update(status="working", state="running")
            t.pop("stopped_by", None)
        elif verb == "reopen":
            t.update(state="todo", status="next")
        return dict(t)

    def spoken(self, *verbs):
        return [x[1:4] for x in self.said if x[1] in verbs]

    def do(self, what, title=None, **kw):
        base = dict(what=what, title=title, kind=None, focus=None, folder=self.folder, space="sp1", space_name="app", on=None, prompt_file=None,
                    effort=None, agent=None, model=None, json=True)
        out = self.io.StringIO()
        with self.redirect(out):
            self.M.cmd_momentum(argparse.Namespace(**{**base, **kw}))
        return json.loads(out.getvalue())

    def piece(self, title="Fix it", kind="focus", **kw):
        path = os.path.join(self.tmp, "brief.md")
        with open(path, "w") as f:
            f.write("Do it.")
        return self.do("piece", title, kind=kind, prompt_file=path, **{"focus": "f1" if kind == "focus" else None, **kw})

    def round(self, ms):
        """One scheduler look at that moment, with nothing of the person's since t0."""
        self.clock = ms
        report = {"started": [], "done": [], "attention": [], "fired": []}
        with self.store_mod.Store(self.store_mod.locate(self.folder)) as s:
            self.au.automations_pass(s, {}, report, last_own=self.t0)
        self.M.momentum_pass(report)
        return report["fired"]

    def running(self):
        self.do("on")
        self.round(self.t0 + 31 * MIN)
        return self.M.state()["run"]

    @property
    def st(self):
        return self.M.state()["status"]

    @property
    def run_(self):
        st = self.M.state()
        return self.M.run_of(st["run"] or st.get("lastRun"))

    # ---- the switch
    def test_off_never_runs_and_leaves_nothing_behind(self):
        self.assertEqual(self.do("show")["state"], {"on": False, "budget": "normal", "status": "off", "run": None, "since": 0, "awayMinutes": 30})
        self.do("off")
        self.assertEqual(self.auto("list")["automations"] if isinstance(self.auto("list"), dict) else self.auto("list"), [])
        self.assertEqual(self.round(self.t0 + 9 * H), [])

    def test_on_waits_then_one_run_per_absence(self):
        v = self.do("on")
        self.assertEqual((v["state"]["on"], v["state"]["status"]), (True, "waiting"))
        self.assertEqual(self.round(self.t0 + 29 * MIN), [])
        self.assertEqual(len(self.round(self.t0 + 30 * MIN)), 1)
        self.assertEqual((self.st, self.run_["why"], self.run_["budget"], self.run_["lead"]["task"].split("/")[0]), ("running", "away", "normal", "mini"))
        self.assertEqual(self.M.state()["awayAt"], self.clock)
        self.assertEqual(self.round(self.t0 + 5 * H), [])
        # off and on again counts afresh, and off never fires
        self.do("off")
        self.assertEqual((self.st, self.round(self.t0 + 9 * H)), ("off", []))
        self.do("on")
        self.assertEqual(self.round(self.t0 + 9 * H + 29 * MIN), [])
        self.assertEqual(len(self.round(self.t0 + 9 * H + 30 * MIN)), 1)

    def test_starts_after_is_the_persons(self):
        self.do("away", "60")
        self.do("on")
        self.assertEqual(self.round(self.t0 + 59 * MIN), [])
        self.do("away", "15")
        self.assertEqual(len(self.round(self.clock + 15 * MIN)), 1)
        with self.assertRaisesRegex(self.Fail, "15, 30, 60"):
            self.do("away", "5")

    def test_its_schedule_is_only_the_switchs(self):
        self.do("on")
        for sub in ("pause", "rm", "edit"):
            with self.assertRaisesRegex(self.Fail, "its switch changes it"):
                self.auto(sub, id="Momentum")

    def test_it_needs_a_space_on_a_repository_and_stays_off_without_one(self):
        with self.mock.patch.object(self.M, "all_spaces", lambda: [{"id": "home", "folder": "~"}, {"id": "far", "folder": self.folder, "machine": "vm"}]):
            with self.assertRaisesRegex(self.Fail, "needs a space on a git repository"):
                self.do("on")
        self.assertEqual(self.st, "off")

    def test_an_agent_never_changes_the_switch(self):
        with self.mock.patch.dict(os.environ, {"SHEPHERDR_BROWSER_TASK": "x"}):
            for what in sorted(self.M.PERSON):
                with self.assertRaisesRegex(self.Fail, "Only the person"):
                    self.do(what)

    # ---- pieces: effort and budget
    def test_effort_by_kind(self):
        self.running()
        self.assertEqual([self.piece()["effort"], self.piece(effort="medium")["effort"], self.piece(kind="housekeeper")["effort"],
                          self.piece(kind="housekeeper", effort="low")["effort"]], ["high", "medium", "medium", "low"])
        self.assertEqual([x[x.index("--effort") + 1] for x in self.said if x[1] == "add"], ["high", "medium", "medium", "low"])
        for kind, effort in (("housekeeper", "high"), ("focus", "low"), ("focus", "max")):
            with self.assertRaisesRegex(self.Fail, "runs on"):
                self.piece(kind=kind, effort=effort)

    def test_the_budgets_pieces(self):
        self.do("budget", "light")
        self.running()
        self.piece()
        self.assertEqual(self.piece()["left"], "0 more pieces and 2 agent-hours left")
        with self.assertRaisesRegex(self.Fail, "budget is 2 pieces"):
            self.piece()
        self.assertEqual((len(self.run_["pieces"]), len(self.tasks) - 1), (2, 2))

    def test_heavy_is_the_persons_to_pick_six_pieces_and_eight_hours(self):
        self.assertEqual(self.do("show")["state"]["budget"], "normal")  # still the default
        self.assertEqual(self.do("budget", "heavy")["state"]["budget"], "heavy")
        self.running()
        self.assertEqual(self.run_["budget"], "heavy")
        for _ in range(5):
            self.piece()
        self.assertEqual(self.piece()["left"], "0 more pieces and 8 agent-hours left")
        with self.assertRaisesRegex(self.Fail, "budget is 6 pieces"):
            self.piece()
        at = self.clock
        for i in range(1, 80):
            self.round(at + i * MIN)
        self.assertEqual((self.run_["agentHours"], self.run_["stoppedBy"], self.spoken("reply")), (7.9, None, []))
        self.round(at + 80 * MIN)  # six at work for 80 minutes: 8 hours
        self.round(at + 81 * MIN)
        self.assertEqual((self.run_["stoppedBy"], len(self.spoken("reply"))), ("budget", 6))  # each told once to wrap up

    def test_the_budgets_hours_count_working_time_and_wrap_up_once(self):
        self.do("budget", "light")
        self.running()
        a = self.piece()["task"].split("/")[1]
        b = self.piece(kind="housekeeper")["task"].split("/")[1]
        at = self.clock
        for i in range(1, 31):
            self.round(at + i * MIN)
        self.assertEqual(self.run_["agentHours"], 1.0)  # two at work for half an hour
        self.tasks[b].update(status="needs", state="running")
        for i in range(31, 61):
            self.round(at + i * MIN)
        self.assertEqual([round(p["hours"], 1) for p in self.run_["pieces"]], [1.0, 0.5])  # waiting on the person isn't work
        self.assertEqual(self.spoken("reply"), [])
        for i in range(61, 95):
            self.round(at + i * MIN)
        self.assertEqual((self.run_["stoppedBy"], self.st), ("budget", "running"))
        self.assertEqual([x[1:5] for x in self.said if x[1] == "reply"], [("reply", a, self.M.WRAP_UP, "--auto")])  # never as the person's own message
        self.assertIn("not typed by the person", self.M.WRAP_UP)
        with self.assertRaisesRegex(self.Fail, "budget"):
            self.piece()

    def test_a_long_gap_is_not_work(self):
        self.running()
        self.piece()
        self.round(self.clock + 10 * H)
        self.assertLessEqual(self.run_["agentHours"], 0.04)

    def test_a_piece_that_cant_start_gives_its_place_back(self):
        self.running()
        was = self.call
        with self.mock.patch.object(self.M, "call", lambda m, a: was(m, a) if a[0] != "start" else self.fail_()):
            with self.assertRaisesRegex(self.Fail, "couldn't start"):
                self.piece()
        self.assertEqual(self.run_["pieces"], [])

    def fail_(self):
        raise self.Fail("no room")

    # ---- pause and resume
    def test_pause_stops_each_at_once_and_resume_carries_on_those(self):
        self.running()
        a, b, c = (self.piece()["task"].split("/")[1] for _ in range(3))
        self.tasks[c].update(state="ready", status="ready", summary="All good")
        self.round(self.clock + MIN)
        self.assertEqual(self.run_["pieces"][2]["note"], "All good")
        v = self.do("pause")
        lead = self.run_["lead"]["task"].split("/")[1]
        self.assertEqual((v["state"]["status"], v["run"]["stoppedBy"]), ("paused", "paused"))
        self.assertEqual({x[1] for x in self.spoken("stop")}, {a, b, lead})
        self.assertEqual([p["status"] for p in self.run_["pieces"]], ["paused", "paused", "ready"])
        with self.assertRaisesRegex(self.Fail, "paused"):
            self.piece()
        self.said.clear()
        self.assertEqual(self.do("resume")["state"]["status"], "running")
        self.assertEqual({x[1:] for x in self.spoken("reply")}, {(a, "Carry on."), (b, "Carry on."), (lead, "Carry on.")})
        self.assertEqual((self.run_["stoppedBy"], self.run_["ended"]), (None, None))

    def test_a_task_out_of_reach_is_said_and_the_rest_still_stop(self):
        self.running()
        a, b = (self.piece()["task"].split("/")[1] for _ in range(2))
        self.down.add(a)
        v = self.do("pause")
        self.assertEqual(([x["title"] for x in v["failed"]], self.st), (["Fix it"], "paused"))
        self.assertIn(b, {x[1] for x in self.spoken("stop")})

    def test_the_next_absence_carries_a_paused_run_on_and_starts_no_second(self):
        rid = self.running()
        self.piece()
        self.do("pause")
        with self.store_mod.Store(self.store_mod.locate(self.folder)) as s:  # back since, then away again
            self.au.away_set(s.data["automations"][0])
            s.dirty = True
        before = len(self.started)
        self.assertEqual(self.round(self.clock + 31 * MIN), [])
        st = self.M.state()
        self.assertEqual((st["status"], st["run"], st["awayAt"], len(self.started)), ("running", rid, self.clock, before))

    def test_one_the_person_stopped_themself_stays_stopped(self):
        self.running()
        a, b = (self.piece()["task"].split("/")[1] for _ in range(2))
        self.tasks[a].update(status="needs", stopped_by="you")
        self.do("pause")
        self.do("resume")
        self.assertNotIn(a, {x[1] for x in self.spoken("reply")})

    def test_off_while_running_stops_them_and_keeps_the_run(self):
        rid = self.running()
        a = self.piece()["task"].split("/")[1]
        v = self.do("off")
        self.assertEqual((v["state"]["status"], v["state"]["lastRun"], v["state"]["run"]), ("off", rid, None))
        self.assertIn(a, {x[1] for x in self.spoken("stop")})
        self.assertTrue(self.M.run_of(rid)["ended"])

    # ---- a plan's limit
    def limited(self, by="limit", why="Usage limit reached"):
        self.running()
        a, b = (self.piece()["task"].split("/")[1] for _ in range(2))
        self.tasks[a].update(status="needs", stopped_by=by, stopped_why=why)
        self.round(self.clock + MIN)
        return a, b

    def test_a_limit_starts_nothing_until_start_again(self):
        a, b = self.limited()
        self.assertEqual((self.st, self.run_["stoppedBy"], self.M.state()["limit"]["plan"]), ("limit", "limit", True))
        self.assertEqual(self.spoken("stop"), [])  # the others finish what they have
        with self.assertRaisesRegex(self.Fail, "Never use another agent"):
            self.piece()
        for verb in ("resume", "pause"):
            with self.assertRaises(self.Fail):
                self.do(verb)
        with self.store_mod.Store(self.store_mod.locate(self.folder)) as s:
            self.au.away_set(s.data["automations"][0])
            s.dirty = True
        self.assertEqual((self.round(self.clock + 9 * H), self.st, self.spoken("reply")), ([], "limit", []))
        self.said.clear()
        self.assertEqual(self.do("start-again")["state"]["status"], "running")
        self.assertEqual(self.spoken("reply", "start"), [("reply", a, "Carry on.")])

    def test_a_provider_that_refused_stops_it_too_but_is_not_called_a_plans_limit(self):
        self.limited("error", "Signed out")
        self.assertEqual((self.st, self.M.state()["limit"]["plan"]), ("limit", False))

    def test_another_error_is_that_piece_alone(self):
        self.limited("error", "Connection dropped")
        self.assertEqual((self.st, self.run_["pieces"][0]["status"]), ("running", "stopped"))

    def test_a_limit_on_the_lead_counts(self):
        self.running()
        lead = self.run_["lead"]["task"].split("/")[1]
        self.round(self.clock + MIN)
        self.tasks[lead].update(status="needs", stopped_by="limit", stopped_why="Usage limit reached")
        self.round(self.clock + MIN)
        self.assertEqual(self.st, "limit")
        # it paused its own schedule (tick.py); Start again sets that right for the next absence
        with self.store_mod.Store(self.store_mod.locate(self.folder)) as s:
            s.data["automations"][0]["paused"] = True
            s.dirty = True
        self.do("start-again")
        with self.store_mod.Store(self.store_mod.locate(self.folder)) as s:
            self.assertFalse(s.data["automations"][0]["paused"])

    # ---- the end of a run
    def test_it_ends_when_the_lead_and_every_piece_are_done_working(self):
        rid = self.running()
        a = self.piece()["task"].split("/")[1]
        lead = self.run_["lead"]["task"].split("/")[1]
        self.tasks[lead].update(state="ready", status="ready", proof={"id": "page-1", "title": "Momentum"})
        self.round(self.clock + MIN)
        self.assertEqual(self.st, "running")
        self.tasks[a].update(state="ready", status="ready")
        self.round(self.clock + MIN)
        st = self.M.state()
        self.assertEqual((st["status"], st["run"], st["lastRun"], "awayAt" in st), ("waiting", None, rid, False))
        self.assertEqual((self.M.run_of(rid)["page"], bool(self.M.run_of(rid)["ended"])), ("page-1", True))

    def test_a_lead_that_only_waits_keeps_its_run_for_its_report(self):
        rid = self.running()
        a = self.piece()["task"].split("/")[1]
        self.tasks[a].update(state="ready", status="ready")
        self.round(self.clock + MIN)
        self.tasks[self.run_["lead"]["task"].split("/")[1]].update(status="needs")
        self.round(self.clock + MIN)
        self.assertEqual(self.st, "running")
        self.do("page", "page-2")
        self.assertEqual(self.run_["page"], "page-2")
        self.round(self.clock + 31 * MIN)
        self.assertEqual((self.st, self.M.run_of(rid)["page"]), ("waiting", "page-2"))
        self.do("page", "page-3")  # written just after
        self.assertEqual(self.M.run_of(rid)["page"], "page-3")

    def test_a_lead_that_died_ends_the_run_and_says_why(self):
        rid = self.running()
        self.round(self.clock + MIN)
        self.tasks[self.run_["lead"]["task"].split("/")[1]].update(status="needs", stopped_by="error", stopped_why="Its agent is no longer running.")
        self.round(self.clock + MIN)
        self.assertEqual((self.st, self.M.run_of(rid)["error"]), ("waiting", "Its agent is no longer running."))

    def test_run_now_is_manual_and_never_twice(self):
        with self.assertRaises(self.Fail):
            self.auto("run-now", id="Momentum")
        self.do("on")
        self.auto("run-now", id="Momentum")
        self.assertEqual((self.run_["why"], "awayAt" in self.M.state()), ("manual", False))
        with self.assertRaisesRegex(self.Fail, "no second run"):
            self.auto("run-now", id="Momentum")

    # ---- Run now, by hand
    def back(self):
        """The person was back since, then away again from here."""
        self.t0 = self.clock

    def finish(self):
        for t in self.tasks.values():
            t.update(state="ready", status="ready")
        self.tasks.setdefault(self.run_["lead"]["task"].split("/")[1], {"ref": "L", "folder": self.folder}).update(state="ready", status="ready")
        self.round(self.clock + MIN)

    def test_run_now_with_the_switch_never_turned_on_does_one_run_and_leaves_it_off(self):
        v = self.do("run-now")
        self.assertEqual((v["state"]["on"], v["state"]["status"], v["run"]["why"], v["run"]["budget"]), (False, "running", "manual", "normal"))
        self.assertEqual((len(self.started), self.started[0][2]), (1, "sp1"))
        self.assertNotIn("awayAt", v["state"])
        self.piece()
        self.finish()
        st = self.M.state()
        self.assertEqual((st["on"], st["status"], st["run"], st["lastRun"]), (False, "off", None, v["run"]["id"]))
        self.back()
        self.assertEqual((self.round(self.clock + 9 * H), self.st, len(self.started)), ([], "off", 1))

    def test_its_lead_gets_the_same_brief_and_hears_who_started_it(self):
        from shepherdr_task.momentum_brief import lead_brief
        rid = self.do("run-now")["run"]["id"]
        with self.store_mod.Store(self.store_mod.locate(self.folder), write=False) as s:
            prompt = s.data["tasks"][-1]["prompt"]
        self.assertTrue(prompt.startswith(lead_brief(rid, "normal").rstrip()))
        self.assertIn("the person tapped Run now", prompt)

    def test_run_now_while_waiting_then_the_next_absence_starts_one_as_before(self):
        self.do("on")
        self.clock += 5 * MIN
        first = self.do("run-now")["run"]["id"]
        self.assertEqual(self.round(self.clock + MIN), [])  # they are there: it goes on
        self.assertEqual((self.st, "awayAt" in self.M.state()), ("running", False))
        self.finish()
        self.assertEqual(self.st, "waiting")
        self.back()
        self.assertEqual(self.round(self.clock + 29 * MIN), [])
        self.assertEqual(len(self.round(self.clock + MIN)), 1)
        self.assertEqual((self.run_["why"], self.run_["id"] != first), ("away", True))

    def test_leaving_a_run_started_by_hand_starts_no_second_and_asks_when_back(self):
        self.do("on")
        rid = self.do("run-now")["run"]["id"]
        self.assertEqual(self.round(self.t0 + 31 * MIN), [])
        st = self.M.state()
        self.assertEqual((st["status"], st["run"], st["awayAt"], len(self.started)), ("running", rid, self.clock, 1))

    def test_two_taps_at_once_start_one(self):
        import threading
        got = []
        def tap():
            try:
                got.append(self.M.run_now())
            except Exception as e:
                got.append(e)
        ts = [threading.Thread(target=tap) for _ in range(4)]
        [t.start() for t in ts]
        [t.join() for t in ts]
        self.assertEqual((got, len(self.started)), ([[]] * 4, 1))
        self.do("run-now")  # and a late one
        self.assertEqual(len(self.started), 1)

    def test_run_now_is_refused_while_paused(self):
        self.do("run-now")
        self.do("pause")
        with self.assertRaisesRegex(self.Fail, "Resume"):
            self.do("run-now")
        self.assertEqual((self.do("resume")["state"]["status"], len(self.started)), ("running", 1))

    def test_run_now_never_gets_past_a_limit_not_by_the_switch_either(self):
        self.limited()
        ways = [lambda: self.do("run-now"), lambda: self.auto("run-now", id="Momentum")]
        def refused():
            for way in ways:
                with self.assertRaisesRegex(self.Fail, "Start again"):
                    way()
        refused()
        self.assertEqual(self.do("off")["state"]["status"], "off")
        refused()
        self.assertEqual(self.do("on")["state"]["status"], "limit")
        refused()
        self.back()
        self.assertEqual((self.round(self.clock + H), len(self.started)), ([], 1))
        self.assertEqual(self.do("start-again")["state"]["status"], "waiting")
        self.do("run-now")
        self.assertEqual((self.st, len(self.started)), ("running", 2))

    def test_a_limit_in_a_run_by_hand_with_the_switch_off(self):
        self.do("run-now")
        a = self.piece()["task"].split("/")[1]
        self.tasks[a].update(status="needs", stopped_by="limit", stopped_why="Usage limit reached")
        self.round(self.clock + MIN)
        self.assertEqual(self.st, "limit")
        v = self.do("start-again")
        self.assertEqual((v["state"]["status"], v["state"]["on"], "limit" in v["state"]), ("running", False, False))
        self.finish()
        self.back()
        self.assertEqual((self.st, self.round(self.clock + 9 * H)), ("off", []))

    def test_start_again_after_switching_off_only_lets_one_start(self):
        self.limited()
        self.do("off")
        self.assertEqual((self.do("start-again")["state"]["status"], len(self.started)), ("off", 1))
        self.do("run-now")
        self.assertEqual((self.st, self.M.state()["on"], len(self.started)), ("running", False, 2))

    def test_the_switch_during_a_run_by_hand(self):
        rid = self.do("run-now")["run"]["id"]
        a = self.piece()["task"].split("/")[1]
        v = self.do("on")  # on: the run goes on, and the next absence counts again
        self.assertEqual((v["state"]["on"], v["state"]["status"], v["state"]["run"]), (True, "running", rid))
        self.assertEqual(self.do("off")["state"]["status"], "off")
        self.assertIn(a, {x[1] for x in self.spoken("stop")})
        self.assertTrue(self.M.run_of(rid)["ended"])

    def test_stop_with_the_switch_already_off(self):
        rid = self.do("run-now")["run"]["id"]
        a = self.piece()["task"].split("/")[1]
        self.do("off")
        self.assertEqual((self.st, bool(self.M.run_of(rid)["ended"])), ("off", True))
        self.assertIn(a, {x[1] for x in self.spoken("stop")})

    def test_paused_while_it_was_starting_its_lead_stops_too(self):
        was = self.M.fired
        def fired(*a, **kw):
            self.M.pause()  # another device's tap, before there is a lead to stop
            was(*a, **kw)
        with self.mock.patch.object(self.M, "fired", fired):
            self.do("run-now")
        lead = self.run_["lead"]["task"].split("/")[1]
        self.assertEqual((self.st, [x[1] for x in self.spoken("stop")]), ("paused", [lead]))
        self.do("resume")
        self.assertEqual((self.st, self.spoken("reply")), ("running", [("reply", lead, "Carry on.")]))

    def test_one_that_cant_start_says_why_and_leaves_nothing_running(self):
        def no(*a, **kw):
            raise self.Fail("claude isn't installed")
        with self.mock.patch.object(self.au, "begin", no), self.assertRaisesRegex(self.Fail, "couldn't start: claude isn't installed"):
            self.do("run-now")
        self.assertEqual((self.st, self.M.state()["run"], self.run_["error"]), ("off", None, "claude isn't installed"))
        with self.mock.patch.object(self.au, "fire", lambda *a, **kw: 1 / 0), self.assertRaises(ZeroDivisionError):
            self.do("run-now")
        self.assertEqual((self.st, self.M.state()["run"]), ("off", None))
        with self.mock.patch.object(self.M, "all_spaces", lambda: []), self.assertRaisesRegex(self.Fail, "needs a space on a git repository"):
            self.do("run-now")
        self.do("run-now")
        self.assertEqual(self.st, "running")

    def test_an_agent_never_starts_one_either_way(self):
        self.do("on")
        with self.mock.patch.dict(os.environ, {"SHEPHERDR_BROWSER_TASK": "x"}):
            with self.assertRaisesRegex(self.Fail, "Only the person"):
                self.do("run-now")
            with self.assertRaisesRegex(self.Fail, "Only the person"):
                self.auto("run-now", id="Momentum")
        self.assertEqual((self.st, self.started), ("waiting", []))

    def test_the_spaces_are_the_apps_own_list_not_the_older_one(self):
        self.spaces_.stop()
        from shepherdr_task import base
        state = os.path.join(self.tmp, "state")
        d = os.path.join(state, "herdr-core", base.SESSION)
        os.makedirs(d)
        docs = {"herdr-app": {"value": {"spaces": [{"id": "old", "folder": "/old"}]}}, "shepherdr": {"value": {"spaces": [{"id": "new", "folder": "/new"}]}}}
        with open(os.path.join(d, "docs.json"), "w") as f:
            json.dump(docs, f)
        with self.mock.patch.dict(os.environ, {"XDG_STATE_HOME": state}):
            self.assertEqual([x["id"] for x in self.M.all_spaces()], ["new"])

    # ---- the lead's brief
    def test_the_brief_puts_the_memory_first_and_names_the_budget(self):
        from shepherdr_task.momentum_brief import lead_brief
        b = lead_brief("r1", "normal")
        self.assertLess(b.index("memory.json"), b.index("Housekeeper"))
        self.assertIn("- far: --space far --folder /srv/app --on vm", b)
        for words in ("at most 4 pieces and 6 agent-hours", "momentum piece", "never merge", "on another agent", "momentum page", "read a plan's usage"):
            self.assertIn(words, b)
        # what is only the person's machine's stays out of the code
        with open(os.path.join(os.path.dirname(self.M.__file__), "momentum_brief.py")) as f:
            self.assertIsNone(re.search(r"\b\d+\.\d+\.\d+\.\d+\b", f.read()))

    def test_the_service_has_the_same_numbers(self):
        root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
        with open(os.path.join(root, "service", "momentum", "state.ts")) as f:
            ts = f.read()
        for k, b in self.M.BUDGETS.items():
            self.assertIn(f"{k}: {{ pieces: {b['pieces']}, hours: {b['hours']} }}", ts)


if __name__ == "__main__":
    unittest.main()

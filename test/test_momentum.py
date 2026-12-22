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
        from shepherdr_task import launch, machines, momentum, momentum_chat, news, scheduler
        self.M, self.C, mock = momentum, momentum_chat, self.mock
        self.clock = self.t0 = int(__import__("datetime").datetime(2026, 12, 16, 9, 0).timestamp() * 1000)
        os.makedirs(os.path.join(self.folder, "mods", "tasks", "bin", "shepherdr_task"))
        self.tasks, self.said, self.down = {}, [], set()
        # the Momentum space's agent: its terminal (hc get), what each run started it with, what was typed to it
        self.lead, self.opened, self.typed, self.hc, self.as_lead = None, [], [], [], False
        env = {"SHEPHERDR_TASK_STORE": os.path.join(self.tmp, "tasks"), "SHEPHERDR_ANALYTICS_DIR": os.path.join(self.tmp, "analytics"),
               "SHEPHERDR_TASK_SETTINGS": os.path.join(self.tmp, "settings.json"), "SHEPHERDR_BROWSER_TASK": ""}
        for p in (mock.patch.dict(os.environ, env), mock.patch.object(momentum, "now", lambda: self.clock),
                  mock.patch.object(momentum, "call", self.call), mock.patch.object(machines, "core_name", lambda: "mini"),
                  mock.patch.object(momentum_chat, "now", lambda: self.clock), mock.patch.object(momentum_chat, "terminal", lambda x=None: self.lead),
                  mock.patch.object(momentum_chat, "launch", self.launch_), mock.patch.object(momentum_chat, "sh", self.sh_),
                  mock.patch.object(momentum_chat, "caller_is_lead", lambda: self.as_lead), mock.patch.object(news, "person_send", self.person_),
                  mock.patch.object(news, "typing", lambda address, k=None, there=None: None),
                  mock.patch.object(scheduler, "ensure_scheduler", lambda quiet=False: {}), mock.patch.object(launch, "_at_home", lambda f: f == "~")):
            p.start()
            self.addCleanup(p.stop)
        self.spaces_ = mock.patch.object(momentum, "all_spaces", lambda: [{"id": "far", "folder": "/srv/app", "machine": "vm", "name": "far"},
                                                                  {"id": "home", "folder": "~"}, {"id": "sp1", "folder": self.folder, "name": "app"}])
        self.spaces_.start()
        self.addCleanup(self.mock.patch.stopall)

    # ---- its space's agent
    def launch_(self, run, words="", again=False):
        self.opened.append((run["id"], words, again))
        self.lead = {"address": f"t{len(self.opened)}", "state": "live", "turn": 1, "status": {"state": "working"}, "foreground": {"name": "claude"},
                     "labels": {"shepherdr.role": "coordinator", "shepherdr.coordinator.space": "momentum", "shepherdr.agent": "claude"}}
        return self.lead["address"]

    def sh_(self, argv, **kw):
        self.hc.append(tuple(argv[1:3]))
        if argv[1] == "interrupt":
            self.lead["status"] = {"state": "idle"}
        return self.mock.Mock(returncode=0, stdout="{}", stderr="")

    def person_(self, address, text):
        self.typed.append((address, text))
        self.lead["status"] = {"state": "working"}
        return "sent"

    def rests(self, state="idle"):
        self.lead["status"] = {"state": state}

    def report(self, page="page-1"):
        """The lead hands its report in and ends its turn."""
        v = self.do("report", page)
        self.rests()
        return v

    # ---- the world its commands reach
    def call(self, machine, argv):
        verb, ref = argv[0], argv[1]
        self.said.append((machine, *argv))
        if verb == "add":
            ref = f"W-{len(self.tasks) + 1}"
            self.tasks[ref] = {"ref": ref, "folder": argv[argv.index("--folder") + 1], "state": "todo", "status": "next", "argv": argv}
            return dict(self.tasks[ref])
        t = self.tasks.setdefault(ref, {"ref": ref, "folder": self.folder, "state": "running", "status": "working"})  # an old run's lead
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
        as_lead, self.as_lead = self.as_lead, self.as_lead or what in ("piece", "page", "report")
        try:
            with self.redirect(out):
                self.M.cmd_momentum(argparse.Namespace(**{**base, **kw}))
        finally:
            self.as_lead = as_lead
        return json.loads(out.getvalue())

    def list_(self, write=True):
        """The task list the switch's schedule is kept with: the Momentum space's own."""
        return self.store_mod.Store(self.store_mod.locate(self.C.folder()), write=write)

    def piece(self, title="Fix it", kind="focus", **kw):
        path = os.path.join(self.tmp, "brief.md")
        with open(path, "w") as f:
            f.write("Do it.")
        return self.do("piece", title, kind=kind, prompt_file=path, **{"focus": "f1" if kind == "focus" else None, **kw})

    def round(self, ms):
        """One scheduler look at that moment, with nothing of the person's since t0."""
        self.clock = ms
        report = {"started": [], "done": [], "attention": [], "fired": []}
        for folder in dict.fromkeys((self.C.folder(), self.folder)):
            with self.store_mod.Store(self.store_mod.locate(folder)) as s:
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
        self.assertEqual((self.st, self.run_["why"], self.run_["budget"], self.run_["lead"]["task"]), ("running", "away", "normal", "chat:momentum"))
        self.assertEqual((self.opened, self.started), ([(self.run_["id"], "", False)], []))  # its chat's agent, and no task
        self.assertEqual(self.M.state()["awayAt"], self.clock)
        self.assertEqual(self.round(self.t0 + 5 * H), [])
        # off and on again counts afresh, and off never fires
        self.do("stop")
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
                self.auto(sub, id="Momentum", folder=self.C.folder())

    def test_its_schedule_moves_from_a_repositorys_list_to_its_own_space(self):
        with self.store_mod.Store(self.store_mod.locate(self.folder)) as s:
            s.data["automations"] = [{"id": 1, "title": "Momentum", "momentum": True, "paused": True}, {"id": 2, "title": "Mine", "paused": True}]
            s.dirty = True
        with self.M.changing() as (st, _):
            st["folder"], st["space"] = self.store_mod.locate(self.folder)["folder"], "sp1"
        self.do("on")
        with self.store_mod.Store(self.store_mod.locate(self.folder), write=False) as s:
            self.assertEqual([a["title"] for a in s.data["automations"]], ["Mine"])
        with self.list_(False) as s:
            self.assertEqual([(a["title"], a["paused"], a["space"]) for a in s.data["automations"]], [("Momentum", False, "momentum")])

    def test_an_agent_never_changes_the_switch(self):
        with self.mock.patch.dict(os.environ, {"SHEPHERDR_BROWSER_TASK": "x"}):
            for what in sorted(self.M.PERSON):
                with self.assertRaisesRegex(self.Fail, "Only the person"):
                    self.do(what)
        self.as_lead = True  # nor its own lead, whatever it is asked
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
        self.assertEqual((len(self.run_["pieces"]), len(self.tasks)), (2, 2))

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

    # ---- fork: (Shepherdr review) a start that goes wrong half way
    def slow_(self, verb):
        """That command does its work, but its answer comes too late (call()'s time limit)."""
        was = self.call

        def late(m, a):
            v = was(m, a)
            if a[0] == verb:
                raise self.M.NoAnswer("shepherdr-task didn't answer.")
            return v
        return self.mock.patch.object(self.M, "call", late)

    def test_a_start_that_answered_too_late_still_counts(self):
        self.do("budget", "light")
        self.running()
        with self.slow_("start"), self.assertRaisesRegex(self.Fail, "still counts"):
            self.piece()
        self.assertEqual([p["task"] for p in self.run_["pieces"]], ["mini/W-1"])  # its agent is at work
        self.round(self.clock + 10 * MIN)
        self.round(self.clock + 2 * MIN)
        self.assertEqual((self.run_["pieces"][0]["status"], self.run_["pieces"][0]["hours"] > 0), ("working", True))
        self.piece()
        with self.assertRaisesRegex(self.Fail, "budget is 2 pieces"):
            self.piece()
        self.do("pause")
        self.assertEqual({x[1] for x in self.spoken("stop")}, {"W-1", "W-2"})

    def test_a_start_that_answered_too_late_and_never_began_gives_its_place_back(self):
        self.running()
        was = self.call

        def late(m, a):
            if a[0] == "start":
                raise self.M.NoAnswer("shepherdr-task didn't answer.")
            return was(m, a)
        with self.mock.patch.object(self.M, "call", late), self.assertRaises(self.Fail):
            self.piece()
        self.round(self.clock + 10 * MIN)  # still To do on its list
        self.assertEqual(self.run_["pieces"], [])

    def test_a_piece_whose_command_was_cut_off_never_holds_the_run_open(self):
        self.running()
        was = self.call
        for verb in ("add", "start"):
            def cut(m, a):
                if a[0] == verb:
                    raise KeyboardInterrupt  # its agent's CLI gave up on the command and ended it
                return was(m, a)
            with self.mock.patch.object(self.M, "call", cut), self.assertRaises(KeyboardInterrupt):
                self.piece()
        self.assertEqual([p["status"] for p in self.run_["pieces"]], ["starting", "starting"])
        self.report()
        for i in range(1, 12):
            self.round(self.clock + MIN)
        self.assertEqual((self.st, self.run_["pieces"]), ("waiting", []))

    def test_stopped_or_paused_while_a_piece_was_starting_stops_it_too(self):
        for tap, late in (("pause", False), ("stop", False), ("pause", True), ("stop", True)):
            with self.subTest(tap=tap, late=late):
                if self.st != "off":
                    self.do("stop")
                self.do("run-now")
                rid, was, self.said = self.run_["id"], self.call, []

                def starts(m, a):
                    v = was(m, a)
                    if a[0] == "start":
                        self.as_lead = False  # the person's tap
                        self.do(tap)
                        self.as_lead = True
                        if late:
                            raise self.M.NoAnswer("shepherdr-task didn't answer.")
                    return v
                with self.mock.patch.object(self.M, "call", starts), self.redirect(self.io.StringIO()):
                    try:
                        self.piece()
                    except self.Fail:
                        self.assertTrue(late)
                ref = f"W-{len(self.tasks)}"
                self.assertEqual([x[1] for x in self.spoken("stop")], [ref])
                self.assertNotEqual(self.M.run_of(rid)["pieces"][0]["status"], "starting")

    def test_one_still_queued_when_the_hours_are_used_doesnt_start_any_more(self):
        self.do("budget", "light")
        self.running()
        self.piece()
        b = self.piece()["task"].split("/")[1]
        self.tasks[b].update(state="queued", status="queued")
        at = self.clock
        for i in range(1, 125):
            self.round(at + i * MIN)
        self.assertEqual(self.run_["stoppedBy"], "budget")
        self.assertEqual([x[1] for x in self.spoken("reopen")], [b])
        self.assertEqual([p["status"] for p in self.run_["pieces"]], ["working", "paused"])

    def test_a_bigger_budget_picked_meanwhile_wraps_up_at_its_own_end(self):
        self.do("budget", "light")
        self.running()
        self.piece(), self.piece()
        at = self.clock
        for i in range(1, 62):
            self.round(at + i * MIN)
        self.assertEqual((self.run_["stoppedBy"], len(self.spoken("reply"))), ("budget", 2))
        self.do("budget", "normal")
        self.assertIsNone(self.run_["stoppedBy"])  # it isn't used up any more
        self.piece()
        for i in range(62, 200):
            self.round(at + i * MIN)
        self.assertEqual((self.run_["stoppedBy"], len(self.spoken("reply"))), ("budget", 5))

    def test_a_machine_that_doesnt_answer_is_asked_once_a_minute_not_every_round(self):
        self.running()
        self.piece(on="vm")
        self.down.add("W-1")
        self.round(self.clock + 2 * MIN)
        self.said.clear()
        for _ in range(8):  # two minutes of rounds
            self.round(self.clock + 15000)
        self.assertEqual(len(self.spoken("show")), 2)

    # ---- pause and resume
    def test_pause_stops_each_at_once_and_resume_carries_on_those(self):
        self.running()
        a, b, c = (self.piece()["task"].split("/")[1] for _ in range(3))
        self.tasks[c].update(state="ready", status="ready", summary="All good")
        self.round(self.clock + MIN)
        self.assertEqual(self.run_["pieces"][2]["note"], "All good")
        v = self.do("pause")
        self.assertEqual((v["state"]["status"], v["run"]["stoppedBy"]), ("paused", "paused"))
        self.assertEqual(({x[1] for x in self.spoken("stop")}, self.hc), ({a, b}, [("interrupt", "t1")]))
        self.assertEqual([p["status"] for p in self.run_["pieces"]], ["paused", "paused", "ready"])
        with self.assertRaisesRegex(self.Fail, "paused"):
            self.piece()
        self.said.clear()
        self.assertEqual(self.do("resume")["state"]["status"], "running")
        self.assertEqual({x[1:] for x in self.spoken("reply")}, {(a, "Carry on."), (b, "Carry on.")})
        self.assertEqual(self.typed, [("t1", "Carry on.")])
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
        with self.list_() as s:  # back since, then away again
            self.au.away_set(s.data["automations"][0])
            s.dirty = True
        self.assertEqual(self.round(self.clock + 31 * MIN), [])
        st = self.M.state()
        self.assertEqual((st["status"], st["run"], st["awayAt"], len(self.opened)), ("running", rid, self.clock, 1))

    def test_one_the_person_stopped_themself_stays_stopped(self):
        self.running()
        a, b = (self.piece()["task"].split("/")[1] for _ in range(2))
        self.tasks[a].update(status="needs", stopped_by="you")
        self.do("pause")
        self.do("resume")
        self.assertNotIn(a, {x[1] for x in self.spoken("reply")})

    def test_stop_while_running_stops_them_and_keeps_the_run(self):
        rid = self.running()
        a = self.piece()["task"].split("/")[1]
        v = self.do("stop")
        self.assertEqual((v["state"]["status"], v["state"]["lastRun"], v["state"]["run"]), ("off", rid, None))
        self.assertIn(a, {x[1] for x in self.spoken("stop")})
        self.assertTrue(self.M.run_of(rid)["ended"])

    # ---- fork: (Off lets running work finish) switched off while a run is on
    def told(self):
        """What its lead hears from Shepherdr (news.news_send: only while it rests), in a list."""
        said = []

        def send(to, text):
            if self.lead["status"]["state"] != "idle":
                return False
            said.append(text)
            self.lead["status"] = {"state": "working"}
            return True
        p = self.mock.patch("shepherdr_task.news.news_send", send)
        p.start()
        self.addCleanup(p.stop)
        return said

    def test_off_lets_what_is_at_work_finish_the_report_come_and_then_rests_at_off(self):
        said = self.told()
        rid = self.running()
        a, b = (self.piece()["task"].split("/")[1] for _ in range(2))
        v = self.do("off")
        self.assertEqual((v["state"]["on"], v["state"]["status"], v["state"]["run"], bool(v["run"]["finishing"])), (False, "running", rid, True))
        self.assertEqual((self.spoken("stop", "reopen"), self.hc), ([], []))  # nobody was stopped
        with self.assertRaisesRegex(self.Fail, "turned Momentum off: start nothing new"):
            self.piece()
        self.assertEqual((len(self.tasks), said), (2, []))  # its lead is in the middle of a turn
        self.rests()
        self.round(self.clock + MIN)
        self.assertEqual(said, [self.M.SWITCHED_OFF])
        self.do("off")  # once more, from another device: the same, and it isn't told twice
        for r in (a, b):
            self.tasks[r].update(state="ready", status="ready")
            self.rests()
            self.round(self.clock + MIN)
            self.assertEqual(self.st, "running")  # its report is still to come
        self.report("page-1")
        self.round(self.clock + MIN)
        st = self.M.state()
        self.assertEqual((st["status"], st["on"], st["run"], st["lastRun"], self.M.run_of(rid)["page"], self.M.run_of(rid)["stoppedBy"]), ("off", False, None, rid, "page-1", None))
        self.back()
        self.assertEqual((self.round(self.clock + 9 * H), len(self.opened), len(said), self.spoken("stop")), ([], 1, 1, []))

    def test_the_next_absence_starts_nothing_while_it_finishes(self):
        self.told()
        rid = self.running()
        self.piece()
        self.do("off")
        self.back()
        self.assertEqual((self.round(self.clock + 2 * H), self.M.state()["run"], len(self.opened)), ([], rid, 1))
        self.do("run-now")  # nor does a tap start a second beside it
        self.assertEqual((self.M.state()["run"], len(self.opened)), (rid, 1))

    def test_stop_run_while_it_finishes_stops_them_at_once(self):
        rid = self.running()
        a = self.piece()["task"].split("/")[1]
        self.do("off")
        v = self.do("stop")
        self.assertEqual((v["state"]["status"], v["state"]["on"], v["state"]["run"], bool(self.M.run_of(rid)["ended"])), ("off", False, None, True))
        self.assertEqual(([x[1] for x in self.spoken("stop")], self.hc), ([a], [("interrupt", "t1")]))

    def test_a_piece_starting_as_it_goes_off_finishes(self):
        self.told()
        for late in (False, True):
            with self.subTest(late=late):
                if self.st != "off":
                    self.do("stop")
                self.do("on")
                self.do("run-now")
                was, self.said = self.call, []

                def starts(m, a):
                    v = was(m, a)
                    if a[0] == "start":
                        self.as_lead = False
                        self.do("off")
                        self.as_lead = True
                        if late:
                            raise self.M.NoAnswer("shepherdr-task didn't answer.")
                    return v
                with self.mock.patch.object(self.M, "call", starts), self.redirect(self.io.StringIO()):
                    try:
                        self.piece()
                    except self.Fail:
                        self.assertTrue(late)
                self.round(self.clock + 2 * MIN)
                self.assertEqual((self.spoken("stop", "reopen"), self.st, [p["status"] for p in self.run_["pieces"]]), ([], "running", ["working"]))

    def test_one_still_queued_goes_back_and_starts_when_it_is_on_again(self):
        said = self.told()
        rid = self.running()
        self.piece()
        b = self.piece()["task"].split("/")[1]
        self.tasks[b].update(state="queued", status="queued")
        self.round(self.clock + MIN)
        self.do("off")
        self.assertEqual(([x[1] for x in self.spoken("reopen")], [p["status"] for p in self.run_["pieces"]]), ([b], ["working", "paused"]))
        self.round(self.clock + MIN)
        self.said.clear()
        v = self.do("on")
        self.assertEqual((v["state"]["on"], v["state"]["status"], v["state"]["run"], "finishing" in v["run"]), (True, "running", rid, False))
        self.assertEqual([x[1] for x in self.spoken("start")], [b])
        self.rests()
        self.round(self.clock + MIN)
        self.assertEqual((said, [p["status"] for p in self.run_["pieces"]]), ([self.M.SWITCHED_OFF + "\n" + self.M.SWITCHED_ON], ["working", "working"]))
        self.piece()  # a normal run again
        self.back()
        self.assertEqual((self.round(self.clock + H), self.M.state()["run"], len(self.opened)), ([], rid, 1))
        self.finish()
        self.assertEqual(self.st, "waiting")

    def test_one_whose_start_is_queued_as_it_goes_off_goes_back_too(self):
        self.running()
        was = self.call

        def starts(m, a):
            v = was(m, a)
            if a[0] == "start":
                self.tasks[a[1]].update(state="queued", status="queued")
                self.as_lead = False
                self.do("off")
                self.as_lead = True
                return {**v, "queued": True}
            return v
        with self.mock.patch.object(self.M, "call", starts):
            self.piece()
        self.assertEqual(([x[1] for x in self.spoken("reopen")], self.run_["pieces"][0]["held"]), (["W-1"], "queued"))

    def test_off_while_paused_stays_paused_and_resume_starts_nothing_new(self):
        rid = self.running()
        a = self.piece()["task"].split("/")[1]
        b = self.piece()["task"].split("/")[1]
        self.tasks[b].update(state="queued", status="queued")
        self.round(self.clock + MIN)
        self.do("pause")
        v = self.do("off")
        self.assertEqual((v["state"]["on"], v["state"]["status"], v["state"]["run"]), (False, "paused", rid))
        self.back()
        self.assertEqual((self.round(self.clock + 9 * H), self.st, self.spoken("reply")), ([], "paused", []))  # nothing carries it on by itself
        self.said.clear()
        self.assertEqual(self.do("resume")["state"]["status"], "running")
        self.assertEqual(self.spoken("reply", "start"), [("reply", a, "Carry on.")])
        with self.assertRaisesRegex(self.Fail, "start nothing new"):
            self.piece()
        self.finish()
        self.assertEqual((self.st, self.M.state()["run"]), ("off", None))

    def test_off_at_a_limit_lets_the_others_finish_and_start_again_carries_on_what_it_cut(self):
        said = self.told()
        a, b = self.limited()
        self.do("off")
        self.round(self.clock + MIN)
        self.assertEqual((self.st, self.M.state()["on"], self.spoken("stop")), ("limit", False, []))
        self.assertEqual(self.do("start-again")["state"]["status"], "running")
        self.assertEqual([x[1] for x in self.spoken("reply")], [a])
        self.finish()
        self.assertEqual((self.st, "limit" in self.M.state()), ("off", False))
        self.assertLessEqual(len(said), 1)

    def test_a_lead_at_its_limit_is_sent_nothing(self):
        said = self.told()
        self.running()
        self.round(self.clock + MIN)
        back = self.cut_off(code="usage_limit_exceeded")
        self.round(self.clock + MIN)
        self.do("off")
        self.round(self.clock + MIN)
        back()
        self.assertEqual((self.st, said), ("limit", []))

    def test_off_before_its_lead_started_ends_it(self):
        self.do("on")
        self.auto("run-now", id="Momentum", folder=self.C.folder())
        self.assertEqual(self.do("off")["state"]["status"], "off")
        self.round(self.clock + MIN)
        self.assertEqual(self.opened, [])

    def test_off_with_no_piece_started_waits_for_no_report(self):
        said = self.told()
        self.running()
        self.do("off")
        self.rests()
        self.round(self.clock + MIN)
        self.assertEqual(said, [self.M.SWITCHED_OFF])
        self.rests()
        for _ in range(4):
            self.round(self.clock + MIN)
        self.assertEqual(self.st, "off")

    def test_an_old_runs_lead_is_told_as_a_task(self):
        self.old_run()
        self.do("off")
        self.round(self.clock + MIN)
        self.assertEqual([x[1:5] for x in self.said if x[1] == "reply"], [("reply", "APP-9", self.M.SWITCHED_OFF, "--auto")])
        self.assertNotIn("tell", self.run_)

    def test_its_instructions_say_what_off_means(self):
        root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        with open(os.path.join(root, "templates", "momentum.md"), encoding="utf-8") as f:
            text = f.read()
        for words in ("turn the switch off while a run is on", "Nothing is stopped", "Start nothing new then", "Pause, Stop run or Run now"):
            self.assertIn(words, text)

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
        with self.list_() as s:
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

    def cut_off(self, words="You've hit your usage limit · resets 3pm", code="rate_limit"):
        """Its lead's turn ended on its provider's refusal (its log's last line)."""
        self.rests()
        p = self.mock.patch.object(self.C, "keep_log", lambda k: "/log.jsonl"), \
            self.mock.patch("shepherdr_task.provider.provider_cut", lambda log: {"text": words, "code": code, "status": 429})
        for x in p:
            x.start()
        return lambda: [x.stop() for x in p]

    def test_a_limit_on_the_lead_counts(self):
        self.running()
        self.round(self.clock + MIN)
        back = self.cut_off(code="usage_limit_exceeded")
        self.round(self.clock + MIN)
        self.assertEqual((self.st, self.M.state()["limit"]["plan"], self.run_["lead"]["status"]), ("limit", True, "limit"))
        self.assertEqual((self.round(self.clock + 9 * H), self.typed), ([], []))  # nothing carries it on by itself
        with self.assertRaisesRegex(self.Fail, "limit"):
            self.do("run-now")
        back()
        self.do("start-again")
        self.assertEqual((self.typed, self.st), ([("t1", "Carry on.")], "running"))
        with self.list_(False) as s:
            self.assertFalse(s.data["automations"][0]["paused"])

    # ---- the end of a run
    def test_it_ends_when_the_lead_and_every_piece_are_done_working(self):
        rid = self.running()
        a = self.piece()["task"].split("/")[1]
        self.do("report", "page-1")
        self.round(self.clock + MIN)
        self.assertEqual((self.st, self.run_["lead"]["status"]), ("running", "working"))  # its last words
        self.rests()
        self.round(self.clock + MIN)
        self.assertEqual((self.st, self.run_["lead"]["status"]), ("running", "ready"))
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
        self.rests()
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
        self.lead["foreground"] = {"name": "bash", "argv": ["bash", "-i"]}
        self.round(self.clock + MIN)
        self.assertEqual((self.st, self.M.run_of(rid)["error"]), ("waiting", "Its agent is no longer running."))

    def test_a_lead_that_died_with_pieces_is_given_a_while_for_their_news_to_start_it_again(self):
        rid = self.running()
        a = self.piece()["task"].split("/")[1]
        self.lead["foreground"] = {"name": "bash", "argv": ["bash", "-i"]}
        self.round(self.clock + MIN)
        self.tasks[a].update(state="ready", status="ready")
        self.round(self.clock + 5 * MIN)
        self.assertEqual((self.st, self.run_["lead"]["status"]), ("running", "stopped"))
        self.lead["foreground"] = {"name": "claude"}  # the news did (news.py not_typed)
        self.round(self.clock + MIN)
        self.assertNotIn("goneSince", self.run_)
        self.lead["state"] = "finished"
        self.round(self.clock + MIN)
        self.round(self.clock + 11 * MIN)
        self.assertEqual((self.st, self.M.run_of(rid)["error"]), ("waiting", "Its agent is no longer running."))

    def test_a_paused_run_that_cant_be_reached_for_a_moment_still_goes_on_while_they_are_away(self):
        """fork: (Shepherdr review, part two) the absence carries a paused run on; one try that failed (a link down for seconds) was the only
        one, and nothing ran for the whole absence."""
        self.running()
        self.piece()
        self.do("pause")
        self.assertEqual(self.st, "paused")
        ref = self.run_["pieces"][0]["task"].rpartition("/")[2]
        def nobody(address, text):
            raise self.Fail("no answer")
        with self.mock.patch.object(self.C, "say", nobody):
            self.down = {ref}
            self.t0 = self.t0 + 60 * MIN  # they were back, and left again
            self.round(self.t0 + 31 * MIN)
            self.assertEqual(self.st, "paused")
        self.down = set()
        n = len(self.spoken("reply"))
        self.round(self.t0 + 31 * MIN + 15000)  # not at once again: each try can take a while
        self.assertEqual((self.st, len(self.spoken("reply"))), ("paused", n))
        self.round(self.t0 + 33 * MIN)
        self.assertEqual(self.st, "running")
        self.assertEqual([x["status"] for x in self.run_["pieces"]], ["working"])

    def test_it_stops_trying_after_a_while_and_when_they_resume_or_switch_off(self):
        self.running()
        self.piece()
        self.do("pause")
        self.down = {self.run_["pieces"][0]["task"].rpartition("/")[2]}
        def nobody(x, text):
            raise self.Fail("no answer")
        with self.mock.patch.object(self.C, "say", nobody):
            self.t0 = self.t0 + 60 * MIN
            for m in range(31, 50):
                self.round(self.t0 + m * MIN)
            n = len(self.spoken("reply"))
            self.assertTrue(3 < n < 15, n)
            self.round(self.t0 + 60 * MIN)
            self.assertEqual(len(self.spoken("reply")), n)
        self.down = set()
        self.do("off")
        self.assertNotIn("carryOn", self.M.state())

    # fork: (Four Shepherdr suspicions) a paused run taken up again when only some of it can be reached
    def partly(self, away=True):
        """Two pieces paused, then carried on while the first can't be reached: (its ref, the other's)."""
        self.running()
        a, b = (self.piece()["task"].split("/")[1] for _ in range(2))
        self.do("pause")
        self.said.clear()
        self.down = {a}
        if away:
            self.t0 = self.t0 + 60 * MIN  # they were back, and left again
            self.round(self.t0 + 31 * MIN)
        else:
            self.assertEqual([x["title"] for x in self.do("resume")["failed"]], ["Fix it"])
        self.assertEqual((self.st, [p["status"] for p in self.run_["pieces"]]), ("running", ["paused", "working"]))
        return a, b

    def test_a_piece_that_couldnt_be_reached_is_tried_again_and_the_others_are_left_alone(self, away=True):
        a, b = self.partly(away)
        self.round(self.clock + 2 * MIN)
        self.assertEqual(self.run_["pieces"][0]["status"], "paused")
        self.down = set()
        self.round(self.clock + 2 * MIN)
        self.round(self.clock + 2 * MIN)
        self.assertEqual([p["status"] for p in self.run_["pieces"]], ["working", "working"])
        self.assertEqual([x[1] for x in self.spoken("reply") if x[1] == b], [b])  # told once, as before
        self.assertEqual(self.tasks[a]["status"], "working")
        self.assertFalse([p for p in self.run_["pieces"] if p.get("held") or p.get("again")])

    def test_also_after_their_own_resume(self):
        self.test_a_piece_that_couldnt_be_reached_is_tried_again_and_the_others_are_left_alone(away=False)

    def test_it_stops_trying_that_piece_after_a_while_and_its_run_ends(self):
        a, b = self.partly()
        self.tasks[b].update(state="ready", status="ready")
        self.report()
        self.round(self.clock + MIN)
        self.assertEqual(self.st, "running")  # still trying: not over yet
        for _ in range(20):
            self.round(self.clock + MIN)
        self.assertEqual((self.st, bool(self.run_["ended"])), ("waiting", True))
        n = len(self.said)
        self.down = set()
        self.round(self.clock + MIN)
        self.assertEqual(len(self.said), n)

    def test_one_they_took_up_themself_meanwhile_isnt_told_again(self):
        a, b = self.partly()
        self.down = set()
        self.tasks[a].update(status="working")  # they wrote to it in its own chat
        self.tasks[a].pop("stopped_by")
        self.round(self.clock + 2 * MIN)
        self.round(self.clock + 2 * MIN)
        self.assertEqual([x for x in self.spoken("reply") if x[1] == a][1:], [])

    def test_paused_again_meanwhile_it_stays_paused(self):
        self.partly()
        self.do("pause")
        n = len(self.spoken("reply"))
        self.down = set()
        for _ in range(3):
            self.round(self.clock + MIN)  # the same absence: paused stays paused
        self.assertEqual((self.st, len(self.spoken("reply"))), ("paused", n))

    def off_while_tried(self):
        """Three pieces paused, the third still queued; taken up while the first and the third can't be reached, then off."""
        self.told()
        self.running()
        a, b, c = (self.piece()["task"].split("/")[1] for _ in range(3))
        self.tasks[c].update(state="queued", status="queued")
        self.round(self.clock + MIN)
        self.do("pause")
        self.said.clear()
        self.down = {a, c}
        self.do("resume")
        self.do("off")
        return a, b, c

    def test_switched_off_meanwhile_what_had_begun_is_still_tried_and_nothing_new_starts(self):
        """Off lets running work finish: the one cut short is that, the one that never began isn't."""
        a, b, c = self.off_while_tried()
        self.down = set()
        for _ in range(3):
            self.round(self.clock + 2 * MIN)
        self.assertEqual((self.st, [p["status"] for p in self.run_["pieces"]]), ("running", ["working", "working", "paused"]))
        self.assertEqual(([x[1] for x in self.spoken("reply") if x[1] == a][-1:], self.tasks[c]["state"]), ([a], "todo"))

    def test_switched_off_and_on_meanwhile_a_queued_one_is_started_once(self):
        a, b, c = self.off_while_tried()
        self.down = {a}
        was = self.call

        def starts(m, argv):  # no free place yet: it queues
            v = was(m, argv)
            if argv[0] == "start":
                self.tasks[c].update(state="queued", status="queued")
                return {**v, "queued": True}
            return v
        with self.mock.patch.object(self.M, "call", starts):
            self.do("on")
            for _ in range(3):
                self.round(self.clock + 2 * MIN)
        self.assertEqual([x[0] for x in self.spoken("start", "reply") if x[1] == c].count("reply"), 0)
        self.assertEqual(self.run_["pieces"][2]["status"], "queued")

    # fork: (Shepherdr fixes, one merge)
    def test_on_again_a_piece_that_cant_be_reached_is_tried_again(self):
        self.told()
        self.running()
        b = self.piece()["task"].split("/")[1]
        self.tasks[b].update(state="queued", status="next")
        self.round(self.clock + MIN)
        self.do("off")
        self.assertEqual(self.run_["pieces"][0].get("held"), "queued")
        self.down = {b}
        self.assertEqual([x["title"] for x in self.do("on")["failed"]], ["Fix it"])
        self.round(self.clock + 2 * MIN)
        self.down = set()
        for _ in range(2):
            self.round(self.clock + 2 * MIN)
        self.assertEqual((self.run_["pieces"][0]["status"], self.tasks[b]["state"]), ("working", "running"))

    def test_stop_run_while_their_words_are_carried_along_keeps_them_for_the_next_run(self):
        self.do("run-now")
        self.talk("one")
        self.finish()
        self.talk("one", "First the login page.")
        was = self.C.launch

        def launch(*a, **kw):
            new = was(*a, **kw)
            self.do("stop")
            return new
        with self.mock.patch.object(self.C, "launch", launch):
            self.do("run-now")
        self.assertEqual((self.st, self.lead["status"]["state"]), ("off", "idle"))
        self.talk("two")
        self.do("run-now")
        self.assertEqual(self.opened[-1][1], "- First the login page.")
        self.talk("three")
        self.finish()
        self.do("run-now")
        self.assertEqual(self.opened[-1][1], "")  # and only to the one that did run

    def test_stop_run_while_a_lead_is_replaced_keeps_their_words_too(self):
        self.do("run-now")
        self.talk("one", "Skip the blog today.")
        self.round(self.clock + MIN)
        self.do("pause")
        self.lead = None
        was = self.C.launch

        def launch(*a, **kw):
            new = was(*a, **kw)
            self.do("stop")
            return new
        with self.mock.patch.object(self.C, "launch", launch):
            self.do("resume")
        self.assertEqual(self.st, "off")
        self.do("run-now")
        self.assertEqual(self.opened[-1][1], "- Skip the blog today.")

    def test_stop_run_while_a_resume_is_under_way_stops_the_ones_it_reached(self):
        self.running()
        a = self.piece()["task"].split("/")[1]
        self.do("pause")
        was, done = self.call, []

        def call(m, argv):
            if argv[0] == "reply" and not done:
                done.append(1)
                self.do("stop")  # it reads paused still, so this stops nothing there
            return was(m, argv)
        with self.mock.patch.object(self.M, "call", call):
            self.do("resume")
        self.assertEqual((self.st, self.tasks[a].get("stopped_by"), self.lead["status"]["state"]), ("off", "you", "idle"))

    def test_one_they_took_up_that_asks_them_something_isnt_answered_with_carry_on(self):
        a, b = self.partly()
        self.down = set()
        self.tasks[a].update(status="needs")  # they wrote to it, it worked between two looks and asks them now
        self.tasks[a].pop("stopped_by")
        n = len([x for x in self.spoken("reply") if x[1] == a])
        for _ in range(3):
            self.round(self.clock + 2 * MIN)
        self.assertEqual(len([x for x in self.spoken("reply") if x[1] == a]), n)
        self.assertEqual(self.run_["pieces"][0]["status"], "needs")

    def test_its_start_screen_waits_for_the_person_however_long(self):
        self.running()
        self.lead.update(turn=0, status=None)
        with self.mock.patch("shepherdr_task.agents.startup_asked", lambda live: ("t1", "Asks if you trust this folder")):
            self.round(self.clock + MIN)
            self.round(self.clock + 9 * H)
        self.assertEqual((self.st, self.run_["lead"]["asks"]), ("running", "Asks if you trust this folder"))

    def test_run_now_is_manual_and_never_twice(self):
        with self.assertRaises(self.Fail):
            self.auto("run-now", id="Momentum", folder=self.C.folder())
        self.do("on")
        self.auto("run-now", id="Momentum", folder=self.C.folder())
        self.assertEqual((self.run_["why"], self.run_["lead"]["status"], "awayAt" in self.M.state()), ("manual", "starting", False))
        with self.assertRaisesRegex(self.Fail, "no second run"):
            self.auto("run-now", id="Momentum", folder=self.C.folder())
        self.round(self.clock + MIN)
        self.assertEqual((len(self.opened), self.run_["lead"]["status"]), (1, "working"))

    # ---- its chat: a fresh conversation each run, the one before it above
    def test_each_run_gets_a_fresh_agent_and_the_one_before_ends(self):
        self.do("run-now")
        self.finish()
        self.do("run-now")
        self.assertEqual((len(self.opened), [x for x in self.hc if x[0] in ("kill", "rm")]), (2, [("kill", "t1"), ("rm", "t1")]))

    def test_it_waits_for_the_chats_turn_and_then_gives_up(self):
        self.do("run-now")
        self.finish()
        self.rests("working")  # the person talks with it
        rid = self.do("run-now")["run"]["id"]
        self.assertEqual((self.st, self.run_["lead"]["status"], len(self.opened), self.hc), ("running", "starting", 1, []))
        self.round(self.clock + MIN)
        self.assertEqual(len(self.opened), 1)
        self.rests()
        self.round(self.clock + MIN)
        self.assertEqual((len(self.opened), self.run_["lead"]["status"]), (2, "working"))
        self.finish()
        self.rests("working")
        rid = self.do("run-now")["run"]["id"]
        self.round(self.clock + 31 * MIN)
        self.assertEqual((self.st, self.M.run_of(rid)["error"], len(self.opened)), ("off", "Its chat was still busy with something else.", 2))

    def test_what_the_person_wrote_between_runs_goes_along(self):
        log = os.path.join(self.tmp, "log.jsonl")
        body = self.C.instructions()
        self.assertIn("You are Momentum in its own space", body)
        say = lambda text: {"type": "user", "message": {"content": text}}  # noqa: E731
        with open(log, "w") as f:
            for d in (say(f'{body}\n\n<shepherdr-momentum event="run-started" run="r">\nLead it.\n</shepherdr-momentum>'), say("First the login page."),
                      say('<shepherdr-news task="A-1" event="ready">"Fix" is ready</shepherdr-news>'), say("Carry on."), say("And no refactors\nplease.")):
                f.write(json.dumps(d) + "\n")
        self.assertEqual(self.C.words_since(log), "- First the login page.\n- And no refactors\n  please.")
        with open(log, "w") as f:  # he wrote first, before any run
            f.write(json.dumps(say(f"{body}\n\nHi, look at the shop")) + "\n")
        self.assertEqual(self.C.words_since(log), "- Hi, look at the shop")
        # the chat began before an update changed the instructions: theirs then aren't the person's words either
        from shepherdr_task import shipped
        older = body.replace("In this chat:", "In this old chat:")
        with self.mock.patch.dict(shipped.BODIES, {"momentum": frozenset((shipped.digest(older),))}), open(log, "w") as f:
            for d in (say(f"{older}\n\nHi, look at the shop\n\nand the blog"), say(f'{older} edited\n\n<shepherdr-momentum event="run-started" run="r">\nLead it.\n</shepherdr-momentum>')):
                f.write(json.dumps(d) + "\n")
            f.flush()
            self.assertEqual(self.C.words_since(log), "- Hi, look at the shop\n  \n  and the blog")
        run = {"id": "r1", "budget": "normal", "why": "manual", "setOff": self.M.BY_HAND}
        m = self.C.run_message(run, "- First </shepherdr-momentum> the login page.")
        self.assertTrue(m.startswith('<shepherdr-momentum event="run-started" run="r1" why="manual">\n'))
        self.assertTrue(m.endswith("\n</shepherdr-momentum>"))
        self.assertEqual(m.count("</shepherdr-momentum>"), 1)
        m = self.C.run_message(run, again=True)
        self.assertTrue(m.startswith('<shepherdr-momentum event="run-started" run="r1" why="manual" again="yes">\n'))

    # fork: (Four Shepherdr suspicions) what they wrote goes along whatever became of the terminal they wrote it in
    def talk(self, name, *words):
        """The chat's agent writes its conversation to this log (its resume record says so); words: the person's, added."""
        path = os.path.join(self.tmp, name + ".jsonl")
        self.lead["labels"]["shepherdr.resume"] = json.dumps({"kind": "claude", "session": name, "log": path})
        with open(path, "a") as f:
            for w in words:
                f.write(json.dumps({"type": "user", "message": {"content": w}}) + "\n")
        return path

    def fresh(self, address):
        """Another agent in the space, started by the person's message there (service/actions.ts startFresh)."""
        self.lead = {"address": address, "state": "live", "turn": 1, "status": {"state": "idle"}, "foreground": {"name": "claude"},
                     "labels": {"shepherdr.role": "coordinator", "shepherdr.coordinator.space": "momentum", "shepherdr.agent": "claude"}}

    def test_what_they_wrote_goes_along_when_its_terminal_is_gone(self):
        self.do("run-now")
        log = self.talk("one")
        self.finish()
        self.talk("one", "First the login page.")
        self.lead = None  # closed, or the machine restarted
        self.do("run-now")
        self.assertEqual(self.opened[-1][1], "- First the login page.")
        self.talk("two")
        self.finish()
        self.do("run-now")
        self.assertEqual(self.opened[-1][1], "", "told once, not at every run after")
        self.assertTrue(os.path.exists(log))

    def test_what_they_wrote_to_two_agents_between_runs_all_goes_along(self):
        self.do("run-now")
        self.talk("one")
        self.finish()
        self.talk("one", "First the login page.")
        self.fresh("t50")  # the old one is gone: their next message started another
        self.talk("two", "And no refactors.")
        self.do("run-now")
        self.assertEqual(self.opened[-1][1], "- First the login page.\n- And no refactors.")

    def test_one_started_and_gone_between_two_runs_is_remembered(self):
        self.do("run-now")
        self.talk("one")
        self.finish()
        self.fresh("t50")
        self.talk("two", "Leave the shop alone.")
        self.round(self.clock + 2 * MIN)  # a scheduler look, no run on
        self.lead = None
        self.do("run-now")
        self.assertEqual(self.opened[-1][1], "- Leave the shop alone.")

    def test_a_lead_replaced_in_its_run_hears_what_they_wrote_to_the_one_before(self):
        self.do("run-now")
        self.talk("one", "Skip the blog today.")
        self.round(self.clock + MIN)
        self.do("pause")
        say = self.C.say
        self.lead = None
        self.do("resume")
        self.assertEqual(self.opened[-1][1:], ("- Skip the blog today.", True))
        self.assertIs(self.C.say, say)

    def test_a_start_that_failed_keeps_their_words_for_the_next(self):
        self.do("run-now")
        self.talk("one")
        self.finish()
        self.talk("one", "First the login page.")
        self.lead = None
        def no(*a, **kw):
            raise self.Fail("hc run failed")
        with self.mock.patch.object(self.C, "launch", no), self.assertRaises(self.Fail):
            self.do("run-now")
        self.do("run-now")
        self.assertEqual(self.opened[-1][1], "- First the login page.")

    def test_a_list_an_older_shepherdr_kept_tells_only_the_last_runs_words(self):
        self.do("run-now")
        self.talk("one", "Old words.")
        self.finish()
        self.clock += MIN
        self.do("run-now")
        self.talk("two", "New words.")
        self.finish()
        path = os.path.join(self.M.momentum_dir(), "chat.json")
        with open(path) as f:
            d = json.load(f)
        with open(path, "w") as f:  # as it was kept before: no word of what a run was told
            json.dump({"logs": [{k: v for k, v in x.items() if k in ("kind", "path", "at", "terminal")} for x in d["logs"]]}, f)
        self.lead = None
        self.do("run-now")
        self.assertEqual(self.opened[-1][1], "- New words.")

    def test_their_words_are_found_however_much_the_chat_wrote_after_them(self):
        """fork: (Four Shepherdr suspicions) only the newest 256 KB were read: a long answer after their message lost it."""
        log = os.path.join(self.tmp, "long.jsonl")
        with open(log, "w") as f:
            f.write(json.dumps({"type": "user", "message": {"content": "First the login page."}}) + "\n")
            for _ in range(600):
                f.write(json.dumps({"type": "assistant", "message": {"content": [{"type": "text", "text": "x" * 980}]}}) + "\n")
            f.write('{"type": "user", "message": {"content": "cut in ha')  # still being written
        self.assertGreater(os.path.getsize(log), 2 * 262144)
        self.assertEqual(self.C.words_since(log), "- First the login page.")
        self.assertEqual(self.C.words_since(os.path.join(self.tmp, "none.jsonl")), "")

    def test_a_message_the_chat_took_in_while_it_answered_counts_too(self):
        """Claude Code logs one sent in the middle of its turn as a queued_command, not as a user line."""
        log = os.path.join(self.tmp, "mid.jsonl")
        queued = lambda prompt, **kw: {"type": "attachment", "attachment": {"type": "queued_command", "prompt": prompt, "commandMode": "prompt", **kw}}  # noqa: E731
        with open(log, "w") as f:
            for d in ({"type": "user", "message": {"content": "First the login page."}}, queued("And no refactors."),
                      queued([{"type": "text", "text": "Nor the shop."}], origin={"kind": "human"}),
                      queued("<task-notification>done</task-notification>", commandMode="task-notification"),
                      queued("Not theirs.", origin={"kind": "peer"}),
                      queued('<shepherdr-news task="A-1" event="ready">"Fix" is ready</shepherdr-news>')):
                f.write(json.dumps(d) + "\n")
        self.assertEqual(self.C.words_since(log), "- First the login page.\n- And no refactors.\n- Nor the shop.")

    def test_its_instructions_teach_the_chats_lines(self):
        """fork: (Momentum space) templates/momentum.md takes no fork: comment: what it must say is pinned here. It
        lacked the form of a suggested reply, and its agent made up <hc reply="…"/>, shown as text."""
        root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        with open(os.path.join(root, "templates", "momentum.md"), encoding="utf-8") as f:
            text = f.read()
        for words in ('when your Settings block says "Suggested replies: on"', 'each holding `<hc suggest="…"/>`', "last in the reply", "One to three",
                      "up to five", "at most 30 characters", "never when the block says off", '`<hc react="👀" to="first words of their message"/>`',
                      "never make up another", "as a Markdown image of its file", "[@Fix login](task:vm-demo/SHOP-2?folder=~/dev/shop)"):
            self.assertIn(words, text)
        for one in re.findall(r'<hc suggest="([^"…]+)"/>', text):
            self.assertLessEqual(len(one), 30)

    def test_a_paused_run_hears_of_a_changed_setting_once_it_goes_on(self):
        from shepherdr_task import assistant_settings as A, news
        self.running()
        k = {"address": "t1", "state": "live", "turn": 3, "labels": {"shepherdr.role": "coordinator", "shepherdr.space": "momentum", A.LABEL: "suggestions:000000"}}
        sent, mock = [], self.mock
        with mock.patch.object(A, "coordinators", lambda: ["t1"]), mock.patch.object(A, "hc_json", lambda *a: k), mock.patch.object(A, "run", lambda *a, **kw: None), \
                mock.patch.object(A, "STATE", os.path.join(self.tmp, "told.json")), mock.patch.object(A, "EVERY_MS", -1), \
                mock.patch.object(news, "news_send", lambda to, text: sent.append(text) or True):
            self.do("pause")
            A.settings_pass({}, {})
            self.assertEqual(sent, [])
            self.do("resume")
            A.settings_pass({}, {})
        self.assertEqual(len(sent), 1)
        self.assertIn('<hc suggest="…"/>', sent[0])

    def test_its_agent_is_told_apart_from_every_other(self):
        self.assertTrue(self.C.is_lead({"shepherdr.role": "coordinator", "shepherdr.coordinator.space": "momentum"}))
        for labels in ({}, None, {"shepherdr.role": "coordinator", "shepherdr.space": "home"}, {"shepherdr.task": "app#1", "shepherdr.task.space": "momentum"}):
            self.assertFalse(self.C.is_lead(labels))
        self.running()
        with self.mock.patch.object(self.C, "caller_is_lead", lambda: False):
            for what in ("piece", "page", "report"):
                with self.assertRaisesRegex(self.Fail, "Only the agent in the Momentum space"):
                    self.piece() if what == "piece" else self.do(what, "p")

    def test_its_pieces_news_goes_to_it_and_waits_while_paused(self):
        self.running()
        a = self.piece()["task"].split("/")[1]
        self.assertEqual((self.C.news_of(), self.C.news_waits()), ({(os.path.realpath(self.folder), a)}, False))
        self.do("pause")
        self.assertTrue(self.C.news_waits())
        self.do("stop")
        self.assertEqual((self.C.news_of(), self.C.news_waits()), (set(), False))

    def test_another_machines_piece_is_told_once_its_lead_rests(self):
        self.running()
        a = self.piece(on="vm")["task"].split("/")[1]
        self.round(self.clock + 2 * MIN)
        said = []
        with self.mock.patch("shepherdr_task.news.news_send", lambda to, text: self.lead["status"]["state"] == "idle" and not said.append((to, text))):
            self.tasks[a].update(state="ready", status="ready", summary="Faster")
            self.round(self.clock + 2 * MIN)
            self.assertEqual((said, len(self.run_["tell"])), ([], 1))
            self.rests()
            self.round(self.clock + MIN)
            self.round(self.clock + MIN)
        self.assertEqual(said, [("t1", f'<shepherdr-news task="{a}" event="ready">"Fix it" is ready · Faster (on vm)</shepherdr-news>')])

    # ---- Run now, by hand
    def back(self):
        """The person was back since, then away again from here."""
        self.t0 = self.clock

    def finish(self):
        for t in self.tasks.values():
            t.update(state="ready", status="ready")
        self.report()
        self.round(self.clock + MIN)

    def test_run_now_with_the_switch_never_turned_on_does_one_run_and_leaves_it_off(self):
        v = self.do("run-now")
        self.assertEqual((v["state"]["on"], v["state"]["status"], v["run"]["why"], v["run"]["budget"]), (False, "running", "manual", "normal"))
        self.assertEqual((len(self.opened), self.started), (1, []))
        with self.store_mod.Store(self.store_mod.locate(self.folder), write=False) as s:
            self.assertEqual(s.data["tasks"], [])  # no "Momentum" task, in no list
        self.assertNotIn("awayAt", v["state"])
        self.piece()
        self.finish()
        st = self.M.state()
        self.assertEqual((st["on"], st["status"], st["run"], st["lastRun"]), (False, "off", None, v["run"]["id"]))
        self.back()
        self.assertEqual((self.round(self.clock + 9 * H), self.st, len(self.opened)), ([], "off", 1))

    def test_its_lead_gets_the_same_brief_and_hears_who_started_it(self):
        from shepherdr_task.momentum_brief import lead_brief
        rid = self.do("run-now")["run"]["id"]
        self.finish()
        m = self.C.run_message(self.M.run_of(rid))
        self.assertIn(lead_brief(rid, "normal").rstrip(), m)
        self.assertIn("the person tapped Run now", m)
        self.assertIn('why="manual"', m)
        self.running()
        self.assertIn("the person has been away", self.C.run_message(self.run_))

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
        self.assertEqual((st["status"], st["run"], st["awayAt"], len(self.opened)), ("running", rid, self.clock, 1))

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
        self.assertEqual((got, len(self.opened)), ([[]] * 4, 1))
        self.do("run-now")  # and a late one
        self.assertEqual(len(self.opened), 1)

    def test_run_now_is_refused_while_paused(self):
        self.do("run-now")
        self.do("pause")
        with self.assertRaisesRegex(self.Fail, "Resume"):
            self.do("run-now")
        self.assertEqual((self.do("resume")["state"]["status"], len(self.opened)), ("running", 1))

    def test_run_now_never_gets_past_a_limit_not_by_the_switch_either(self):
        self.limited()
        ways = [lambda: self.do("run-now"), lambda: self.auto("run-now", id="Momentum", folder=self.C.folder())]
        def refused():
            for way in ways:
                with self.assertRaisesRegex(self.Fail, "Start again"):
                    way()
        refused()
        self.assertEqual(self.do("off")["state"]["status"], "limit")  # fork: (Off lets running work finish) nothing is at work: it stays so
        refused()
        self.assertEqual(self.do("stop")["state"]["status"], "off")
        refused()
        self.assertEqual(self.do("on")["state"]["status"], "limit")
        refused()
        self.back()
        self.assertEqual((self.round(self.clock + H), len(self.opened)), ([], 1))
        self.assertEqual(self.do("start-again")["state"]["status"], "waiting")
        self.rests()
        self.do("run-now")
        self.assertEqual((self.st, len(self.opened)), ("running", 2))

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

    def test_start_again_after_stopping_only_lets_one_start(self):
        self.limited()
        self.do("stop")
        self.assertEqual((self.do("start-again")["state"]["status"], len(self.opened)), ("off", 1))
        self.do("run-now")
        self.assertEqual((self.st, self.M.state()["on"], len(self.opened)), ("running", False, 2))

    def test_the_switch_during_a_run_by_hand(self):
        rid = self.do("run-now")["run"]["id"]
        a = self.piece()["task"].split("/")[1]
        v = self.do("on")  # on: the run goes on, and the next absence counts again
        self.assertEqual((v["state"]["on"], v["state"]["status"], v["state"]["run"]), (True, "running", rid))
        v = self.do("off")
        self.assertEqual((v["state"]["on"], v["state"]["status"], v["state"]["run"], self.spoken("stop")), (False, "running", rid, []))
        self.assertEqual(self.do("stop")["state"]["status"], "off")
        self.assertIn(a, {x[1] for x in self.spoken("stop")})
        self.assertTrue(self.M.run_of(rid)["ended"])

    def test_stop_with_the_switch_already_off(self):
        rid = self.do("run-now")["run"]["id"]
        a = self.piece()["task"].split("/")[1]
        self.do("stop")
        self.assertEqual((self.st, bool(self.M.run_of(rid)["ended"])), ("off", True))
        self.assertIn(a, {x[1] for x in self.spoken("stop")})

    def test_paused_while_it_was_starting_its_lead_stops_too(self):
        was = self.launch_
        def launch(*a, **kw):
            self.M.pause()  # another device's tap, before there is a lead to stop
            return was(*a, **kw)
        with self.mock.patch.object(self.C, "launch", launch):
            self.do("run-now")
        self.assertEqual((self.st, self.hc), ("paused", [("interrupt", "t1")]))
        self.do("resume")
        self.assertEqual((self.st, self.typed), ("running", [("t1", "Carry on.")]))

    def test_paused_or_off_before_its_lead_started_starts_none_and_resume_does(self):
        self.do("on")
        self.auto("run-now", id="Momentum", folder=self.C.folder())  # its lead comes with the next round
        self.do("pause")
        self.round(self.clock + MIN)
        self.assertEqual((self.st, self.opened), ("paused", []))
        self.assertEqual(self.do("resume")["state"]["status"], "running")
        self.round(self.clock + MIN)
        self.assertEqual(len(self.opened), 1)
        self.do("stop")
        self.do("on")
        self.auto("run-now", id="Momentum", folder=self.C.folder())
        rid = self.M.state()["run"]
        self.do("off")
        self.round(self.clock + MIN)
        self.assertEqual((len(self.opened), self.M.run_of(rid)["lead"]["status"]), (1, "stopped"))

    def test_one_that_cant_start_says_why_and_leaves_nothing_running(self):
        def no(*a, **kw):
            raise self.Fail("claude isn't installed")
        with self.mock.patch.object(self.C, "launch", no), self.assertRaisesRegex(self.Fail, "couldn't start: claude isn't installed"):
            self.do("run-now")
        self.assertEqual((self.st, self.M.state()["run"], self.run_["error"]), ("off", None, "claude isn't installed"))
        with self.mock.patch.object(self.C, "launch", lambda *a, **kw: 1 / 0), self.assertRaises(self.Fail):
            self.do("run-now")
        self.assertEqual((self.st, self.M.state()["run"]), ("off", None))
        self.do("run-now")
        self.assertEqual(self.st, "running")

    # ---- a run an older Shepherdr began, led by a task
    def old_run(self):
        self.do("on")
        with self.M.changing() as (st, _):
            st["run"], st["status"] = "old-1", "running"
            self.M._write(self.M.run_path("old-1"), {"id": "old-1", "started": self.clock, "ended": None, "why": "away", "budget": "normal", "agentHours": 0,
                                                     "lead": {"task": "mini/APP-9", "folder": self.folder, "title": "Momentum", "status": "working"},
                                                     "pieces": [], "stoppedBy": None, "page": None})
        self.as_lead = False

    def test_an_old_run_led_by_a_task_goes_on_to_its_end(self):
        self.old_run()
        with self.mock.patch.object(self.C, "caller_is_lead", lambda: False):  # its lead is a task's agent
            a = self.piece()["task"].split("/")[1]
            self.round(self.clock + MIN)
            self.assertEqual((self.st, self.C.news_of(), self.opened), ("running", set(), []))
            self.do("pause")
            self.assertEqual(({x[1] for x in self.spoken("stop")}, self.hc), ({a, "APP-9"}, []))
            self.do("resume")
            self.assertEqual({x[1] for x in self.spoken("reply")}, {a, "APP-9"})
            self.do("page", "page-9")
        self.tasks[a].update(state="ready", status="ready")
        self.tasks["APP-9"].update(state="ready", status="ready")
        self.round(self.clock + MIN)
        self.assertEqual((self.st, self.M.run_of("old-1")["page"], self.M.run_of("old-1")["lead"]["status"]), ("waiting", "page-9", "ready"))
        self.do("run-now")  # and the next one is the space's
        self.assertEqual((self.run_["lead"]["task"], len(self.opened)), ("chat:momentum", 1))

    def test_nor_does_another_spaces_assistant_or_a_tasks_reviewer(self):
        """fork: (Shepherdr review) herdr-core starts them with no SHEPHERDR_BROWSER_TASK: told by their terminal's labels."""
        from shepherdr_task import launch
        for labels in ({"shepherdr.role": "coordinator", "shepherdr.space": "sp1"}, {"shepherdr.role": "reviewer", "shepherdr.task": "app#1"},
                       {"shepherdr.task": "app#1", "shepherdr.agent": "codex"}):
            with self.mock.patch.object(launch, "caller_labels", lambda: labels):
                for what in sorted(self.M.PERSON):
                    with self.assertRaisesRegex(self.Fail, "Only the person", msg=f"{what} by {labels}"):
                        self.do(what)
        with self.mock.patch.object(launch, "caller_labels", lambda: {"shepherdr.space": "sp1"}):  # the person's own terminal in a space
            self.assertEqual(self.do("on")["state"]["status"], "waiting")

    def test_an_agent_never_starts_one_either_way(self):
        self.do("on")
        with self.mock.patch.dict(os.environ, {"SHEPHERDR_BROWSER_TASK": "x"}):
            with self.assertRaisesRegex(self.Fail, "Only the person"):
                self.do("run-now")
            with self.assertRaisesRegex(self.Fail, "Only the person"):
                self.auto("run-now", id="Momentum", folder=self.C.folder())
        self.assertEqual((self.st, self.opened), ("waiting", []))

    def test_its_agent_started_in_fish_is_read_and_starts_again_as_launched(self):
        """fork: (Fix restart in Momentum) fish gets the whole command as one string: its record, its log and its flags are
        read from there, and a restart gives it its guard and its own rules again."""
        from shepherdr_task import launch as L, revive
        cmd = L.own_argv(["claude", "--model", "opus", "--add-dir", "/it's here", "--dangerously-skip-permissions"], self.folder)
        with self.mock.patch.dict(os.environ, {"SHELL": "/run/current-system/sw/bin/fish"}):
            argv = L.clean_env(["env", "A=b", *L.in_shell(L.guard_argv([*cmd, "You are Momentum; it's $5\n--debug"]))])
        fish = argv[argv.index("-ic") - 1:]
        for a in (argv, fish):
            self.assertEqual(revive.base_argv(revive.launch_words(a)), ("claude", cmd))
        for bad in (["fish", "-i"], ["fish", "-ic"], ["fish", "-ic", "claude --add-dir $HOME"], ["fish", "-ic", "claude 'open"], []):
            self.assertEqual(revive.base_argv(revive.launch_words(bad)), (None, None))
        k = {"address": "t1", "state": "live", "argv": argv, "foreground": {"name": "fish", "argv": fish, "pid": 7, "cwd": "/m"}, "pid": 6}
        with self.mock.patch.object(revive, "session_of", lambda pid: ("s-1", "/logs/s-1.jsonl")):
            rec = revive.record_of(k)
            self.assertEqual((rec["kind"], rec["session"], rec["argv"], rec["shell"]), ("claude", "s-1", cmd, True))
            self.assertEqual(self.C.log_of(k), ("claude", "/logs/s-1.jsonl"))
        again = self.C.again_argv(["claude", "--settings", '{"fastMode":false}', "--resume", "s-1"], self.folder)
        at = next(i for i, a in enumerate(again) if "SHEPHERDR_GUARD_SESSION" in a)
        self.assertEqual(again[at + 3], "claude")
        self.assertEqual(again[-2:], ["--resume", "s-1"])
        s = json.loads(again[again.index("--settings") + 1])
        self.assertEqual((s["fastMode"], len(s["hooks"]["PermissionRequest"]), bool(s["permissions"]["allow"])), (False, 1, True))
        twice = self.C.again_argv(revive.resume_argv("claude", revive.base_argv(again)[1], "s-2"), self.folder)
        self.assertEqual(twice[:-1], again[:-1], "the same again, nothing added twice")
        codex = self.C.again_argv(["codex", "resume", "-c", 'hooks.PermissionRequest=[old]', "--no-daemon", "s-3"], self.folder)
        codex = codex[codex.index("codex"):]
        self.assertEqual((codex[1], codex[-2:]), ("resume", ["--no-daemon", "s-3"]))
        self.assertEqual(sum(a.startswith("hooks.PermissionRequest=") for a in codex), 1)
        self.assertNotIn("hooks.PermissionRequest=[old]", codex)

    def test_the_spaces_are_the_apps_own_list_not_the_older_one(self):
        self.spaces_.stop()
        from shepherdr_task import base
        state = os.path.join(self.tmp, "state")
        d = os.path.join(state, "herdr-core", base.SESSION)
        os.makedirs(d)
        docs = {"herdr-app": {"value": {"spaces": [{"id": "old", "folder": "/old"}]}}, "shepherdr": {"value": {"spaces": [{"id": "new", "folder": "/new"}, {"id": "momentum", "folder": "/data/momentum/space"}]}}}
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
        for words in ("at most 4 pieces and 6 agent-hours", "momentum piece", "never merge", "on another agent", "momentum report", "notes.md", "read a plan's usage"):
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

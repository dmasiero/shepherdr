"""fork: scripts/lab-check, the check on our own machine (docs/develop.md, "The lab check"), with fakes for GitHub, byre
and Docker: what it refuses, what it calls a pass, what it leaves behind. And how Shepherdr reads its commit status."""
import home_guard  # noqa: F401  (first: a throwaway home)
import contextlib
import datetime
import importlib.machinery
import importlib.util
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import tomllib
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPT = os.path.join(ROOT, "scripts", "lab-check")
sys.path.insert(0, os.path.join(ROOT, "mods", "tasks", "bin"))
A, B, C = "a" * 40, "b" * 40, "c" * 40


def load():
    loader = importlib.machinery.SourceFileLoader("lab_check", SCRIPT)
    sys.dont_write_bytecode, was = True, sys.dont_write_bytecode
    try:
        m = importlib.util.module_from_spec(importlib.util.spec_from_loader("lab_check", loader))
        loader.exec_module(m)
    finally:
        sys.dont_write_bytecode = was
    return m


class Case(unittest.TestCase):
    def setUp(self):
        self.m = load()
        self.home = tempfile.mkdtemp(prefix="lab-check-")
        self.addCleanup(shutil.rmtree, self.home, True)
        self.owner, self.repo = self.m.OWNER, self.m.REPO
        self.github, self.said = {}, []
        for name, what in (("HOME", self.home), ("api", self.api), ("say", lambda t: None),
                           ("report", lambda sha, state, text, quiet=False: self.said.append((sha[:1], state, text)) or True)):
            self.patch(self.m, name, what)
        self.patch(self.m.time, "sleep", lambda s: None)

    def patch(self, *a, **k):
        p = mock.patch.object(*a, **k)
        p.start()
        self.addCleanup(p.stop)

    def api(self, path, *args):
        return next((v for k, v in self.github.items() if path.startswith(f"repos/{self.repo}/{k}")), None)

    def pr(self, n=7, sha=A, repo=None, user=None, pusher=None, state="open", ref="task/x"):
        self.github[f"pulls/{n}"] = {"number": n, "state": state, "user": {"login": user or self.owner},
                                     "head": {"sha": sha, "ref": ref, "repo": {"full_name": repo or self.repo}}}
        self.github[f"activity?ref=refs/heads/{ref}"] = [{"after": sha, "actor": {"login": pusher or self.owner}}]
        self.github.setdefault("pulls?", []).append(self.github[f"pulls/{n}"])

    def branch(self, name="main", sha=C, pusher=None):
        self.github[f"git/ref/heads/{name}"] = {"ref": f"refs/heads/{name}", "object": {"sha": sha}}
        self.github[f"activity?ref=refs/heads/{name}"] = [{"after": sha, "actor": {"login": pusher or self.owner}}]

    def status(self, sha, state):
        self.github[f"commits/{sha}/status"] = {"statuses": [{"context": "ci/other", "state": "failure"},
                                                             {"context": "lab check", "state": state}]}


class WhatItRuns(Case):
    """Only the owner's own branches of this repo: it's public, and this is the person's machine."""

    def refused(self, words, **k):
        with self.assertRaises(self.m.Refused) as e:
            self.m.target(**k)
        self.assertIn(words, str(e.exception))

    def test_the_owners_pull_request_and_branch(self):
        self.pr()
        self.branch()
        self.assertEqual(self.m.target(pr=7), {"sha": A, "what": "#7"})
        self.assertEqual(self.m.target(branch="main"), {"sha": C, "what": "main"})

    def test_never_another_repos_pull_request(self):
        self.pr(repo="someone/fork")
        self.refused("another repo", pr=7)
        self.pr(repo="someone/fork", user=self.owner)
        self.refused("another repo", pr=7)
        self.github["pulls/7"]["head"]["repo"] = None   # a fork deleted since
        self.refused("another repo", pr=7)

    def test_never_somebody_elses_work_in_this_repo(self):
        self.pr(user="someone")
        self.refused("isn't the owner's", pr=7)
        self.pr(pusher="someone")
        self.refused("newest push isn't the owner's", pr=7)
        self.branch(pusher="someone")
        self.refused("newest push isn't the owner's", branch="main")

    def test_never_a_bare_commit_or_a_closed_one(self):
        # GitHub serves a fork's commits under this repo's name too: only a branch's tip counts
        self.refused("no branch", branch=A)
        self.refused("isn't a branch's name", branch="../x")
        self.github["git/ref/heads/mai"] = [{"ref": "refs/heads/main"}]
        self.refused("no branch", branch="mai")
        self.pr(state="closed")
        self.refused("isn't open", pr=7)

    def test_a_push_github_hasnt_named_yet_is_no_guess(self):
        self.pr()
        self.github["activity?ref=refs/heads/task/x"][0]["after"] = B
        self.assertRaises(self.m.Lab, self.m.target, pr=7)

    def test_the_poll_skips_them(self):
        self.pr(7, A, repo="someone/fork")
        self.pr(8, B, ref="task/y")
        self.assertEqual([t["what"] for t in self.m.due(set(), datetime.datetime(2026, 12, 12, 1))], ["#8"])


class WhatItSays(Case):
    """A pass only for the commit that passed; the lab's trouble is an error, never a pass nor the code's failure."""

    def setUp(self):
        super().setUp()
        self.patch(self.m, "raw", lambda path, ref: "python-version: '3.12'\nnode-version: '22'\nbun-version: 1.4.2\n")
        self.patch(self.m, "HOST_FREE_GB", 0)
        self.lines, self.code, self.blame = [], 0, None
        case = self

        class Box:
            def __init__(self, sha, tools, log=None):
                case.asked = (sha, tools)

            def __enter__(self):
                if isinstance(case.code, Exception):
                    raise case.code
                return self

            def __exit__(self, *_):
                pass

            def run(self, script, minutes, line):
                for x in case.lines:
                    line(x)
                return case.code

            def blame(self, step, text):
                if case.blame:
                    raise case.m.Lab(case.blame)
        self.patch(self.m, "Box", Box)

    def check(self, *lines, code=0):
        self.lines, self.code = lines, code
        state = self.m.check({"sha": A, "what": "#7"})
        self.assertEqual([s[:2] for s in self.said], [("a", "pending"), ("a", state)])
        return state, self.said.pop()[2], self.said.clear()

    def test_pass_and_failure(self):
        state, text, _ = self.check("==> one", "ok", "==> done")
        self.assertEqual((state, text[:9]), ("success", "Passed in"))
        self.assertEqual(self.asked, (A, {"python": "3.12", "node": "22", "bun": "1.4.2"}))
        self.assertEqual(self.check("==> one", "ok", "==> two", "\x1b[31mred\x1b[0m\x07", code=1)[:2], ("failure", "Failed: two"))
        with open(self.m.log_path(A)) as f:
            self.assertIn("\nred\n", f.read())

    def test_the_labs_trouble_is_never_a_pass(self):
        for code, lines in ((0, ["==> one"]), (0, []), (self.m.Lab("the box went away"), []), (RuntimeError("bug"), [])):
            state, text, _ = self.check(*lines, code=code)
            self.assertEqual((state, text.split(":")[0]), ("error", "The lab's trouble, not the code's"), code)
        self.blame = "the box ran out of memory"
        self.assertEqual(self.check("==> one", code=1)[0], "error")
        with open(self.m.result_path(A)) as f:
            self.assertEqual(json.load(f)["tries"], 5)

    def test_no_room_is_the_labs_trouble(self):
        self.patch(self.m, "HOST_FREE_GB", 10 ** 9)
        self.assertEqual(self.check("==> done")[0], "error")

    def test_nothing_private_goes_public(self):
        said = self.m.public("Failed: /home/someone/x at 192.168.1.4:80 on box.internal\n~/y \x1b[1m" + "z" * 200)
        self.assertEqual(len(said), 140)
        for private in ("someone", "192.168", "box.internal", "\n", "\x1b", "~"):
            self.assertNotIn(private, said)


class WhatIsDue(Case):
    NIGHT, EVENING = datetime.datetime(2026, 12, 12, 5, 10), datetime.datetime(2026, 12, 12, 1)

    def due(self, when=EVENING, seen=()):
        return [t["what"] for t in self.m.due(set(seen), when)]

    def test_a_new_push_needs_a_new_check(self):
        self.pr(7, A)
        self.assertEqual(self.due(), ["#7"])
        self.status(A, "success")
        self.assertEqual(self.due(), [])
        self.github["pulls?"].clear()
        self.pr(7, B)
        self.assertEqual(self.due(), ["#7"])
        self.status(B, "pending")   # left by one that was killed: the caller holds the lock
        self.assertEqual(self.due(), ["#7"])
        self.assertEqual(self.due(seen=[B]), [])

    def test_the_labs_trouble_is_tried_again_a_few_times(self):
        self.pr(7, A)
        self.status(A, "error")
        r = {"sha": A, "state": "error", "tries": 1, "at": time.time()}
        self.m.write(self.m.result_path(A), json.dumps(r))
        self.assertEqual(self.due(), [])
        self.m.write(self.m.result_path(A), json.dumps({**r, "at": time.time() - 3600}))
        self.assertEqual(self.due(), ["#7"])
        self.m.write(self.m.result_path(A), json.dumps({**r, "at": time.time() - 3600, "tries": 3}))
        self.assertEqual(self.due(), [])

    def test_main_once_a_night_if_it_moved(self):
        self.github["pulls?"] = []
        self.branch()
        self.assertEqual(self.due(), [])
        self.assertEqual(self.due(self.NIGHT), ["main"])
        self.status(C, "success")
        self.assertEqual(self.due(self.NIGHT), [])
        self.branch(sha=B)     # merged into later that day: tomorrow's
        self.assertEqual(self.due(self.NIGHT), [])
        self.assertEqual(self.due(self.NIGHT + datetime.timedelta(days=1)), ["main"])

    def test_the_poll_checks_each_once_and_the_rest_wait_their_turn(self):
        self.pr(7, A)
        self.pr(8, B, ref="task/y")
        self.branch()
        done = []
        self.patch(self.m, "check", lambda t: done.append(t["what"]) or self.status(t["sha"], "failure") or "failure")
        self.assertEqual(self.m.poll(), 0)
        self.assertEqual([d for d in done if d != "main"], ["#7", "#8"])
        self.assertIn(("b", "pending", "Waiting for its turn"), self.said)
        held = self.m.lock(False)
        self.addCleanup(held.close)
        self.status(A, "pending")
        done.clear()
        self.assertEqual((self.m.poll(), done), (0, []))   # one at a time


class TheTrustedCopy(Case):
    def test_mains_copy_goes_on(self):
        self.branch()
        self.patch(self.m, "raw", lambda path, ref: f"main's {path} at {ref[:1]}")
        ran = []
        self.patch(self.m.os, "execve", lambda exe, argv, env: ran.append((argv[1:], env["LAB_CHECK_TRUSTED"])))
        self.m.as_main_has_it(["run", "--pr", "7"])
        me = os.path.join(self.home, "trusted", "lab-check")
        self.assertEqual(ran, [([me, "run", "--pr", "7"], "1")])
        with open(me) as f:
            self.assertEqual(f.read(), "main's scripts/lab-check at c")
        with open(os.path.join(self.home, "trusted", "check.sh")) as f:
            self.assertEqual(f.read(), "main's scripts/check.sh at c")


class TheBox(Case):
    def test_what_byre_is_asked_for(self):
        c = tomllib.loads(self.m.byre_config("lab-check-x", {"node": "22", "bun": "1.4.2", "python": "3.12"}, {"registry.npmjs.org": "1.2.3.4"}))
        self.assertEqual((c["skills"], c["egress"]), (["firewall"], ["registry.npmjs.org"]))
        self.assertLessEqual({"--memory=8g", "--cpus=8", "--pids-limit=4096", "--cap-drop=ALL", "--security-opt=no-new-privileges",
                              "--add-host=registry.npmjs.org:1.2.3.4", "--label=shepherdr.lab-check=lab-check-x"}, set(c["run_args"]))
        self.assertFalse([x for x in c["run_args"] if re.search(r"privileged|volume|mount|docker\.sock|cap-add|--net", x)])
        self.assertFalse({"mounts", "env_from_host", "ports"} & set(c))
        self.assertIn("latest-v22.x", str(c["dockerfile_post"]))
        self.assertIn("bun-v1.4.2", str(c["dockerfile_post"]))

    def test_byre_learns_nothing_of_the_person(self):
        with mock.patch.dict(os.environ, {"GH_TOKEN": "x", "GIT_AUTHOR_EMAIL": "x", "SSH_AUTH_SOCK": "x"}):
            env = self.m.bare_env()
        self.assertFalse({"GH_TOKEN", "GIT_AUTHOR_EMAIL", "SSH_AUTH_SOCK"} & set(env))
        self.assertEqual((env["GIT_CONFIG_GLOBAL"], env["HOME"]), ("/dev/null", os.path.join(self.home, "byre")))

    def test_it_only_removes_what_it_made(self):
        calls = []
        self.patch(self.m, "docker", lambda *a, **k: calls.append(a) or (True, ""))
        self.assertTrue(self.m.remove("somebodys-box"))
        self.assertTrue(self.m.remove("lab-check-aaaaaaa-00000000"))   # the right look, but no record of it
        self.assertEqual(calls, [])

    def test_whose_fault_a_failure_is(self):
        box = self.m.Box(A, {})
        box.id = "c1"
        events, reach = "oom 0\noom_kill 0\n", True
        self.patch(self.m, "docker", lambda *a, **k: (True, events) if "cat" in a else (reach, ""))
        self.assertIsNone(box.blame("tests", "ConnectionRefused"))      # a test's own words
        self.assertIsNone(box.blame("the packages", "lockfile had changes, but lockfile is frozen"))
        self.assertRaises(self.m.Lab, box.blame, "the packages", "error: ConnectionRefused downloading package")
        reach = False
        self.assertRaises(self.m.Lab, box.blame, "the packages", "error")
        events = "oom 1\noom_kill 1\n"
        self.assertRaises(self.m.Lab, box.blame, "tests", "")
        with open(os.path.join(ROOT, "scripts", "check.sh")) as f:
            self.assertIn(f'step "{self.m.INSTALL}"\nbun install', f.read())


class ADiscobox(Case):
    """The second kind of box, on another machine: chosen by a setting, with byre's rules kept."""
    AT = {"ssh": "me@box", "discobox": "/x/discobox"}

    def box(self, *answers):
        box = self.m.Discobox(self.AT, A, {"node": "22", "bun": "1.4.2", "python": "3.12"})
        box.id, box.asked = "sbx_1", []
        answers = list(answers)

        class Link:
            env, gone = {}, False

            def do(self, *a, timeout=60):
                box.asked.append(a)
                return answers.pop(0) if answers else (True, "")

            def lost(self):
                return self.gone
        box.link = Link()
        return box

    def choose(self, *words):
        with mock.patch.object(self.m.sys, "argv", ["lab-check"]):
            return self.m.main(["box", *words])

    def test_off_until_chosen_and_back(self):
        self.assertIs(type(self.m.a_box(A, {}, None)), self.m.Box)
        tried = []
        self.patch(self.m, "Link", lambda at: tried.append(at) or contextlib.nullcontext())
        command = os.path.join(self.home, "discobox")
        with open(command, "w") as f:
            f.write("#!/bin/sh\n")
        os.chmod(command, 0o755)
        self.assertEqual(self.choose("discobox", "--ssh", "me@box", "--discobox", command), 0)
        self.assertEqual((tried, type(self.m.a_box(A, {}, None))), ([{"ssh": "me@box", "discobox": command}], self.m.Discobox))
        self.assertEqual(self.choose("byre"), 0)
        self.assertIs(type(self.m.a_box(A, {}, None)), self.m.Box)
        for bad in (["--ssh=-oProxyCommand=x"], [], ["--ssh", "me@box", "--discobox", "/nowhere"]):
            self.assertEqual(self.choose("discobox", *bad), 2)
        self.assertIsNone(self.m.chosen())

    def test_a_machine_that_doesnt_answer_isnt_chosen(self):
        self.patch(self.m, "Link", mock.Mock(side_effect=self.m.Lab("the box's machine can't be reached")))
        self.assertEqual(self.choose("discobox", "--ssh", "me@box", "--discobox", sys.executable), 2)
        self.assertIsNone(self.m.chosen())

    def test_a_choice_that_cant_be_read_runs_nowhere(self):
        self.m.write(os.path.join(self.home, "where.json"), "{")
        self.assertRaises(self.m.Lab, self.m.a_box, A, {}, None)

    def test_what_the_box_is_asked_for(self):
        self.patch(self.m, "image", lambda tools, log: ("/i.tar", "lab-check-box:x"))
        box = self.box((True, '{\n  "id": "sbx_1"\n}'), (True, ""), (True, ""), (True, ""), (True, "ready\n"))
        box.folder = os.path.join(self.home, "box")
        os.makedirs(os.path.join(box.folder, "shepherdr"))
        link = box.link
        self.patch(self.m, "Link", lambda at: mock.Mock(__enter__=lambda s: link))
        box.start()
        create, script = box.asked[0], box.asked[-1][-1]
        self.assertIn("--egress-deny-by-default", create)
        self.assertEqual(create[create.index("--egress-allow") + 1], "registry.npmjs.org")
        self.assertFalse([w for w in create if re.search("secret|bind|api|skills|-e$|source", w)])
        run = next(x for x in script.splitlines() if "--name lab " in x)
        self.assertLessEqual({"--cpus=8", "--pids-limit=4096", "--cap-drop=ALL", "--security-opt=no-new-privileges", "--memory=18g"}, set(run.split()))
        self.assertIn("--network none", run)
        self.assertFalse(re.search(r"privileged|-v |mount|docker\.sock|cap-add", run))
        self.assertIn("size=39g", script)
        self.assertIn("--add-host=registry.npmjs.org:", run)

    def test_the_image_is_byres_recipe(self):
        text = self.m.dockerfile({"node": "22", "bun": "1.4.2"})
        for part in (self.m.BASE, "bun-v1.4.2", "latest-v22.x", self.m.CHROME_SUM, *self.m.APT):
            self.assertIn(part, text)

    def test_walls(self):
        self.box((True, "lo\n1\n1000\ntried\n")).walls()
        for said in ("open\nlo\n1\n1000\ntried\n", "eth0\nlo\n1\n1000\ntried\n", "lo\n0\n1000\ntried\n", ""):
            self.assertRaises(self.m.Lab, self.box((True, said)).walls)
        self.assertRaises(self.m.Lab, self.box((False, "")).walls)

    def test_a_dropped_link_and_a_full_disk_are_the_labs_trouble(self):
        box = self.box()
        box.going, box.link.gone = mock.Mock(), True
        box.ended.wait = lambda s: False
        box.watch()
        box.going.kill.assert_called()
        self.assertRaisesRegex(self.m.Lab, "link", box.blame, "tests", "")
        self.assertRaisesRegex(self.m.Lab, "wrote more than", self.box((True, "Used\n  14400M\n")).blame, "tests", "No space left on device")
        self.assertIsNone(self.box((True, "Used\n  5000M\n"), (True, "oom_kill 0\n")).blame("tests", "FAIL"))

    def test_a_machine_never_reached_leaves_nothing_to_remove(self):
        self.patch(self.m, "image", lambda tools, log: ("/i.tar", "x"))
        self.patch(self.m, "Link", mock.Mock(side_effect=self.m.Lab("the box's machine can't be reached")))
        box = self.m.Discobox(self.AT, A, {})

        def code():
            box.folder = os.path.join(self.home, "box")
            os.makedirs(os.path.join(box.folder, "shepherdr"))
        box.code = code
        self.assertRaisesRegex(self.m.Lab, "can't be reached", box.__enter__)
        self.assertEqual(os.listdir(self.m.records()), [])

    def test_only_its_own_box_is_removed_and_a_lost_machine_keeps_the_record(self):
        name = "lab-check-aaaaaaa-00000000"
        path = os.path.join(self.m.records(), name)
        rows = {"sandboxes": [{"id": "sbx_1", "config": {"name": name}}, {"id": "sbx_2", "config": {"name": "somebodys"}}]}
        self.m.write(path, json.dumps(self.AT))
        link = self.box((True, json.dumps(rows)), (True, ""), (True, ""), (True, '{"sandboxes": []}')).link
        asked = []
        do = link.do
        link.do = lambda *a, **k: asked.append(a) or do(*a, **k)
        self.assertTrue(self.m.remove(name, link))
        self.assertFalse(os.path.exists(path))
        self.assertEqual([a for a in asked if a[0] != "ls"], [("rm", "sbx_1"), ("admin", "box", "purge", "sbx_1")])
        self.m.write(path, json.dumps(self.AT))
        self.patch(self.m, "Link", mock.Mock(side_effect=self.m.Lab("the box's machine can't be reached")))
        self.assertFalse(self.m.remove(name))
        self.assertTrue(os.path.exists(path), "the next start tries again")


FAKE_GH = """#!/bin/sh
echo "$*" >> "$(dirname "$0")/gh.log"
case "$*" in
*statuses/*) echo '{}' ;;
*contents/*) echo "python-version: '3.12'"; echo "node-version: '22'"; echo "bun-version: 1.4.2" ;;
*pulls/7*) echo '{"state":"open","user":{"login":"me"},"head":{"sha":"SHA","ref":"x","repo":{"full_name":"me/r"}}}' ;;
*activity*) echo '[{"after":"SHA","actor":{"login":"me"}}]' ;;
*/status*) echo '{"statuses":[]}' ;;
esac
""".replace("SHA", A)
FAKE_BYRE = """#!/bin/sh
[ "$1" = develop ] || exit 0
touch "$(dirname "$0")/up"
exec sleep 60
"""
FAKE_DOCKER = """#!/bin/sh
d=$(dirname "$0")
case "$*" in
ps*) [ -e "$d/up" ] && echo c1 ;;
"rm -f c1") rm "$d/up" ;;
*/proc/1/comm*) echo bash ;;
*tried*) echo tried ;;
"exec -w"*) echo "==> a slow step"; exec sleep 60 ;;
esac
exit 0
"""


class Killed(unittest.TestCase):
    """The real script, with fakes for gh, git, byre and docker: a check that is stopped or killed leaves no box."""

    def setUp(self):
        self.bin, self.home = tempfile.mkdtemp(prefix="lab-bin-"), tempfile.mkdtemp(prefix="lab-home-")
        self.addCleanup(shutil.rmtree, self.bin, True)
        self.addCleanup(shutil.rmtree, self.home, True)
        for name, text in (("gh", FAKE_GH), ("git", "#!/bin/sh\n"), ("byre", FAKE_BYRE), ("docker", FAKE_DOCKER)):
            with open(os.path.join(self.bin, name), "w") as f:
                f.write(text)
            os.chmod(f.name, 0o755)
        self.p = subprocess.Popen([sys.executable, SCRIPT, "run", "--pr", "7", "--this-copy"], text=True, stdout=subprocess.PIPE,
                                  stderr=subprocess.STDOUT, env={**os.environ, "PATH": f"{self.bin}:{os.environ['PATH']}", "LAB_CHECK_REPO": "me/r",
                                                                 "LAB_CHECK_HOME": self.home, "LAB_CHECK_BYRE": os.path.join(self.bin, "byre")})
        self.addCleanup(self.p.stdout.close)
        self.addCleanup(self.p.wait)
        self.addCleanup(self.p.kill)
        self.heard = ""
        while "a slow step" not in self.heard:
            text = self.p.stdout.readline()
            self.assertTrue(text, self.heard)
            self.heard += text
        self.assertTrue(os.path.exists(os.path.join(self.bin, "up")))

    def gone(self):
        for _ in range(100):
            if not os.path.exists(os.path.join(self.bin, "up")) and not os.listdir(os.path.join(self.home, "boxes")):
                return True
            time.sleep(0.1)
        return False

    def test_stopped(self):
        self.p.send_signal(signal.SIGTERM)
        self.assertEqual(self.p.wait(30), 2)
        self.assertTrue(self.gone())
        with open(os.path.join(self.bin, "gh.log")) as f:
            last = f.read().splitlines()[-1]
        self.assertIn(f"statuses/{A} -f state=error", last)
        self.assertIn("the check was stopped", last)

    def test_killed_outright(self):
        self.p.kill()
        self.p.wait()
        self.assertTrue(self.gone(), "its janitor removes the box")


class ByItself(Case):
    def test_on_and_off_write_only_its_own_units(self):
        calls, config = [], os.path.join(self.home, "config")
        self.patch(self.m.subprocess, "run", lambda argv, **k: calls.append(argv))
        self.patch(self.m.shutil, "which", lambda t: f"/tools/{t}")
        with mock.patch.dict(os.environ, {"XDG_CONFIG_HOME": config}):
            self.assertEqual(self.m.switch(True), 0)
            units = os.path.join(config, "systemd", "user")
            self.assertEqual(sorted(os.listdir(units)), ["shepherdr-lab-check.service", "shepherdr-lab-check.timer"])
            with open(os.path.join(units, "shepherdr-lab-check.service")) as f:
                self.assertIn(f"ExecStart=/tools/python3 {self.home}/lab-check poll\nEnvironment=PATH=/tools:", f.read())
            self.assertTrue(os.path.exists(os.path.join(self.home, "check.sh")))
            self.assertEqual(calls[-1], ["systemctl", "--user", "enable", "--now", "shepherdr-lab-check.timer"])
            self.assertEqual(self.m.switch(False), 0)
            self.assertEqual(os.listdir(units), [])


class OneListOfSteps(unittest.TestCase):
    def test_the_workflow_runs_the_same_file_and_only_by_hand(self):
        with open(os.path.join(ROOT, ".github", "workflows", "check.yml")) as f:
            text = f.read()
        self.assertEqual(re.findall(r"^\s+run: (.*)$", text, re.M), ["bash scripts/check.sh"])
        self.assertEqual(re.findall(r"^  (\w+):", text[text.index("\non:"):text.index("\nconcurrency:")], re.M), ["workflow_dispatch"])


class ShepherdrReadsIt(unittest.TestCase):
    """The card, the merge and the news read a commit status (state, context), not only a workflow's run."""

    def setUp(self):
        from shepherdr_task import ghnews, github, labcheck, proof
        self.ghnews, self.github, self.labcheck, self.proof = ghnews, github, labcheck, proof
        self.home = tempfile.mkdtemp(prefix="lab-check-")
        self.addCleanup(shutil.rmtree, self.home, True)
        p = mock.patch.dict(os.environ, {"LAB_CHECK_HOME": self.home})
        p.start()
        self.addCleanup(p.stop)

    def view(self, state, *more):
        return {"state": "OPEN", "headRefOid": A, "mergeable": "MERGEABLE", "mergeStateStatus": "CLEAN",
                "statusCheckRollup": [{"__typename": "StatusContext", "context": "lab check", "state": state, "targetUrl": "",
                                       "startedAt": "2026-12-12T10:00:00Z"}, *more]}

    def result(self, state, text="", log=""):
        for kind, name, what in (("results", f"{A}.json", json.dumps({"sha": A, "state": state, "text": text})), ("logs", f"{A}.log", log)):
            os.makedirs(os.path.join(self.home, kind), exist_ok=True)
            with open(os.path.join(self.home, kind, name), "w") as f:
                f.write(what)

    def test_the_card_and_the_merge(self):
        g = self.github
        for state, word, card in (("PENDING", "running", "1 of 1 still running"), ("SUCCESS", "passed", "All 1 passed"),
                                  ("FAILURE", "failed", "1 failing: lab check"), ("ERROR", "failed", "1 failing: lab check")):
            v = self.view(state)
            self.assertEqual(g.checks_state(v), word)
            with mock.patch.object(self.proof, "pr_view", lambda t: v):
                self.assertEqual(self.proof.checks_of({"pr": {"number": 7}})["text"], card)
            self.assertEqual(g.pr_pending(v), state == "PENDING")
            self.assertEqual(g.pr_wait(v, 0), {"PENDING": g.CHECKS_RUNNING, "SUCCESS": None}.get(state, g.BACK_TO_AGENT))

    def test_merge_when_checks_pass_waits_on_the_required_one_only(self):
        other = {"__typename": "CheckRun", "name": "check", "status": "QUEUED", "conclusion": ""}
        with mock.patch.object(self.github, "required_checks", lambda t: {"lab check"}):
            v = self.github.merge_checks({}, self.view("SUCCESS", other))
            self.assertEqual((self.github.pr_pending(v), v["optional_checks"]), (False, ["check"]))
            self.assertTrue(self.github.pr_pending(self.github.merge_checks({}, self.view("PENDING", other))))

    def test_a_task_hears_whose_trouble_it_is(self):
        self.assertIsNone(self.labcheck.lines_for(A))
        self.result("error", "The lab's trouble, not the code's: the box went away")
        self.assertIn("Nothing to fix in the code", self.labcheck.lines_for(A)[0])
        self.result("failure", "Failed: tests", "x" * 5000 + "\nFAIL: test_a")
        said = "\n".join(self.labcheck.lines_for(A))
        self.assertIn("FAIL: test_a", said)
        self.assertIn(os.path.join(self.home, "logs", f"{A}.log"), said)
        self.assertLess(len(said), 3500)
        self.assertIsNone(self.labcheck.lines_for("../" + A))

    def test_main_going_red(self):
        def answer(*shas):
            return json.dumps({"data": {"repository": {"ref": {"target": {"history": {"nodes": [
                {"oid": sha, "status": {"contexts": [{"context": "ci/other", "state": "FAILURE"}, {"context": "lab check", "state": st}]}
                 if st else None} for sha, st in shas]}}}}}})

        def gh(*a, **k):
            if a[:2] == ("api", "graphql"):
                return True, rows, ""
            if a[:2] == ("run", "list"):
                return True, "[]", ""
            if "/commits?" in a[1]:
                return True, json.dumps([C, B, A]), ""
            return True, json.dumps(["Work"]), ""

        class Store:
            loc = {"folder": "/r"}
        self.result("failure", "Failed: tests", "FAIL: test_a")
        with mock.patch.object(self.ghnews, "gh", gh), mock.patch.object(self.labcheck, "gh", gh):
            # the newest has none yet, the one before had the lab's trouble: the last one with a verdict decides
            rows = answer((C, None), (B, "ERROR"), (A, "FAILURE"))
            w, report = {"repo": "o/r"}, {}
            self.ghnews.main_check(Store, "main", w, report)
            self.assertEqual((w["red"], report["main_red"][0]["commit"]), (A, A))
            self.assertIn("lab check", w["notice"]["text"])
            self.assertIn("FAIL: test_a", w["notice"]["text"])
            rows = answer((C, "SUCCESS"), (B, "ERROR"), (A, "FAILURE"))
            self.ghnews.main_check(Store, "main", w, report)
            self.assertEqual((w["green"], w.get("red")), (C, None))


if __name__ == "__main__":
    unittest.main()

"""fork: scripts/lab, the throwaway box (docs/develop.md, "The lab"), against a fake discobox that runs a box's commands in
a folder here: closed before it starts, always on this worktree's code, nothing left behind, every trouble in words."""
import home_guard  # noqa: F401  (first: a throwaway home)
import contextlib
import importlib.machinery
import importlib.util
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPT = os.path.join(ROOT, "scripts", "lab")

FAKE = r'''#!%s
import json, os, shutil, subprocess, sys
D, a = %r, sys.argv[1:]
P = D + "/boxes.json"
def load(): return json.load(open(P)) if os.path.exists(P) else {}
def save(b): json.dump(b, open(P, "w"))
open(D + "/calls", "a").write(" ".join(x if len(x) < 200 else "..." for x in a) + "\n")
b = load()
if a[0] == "run":
    i = "sbx_%%08d" %% (len(b) + 1 + int(os.path.exists(D + "/n") and open(D + "/n").read() or 0)); open(D + "/n", "w").write(str(len(b) + 1))
    t = dict(x.split("=", 1) for n, x in enumerate(a) if a[n - 1] == "--tag")
    b[i] = dict(id=i, meta=dict(tags=t), egress={}, createdAt="2026-01-01T00:00:00", runtime=dict(displayState="running"),
                pool=dict(availableStorageBytes=100 * 10**9)); save(b)
    print(json.dumps(b[i]))
elif a[0] == "ls": print(json.dumps(dict(sandboxes=list(b.values()))))
elif a[:3] == ["admin", "box", "update"]:
    if os.path.exists(D + "/wont-close"): print("{}"); sys.exit()
    b[a[3]]["egress"] = dict(denyByDefault=True, allow=a[a.index("--egress-allow") + 1].split(",")); save(b); print(json.dumps(b[a[3]]))
elif a[:3] == ["admin", "box", "purge"]: b.pop(a[3], None); save(b); shutil.rmtree(D + "/" + a[3], True)
elif a[0] == "rm": b[a[1]]["runtime"]["displayState"] = "archived"; save(b)
elif a[0] == "exec":
    if a[1] not in b: sys.exit("404 sandbox not found")
    if not b[a[1]]["egress"].get("denyByDefault"): sys.exit("used before it was closed")
    h = D + "/" + a[1]; os.makedirs(h + "/tmp", exist_ok=True); c = a[3:]
    if c[0] == "/usr/bin/python3": c[0] = sys.executable
    os.chdir(h); sys.exit(subprocess.run(c, env=dict(os.environ, HOME=h, TMPDIR=h + "/tmp")).returncode)
'''


# the script as a program, with its way to the machine faked as setUp does
SCRIPT_OK = os.path.join(tempfile.mkdtemp(prefix="lab-"), "lab")
with open(SCRIPT_OK, "w") as f:
    f.write("""import importlib.machinery, importlib.util, os, sys
l = importlib.machinery.SourceFileLoader("lab", os.environ["LAB_TEST_SCRIPT"])
m = importlib.util.module_from_spec(importlib.util.spec_from_loader("lab", l)); l.exec_module(m)
m.Link.up = lambda s: None; m.Link.answers = lambda s, wait=8: True; m.Link.master = lambda s, what: True
sys.exit(m.main(sys.argv[1:]))
""")


def load():
    loader = importlib.machinery.SourceFileLoader("lab", SCRIPT)
    sys.dont_write_bytecode, was = True, sys.dont_write_bytecode
    try:
        m = importlib.util.module_from_spec(importlib.util.spec_from_loader("lab", loader))
        loader.exec_module(m)
    finally:
        sys.dont_write_bytecode = was
    return m


class Case(unittest.TestCase):
    def setUp(self):
        self.m = load()
        self.dir = os.path.realpath(tempfile.mkdtemp(prefix="lab-"))
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.server = self.dir + "/server"
        os.mkdir(self.server)
        cli = self.dir + "/discobox"
        with open(cli, "w") as f:
            f.write(FAKE % (sys.executable, self.server))
        os.chmod(cli, 0o755)
        self.patch(mock.patch.dict(os.environ, SHEPHERDR_HOME=self.dir + "/home", SHEPHERDR_LAB_MACHINE="me@box.example",
                                   SHEPHERDR_LAB_DISCOBOX=cli, XDG_RUNTIME_DIR=self.dir, SHEPHERDR_BROWSER_TASK="app#7"))
        self.patch(mock.patch.object(self.m.Link, "up", lambda s: None))
        self.patch(mock.patch.object(self.m.Link, "answers", lambda s, wait=8: True))
        self.patch(mock.patch.object(self.m.Link, "master", lambda s, what: True))
        self.patch(mock.patch.object(self.m, "kit", lambda: []))
        self.top = self.repo("app")

    def patch(self, p):
        self.addCleanup(p.stop)
        return p.start()

    def repo(self, name):
        top = os.path.join(self.dir, name)
        os.mkdir(top)
        self.git(top, "init", "-q")
        self.write(top, "a.txt", "one\n")
        self.write(top, "old.txt", "old\n")
        self.write(top, ".gitignore", "built/\n")
        self.git(top, "add", "-A")
        self.git(top, "commit", "-qm", "first")
        return top

    def git(self, top, *a):
        return subprocess.run(("git", "-C", top, "-c", "user.name=t", "-c", "user.email=t@example.invalid") + a, check=True,
                              stdout=subprocess.PIPE).stdout.decode()

    def write(self, top, name, text):
        with open(os.path.join(top, name), "w") as f:
            f.write(text)

    def lab(self, *args, top=None):
        """(exit, what it printed, what it said)"""
        out, err = io.TextIOWrapper(io.BytesIO(), write_through=True), io.TextIOWrapper(io.BytesIO(), write_through=True)
        was = os.getcwd()
        os.chdir(top or self.top)
        try:
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                code = self.m.main(list(args))
        finally:
            os.chdir(was)
        return code, out.buffer.getvalue().decode(), err.buffer.getvalue().decode()

    def boxes(self):
        p = self.server + "/boxes.json"
        if not os.path.exists(p):
            return {}
        with open(p) as f:
            return json.load(f)


class Box(Case):
    def test_up_run_ls_down(self):
        before = self.git(self.top, "count-objects")
        self.write(self.top, "new.txt", "not committed\n")
        code, out, err = self.lab("up")
        self.assertEqual(code, 0, err)
        self.assertIn("1 uncommitted file", err)
        (box,) = self.boxes().values()
        self.assertEqual(box["egress"], {"denyByDefault": True, "allow": ["registry.npmjs.org"]})
        self.assertEqual(self.lab("up")[1], out)                      # the same box again
        code, out, err = self.lab("run", "--", "sh", "-c", "cat new.txt; exit 7")
        self.assertEqual((code, out), (7, "not committed\n"))
        self.assertIn("the box holds", err)
        ls = self.lab("ls")[1]
        for word in ("app", "app#7", "registry.npmjs.org", box["id"]):
            self.assertIn(word, ls)
        self.assertEqual(self.lab("down")[0], 0)
        self.assertEqual(self.boxes(), {})
        self.assertEqual(self.lab("ls")[1], "no lab boxes\n")
        code, _, err = self.lab("run", "--", "true")
        self.assertEqual(code, 125)
        self.assertIn("lab up", err)
        self.assertEqual(self.git(self.top, "count-objects"), before)  # nothing written into the repo

    def test_more_hosts_only_by_the_flag(self):
        self.lab("up", "--allow", "github.com")
        self.assertEqual(list(self.boxes().values())[0]["egress"]["allow"], ["registry.npmjs.org", "github.com"])
        self.lab("up", "--allow", "")
        self.assertEqual(list(self.boxes().values())[0]["egress"]["allow"], ["registry.npmjs.org"])
        self.assertEqual(self.lab("up", "--allow=a b")[0], 125)

    def test_a_box_that_cant_be_closed_is_removed_unused(self):
        open(self.server + "/wont-close", "w").close()
        code, _, err = self.lab("up")
        self.assertEqual(code, 125)
        self.assertIn("couldn't close", err)
        self.assertEqual(self.boxes(), {})
        self.assertEqual(self.m.records(), [])

    def test_a_full_machine_is_refused_before_a_box(self):
        with mock.patch.dict(os.environ, SHEPHERDR_LAB_FREE_GB="500"):
            self.lab("up")                                             # no box yet: the server names no pool
            code, _, err = self.lab("up", top=self.repo("second"))
        self.assertEqual(code, 125)
        self.assertIn("lab gc", err)
        self.assertEqual(len(self.boxes()), 1)


class Code(Case):
    def same(self):
        """The box has exactly this worktree's files."""
        want = {}
        for n in os.listdir(self.top):
            if n not in (".git", "built"):
                with open(os.path.join(self.top, n)) as f:
                    want[n] = f.read()
        _, out, _ = self.lab("run", "--", sys.executable, "-c",
                             "import os,json;print(json.dumps({f:open(f).read() for f in os.listdir('.') if f not in ('.git','built')}))")
        self.assertEqual(json.loads(out), want)

    def test_never_stale(self):
        self.lab("up")
        self.same()
        self.write(self.top, "a.txt", "two\n")                         # changed
        self.same()
        os.remove(os.path.join(self.top, "old.txt"))                   # deleted
        self.write(self.top, "staged.txt", "s\n")
        self.git(self.top, "add", "staged.txt")                        # only staged
        self.same()
        self.git(self.top, "add", "-A")
        self.git(self.top, "commit", "-qm", "second")                  # committed
        _, out, err = self.lab("run", "--", "git", "log", "--format=%s", "-1")
        self.assertEqual(out, "second\n")
        self.assertIn("the worktree moved on", err)
        self.git(self.top, "commit", "-q", "--amend", "-m", "rewritten")
        self.git(self.top, "reset", "-q", "--hard", "HEAD~1")          # and back
        self.same()
        self.assertIn("as this worktree", self.lab("run", "--", "true")[2])

    def test_what_a_command_changed_is_put_back(self):
        self.lab("up")
        self.lab("run", "--", "sh", "-c", "echo broken > a.txt; mkdir built; echo k > built/k")
        self.assertEqual(self.lab("run", "--as-is", "--", "cat", "a.txt")[1], "broken\n")
        _, out, err = self.lab("run", "--", "cat", "a.txt", "built/k")  # ignored files stay
        self.assertEqual(out, "one\nk\n")
        self.assertIn("a command changed files", err)

    def test_no_new_code_under_a_running_command(self):
        self.lab("up")
        (i,) = self.boxes()
        rec = self.m.records()[0]
        tree = self.m.read("%s/%s/.lab/state.json" % (self.server, i))["tree"]
        p = subprocess.Popen([self.dir + "/discobox", "exec", i, "--", "/usr/bin/python3", "-c", self.m.BOX, "go",
                              json.dumps(dict(folder=rec["folder"], tree=tree, rel="", cmd=["sh", "-c", "echo on; sleep 3"]))],
                             stdout=subprocess.PIPE)
        self.addCleanup(p.stdout.close)
        p.stdout.readline()
        self.write(self.top, "a.txt", "newer\n")
        code, _, err = self.lab("run", "--", "true")
        self.assertEqual(code, 125)
        self.assertIn("still running in this box on the older code", err)
        p.wait()
        self.same()


    @unittest.skipUnless(os.path.isdir("/proc/self"), "the box is Linux")
    def test_what_a_killed_run_left_is_ended(self):
        self.lab("up")
        out = self.dir + "/pid"
        p = subprocess.Popen([sys.executable, "-B", SCRIPT_OK, "run", "--", "sh", "-c", "echo $$ > %s; exec sleep 60" % out],
                             cwd=self.top, env=dict(os.environ, LAB_TEST_SCRIPT=SCRIPT), stderr=subprocess.DEVNULL)
        for _ in range(100):
            if os.path.exists(out) and os.path.getsize(out):
                break
            time.sleep(0.1)
        with open(out) as f:
            pid = int(f.read())
        self.assertNotIn("ended a command", self.lab("run", "--", "true")[2])    # its lab command lives: left alone
        p.kill()
        p.wait()
        self.assertIn("ended a command", self.lab("run", "--", "true")[2])
        for _ in range(50):
            with contextlib.suppress(OSError), open("/proc/%d/stat" % pid) as f:
                if f.read().split()[2] == "Z":
                    break
                time.sleep(0.1)
                continue
            break
        else:
            self.fail("still going")


class Gc(Case):
    def test_only_its_own_and_only_abandoned(self):
        second, third = self.repo("second"), self.repo("third")
        for t in (self.top, second, third):
            self.lab("up", top=t)
        b = self.boxes()
        b["sbx_someoneelse"] = dict(list(b.values())[0], id="sbx_someoneelse", meta={"tags": {"shepherdr-lab": "x", "for": "theirs", "from": "other"}})
        b["sbx_notthelabs"] = dict(list(b.values())[0], id="sbx_notthelabs", meta={"tags": {}})
        with open(self.server + "/boxes.json", "w") as f:
            json.dump(b, f)
        shutil.rmtree(second)
        with mock.patch.object(self.m.shutil, "which", lambda c: self.dir + ("/discobox" if "discobox" in c else "/task")):
            with open(self.dir + "/task", "w") as f:
                f.write("#!/bin/sh\ncase \"$4\" in *third) echo '{\"state\": \"done\"}';; *) echo '{\"state\": \"running\"}';; esac\n")
            os.chmod(self.dir + "/task", 0o755)
            self.assertIn("would remove the box of second", self.lab("gc", "--dry-run")[1])
            self.assertEqual(len(self.boxes()), 5)
            out = self.lab("gc")[1]
        self.assertIn("second: its worktree is gone", out)
        self.assertIn("third: its task is done", out)
        self.assertNotIn("app", out)
        self.assertEqual(len(self.boxes()), 3)
        self.assertLessEqual({"sbx_someoneelse", "sbx_notthelabs"}, set(self.boxes()))

    def test_a_box_whose_maker_was_killed_is_found_by_its_mark(self):
        self.lab("up")
        rec = self.m.records()[0]
        del rec["id"], rec["ready"]
        self.m.save(rec)
        self.lab("up")
        self.assertEqual(len(self.boxes()), 1)


class Trouble(Case):
    def test_no_setting_says_what_to_set(self):
        with mock.patch.dict(os.environ):
            del os.environ["SHEPHERDR_LAB_MACHINE"]
            code, _, err = self.lab("ls")
        self.assertEqual(code, 125)
        self.assertEqual(err.count("\n"), 1)
        self.assertIn("machine = login@machine", err)
        self.assertIn("lab.conf", err)

    def test_the_settings_file(self):
        os.makedirs(self.dir + "/home/config")
        with open(self.dir + "/home/config/lab.conf", "w") as f:
            f.write("# where\nmachine = you@there\nsocket = /s\n")
        with mock.patch.dict(os.environ):
            del os.environ["SHEPHERDR_LAB_MACHINE"]
            got = self.m.settings()
        self.assertEqual((got["machine"], got["socket"]), ("you@there", "/s"))

    def test_each_ssh_trouble_in_words(self):
        link = self.m.Link(self.m.settings())
        for ssh, word in (("connect to host x port 22: Connection timed out", "asleep"), ("", "asleep"),
                          ("me@x: Permission denied (publickey).", "refuses this login"), ("Host key verification failed.", "key"),
                          ("ssh: Could not resolve hostname x", "name"), ("connect to host x: Connection refused", "try again")):
            self.assertIn(word, link.why(ssh))

    def test_a_dropped_connection_ends_the_command(self):
        self.lab("up")
        ok = [True]
        self.m.LOOK = 0.2
        with mock.patch.object(self.m.Link, "master", lambda s, what: ok[0]):
            threading.Timer(1, lambda: ok.__setitem__(0, False)).start()
            t = time.time()
            code, _, err = self.lab("run", "--", "sleep", "20")
        self.assertEqual(code, 125)
        self.assertIn("dropped in the middle", err)
        self.assertLess(time.time() - t, 10)

    def test_a_stopped_box_is_said(self):
        self.lab("up")
        (i,) = self.boxes()
        shutil.rmtree("%s/%s/tmp" % (self.server, i))
        self.assertIn("started again", self.lab("run", "--", "true")[2])
        self.assertNotIn("started again", self.lab("run", "--", "true")[2])

    def test_a_full_disk_in_the_box(self):
        self.lab("up")
        code, _, err = self.lab("run", "--", "sh", "-c", "echo 'x: No space left on device' >&2; exit 1")
        self.assertEqual(code, 125)
        self.assertIn("lab gc", err)

    def test_never_an_empty_box_name(self):
        for i in ("", None, "app", "--x"):
            with self.assertRaises(self.m.Lab):
                self.m.good_id(i)

    def test_a_quiet_command_says_it_still_runs(self):
        self.lab("up")
        self.m.QUIET = 0.5
        self.assertIn("still running", self.lab("run", "--", "sleep", "2")[2])


class Pins(unittest.TestCase):
    def test_the_versions_the_check_names(self):
        m = load()
        with open(os.path.join(ROOT, ".github", "workflows", "check.yml")) as f:
            check = f.read()
        pin = lambda name: re.search(name + r"-version: '?([\d.]+)", check).group(1)
        self.assertIn("/cpython-%s." % pin("python"), m.KIT["python"][0])
        self.assertIn("/v%s." % pin("node"), m.KIT["node"][0])
        self.assertIn("-%s.tgz" % pin("bun"), m.KIT["bun"][0])
        with open(os.path.join(ROOT, "scripts", "lab-check")) as f:
            theirs = f.read()
        self.assertIn('CHROME_VERSION = "%s"' % m.KIT["chrome"][0].split("/")[4], theirs)
        self.assertIn(m.KIT["chrome"][1], theirs)
        for line in m.DEBS.split("\n"):
            self.assertRegex(line, r"^($|[\w./+~-]+\.deb [0-9a-f]{64}$)")

    def test_the_box_side_compiles(self):
        compile(load().BOX, "BOX", "exec")


if __name__ == "__main__":
    unittest.main()

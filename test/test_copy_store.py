"""fork: (Test copies show real tasks) what shepherdr-task starts in herdr-core for a test copy (its own
SHEPHERDR_TASK_STORE) keeps that store: a terminal gets the core's environment, so without it the copy's scheduler and
its tasks' agents read and wrote the real lists. The real one's commands stay exactly as they were."""
import home_guard  # noqa: F401  (first: a throwaway HOME)

import json
import os
import subprocess
import sys
import unittest
from types import SimpleNamespace
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "mods", "tasks", "bin"))
import shepherdr_task.launch as launch  # noqa: E402
import shepherdr_task.scheduler as scheduler  # noqa: E402

COPY = {"SHEPHERDR_TASK_STORE": "/tmp/copy/tasks", "SHEPHERDR_TASK_SETTINGS": "/tmp/copy/settings.json",
        "SHEPHERDR_SESSION": "lab", "SHEPHERDR_NO_MIGRATE": "1"}


class CopyStore(unittest.TestCase):
    def env(self, copy):
        keep = {k: v for k, v in os.environ.items() if k not in COPY}
        return mock.patch.dict(os.environ, {**keep, **(COPY if copy else {})}, clear=True)

    def scheduler_argv(self, copy):
        ran = []

        def run(argv, *a, **k):
            ran.append(argv)
            return subprocess.CompletedProcess(argv, 0, "{}", "")
        busy = {"folder": "/x", "tasks": [{"id": 1, "state": "running"}]}
        with self.env(copy), mock.patch.object(scheduler, "run", run), mock.patch.object(scheduler, "hc_json", lambda *a: None), \
                mock.patch.object(scheduler, "store_files", lambda: ["x"]), mock.patch.object(scheduler, "read_list", lambda p: busy):
            self.assertTrue(scheduler.ensure_scheduler()["started"])
        return ran[0][ran[0].index("--") + 1:]

    def agent_env(self, copy):
        """What a task's agent sees when a core without any of it runs its command."""
        ran = []

        def run(argv, *a, **k):
            ran.append(argv)
            return subprocess.CompletedProcess(argv, 0, json.dumps({"address": "t9"}), "")
        s = SimpleNamespace(key=lambda t: "dev#6", dirty=False)
        with self.env(copy), mock.patch.object(launch, "run", run), mock.patch.object(launch, "folder_for", lambda s, t: "/tmp"), \
                mock.patch.object(launch, "agent_name", lambda *a: "dev-6-x"), mock.patch.object(launch, "track", lambda *a: None), \
                mock.patch.object(launch, "coordinator_tab", lambda a: None), mock.patch.object(launch, "own_argv", lambda a, *_: a), \
                mock.patch.object(launch, "in_shell", lambda a: a), mock.patch.object(launch, "low_priority", lambda a, n: a), \
                mock.patch.object(launch, "guard_argv", lambda a: a):
            launch.launch(s, {"id": 6, "title": "x", "agents": []}, ["env"], "sp1")
        argv = ran[0][ran[0].index("--") + 1:]
        out = subprocess.run(argv, env={"PATH": os.environ["PATH"], "HOME": os.environ["HOME"]}, capture_output=True, text=True, timeout=20).stdout
        return dict(ln.split("=", 1) for ln in out.splitlines() if "=" in ln)

    def test_a_copys_scheduler_watches_the_copys_lists(self):
        self.assertEqual(self.scheduler_argv(True), ["env", *(f"{k}={v}" for k, v in COPY.items()), sys.executable, scheduler.ENTRY, "scheduler"])

    def test_a_copys_agent_keeps_the_copys_lists(self):
        env = self.agent_env(True)
        self.assertEqual({k: env.get(k) for k in COPY}, COPY)

    def test_the_real_ones_commands_are_as_before(self):
        self.assertEqual(self.scheduler_argv(False), [sys.executable, scheduler.ENTRY, "scheduler"])
        self.assertFalse(set(COPY) & set(self.agent_env(False)))


ARTS = {"SHEPHERDR_ARTIFACT_STORE": "/tmp/copy/artifacts"}


class CopyArtifacts(CopyStore):
    """fork: (Test copies use own artifacts) what shepherdr-task starts for a copy keeps its own artifacts too, and its
    proof and artifact moves read them; unset, as before."""

    def env(self, copy):
        keep = {k: v for k, v in os.environ.items() if k not in COPY and k not in ARTS}
        return mock.patch.dict(os.environ, {**keep, **({**COPY, **ARTS} if copy else {})}, clear=True)

    def test_a_copys_scheduler_watches_the_copys_lists(self):
        argv = self.scheduler_argv(True)
        self.assertIn("SHEPHERDR_ARTIFACT_STORE=/tmp/copy/artifacts", argv)

    def test_a_copys_agent_keeps_the_copys_lists(self):
        self.assertEqual(self.agent_env(True).get("SHEPHERDR_ARTIFACT_STORE"), "/tmp/copy/artifacts")

    def test_proof_and_moves_read_the_copys_artifacts(self):
        code = "import shepherdr_task.proof as p, shepherdr_task.store as s; print(p.ARTIFACTS); print(s.ARTIFACTS)"
        bindir = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "mods", "tasks", "bin")
        run = lambda env: subprocess.run([sys.executable, "-B", "-c", code], cwd=bindir, env=env, capture_output=True, text=True, check=True).stdout.split()
        base = {k: v for k, v in os.environ.items() if k not in COPY and k not in ARTS}
        self.assertEqual(run({**base, **ARTS}), [ARTS["SHEPHERDR_ARTIFACT_STORE"]] * 2)
        plain = run(base)
        self.assertEqual(plain[0], os.path.join(os.environ["HOME"], ".herdr", "artifacts"))
        self.assertEqual(plain, [plain[0]] * 2)


if __name__ == "__main__":
    unittest.main()

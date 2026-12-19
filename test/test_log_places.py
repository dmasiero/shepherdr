"""fork: (Shepherdr rests when idle) An agent's session log is read on from where the last tick's process got to
(shepherdr_task/log_places.py), and what is found is always what reading the whole log finds."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import datetime
import json
import os
import random
import stat
import sys
import tempfile
import time
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "mods", "tasks", "bin"))
sys.dont_write_bytecode = True
from shepherdr_task import agents, log_places  # noqa: E402


def stamp(ago=0):
    return datetime.datetime.fromtimestamp(time.time() - ago, datetime.timezone.utc).isoformat().replace("+00:00", "Z")


def started(job, ago=60):
    return {"type": "user", "timestamp": stamp(ago), "toolUseResult": {"backgroundTaskId": job}, "message": {"role": "user", "content": [
        {"tool_use_id": "c" + job, "type": "tool_result", "content": f"Command running in background with ID: {job}. Output"}]}}


def ended(job, ago=30):
    return {"type": "queue-operation", "operation": "enqueue", "timestamp": stamp(ago),
            "content": f"<task-notification>\n<task-id>{job}</task-id>\n<status>completed</status>\n</task-notification>"}


def call(i, ago=20, name="Bash"):
    return {"type": "assistant", "timestamp": stamp(ago), "message": {"role": "assistant", "content": [
        {"type": "tool_use", "id": f"toolu_{i}", "name": name, "input": {"command": "make"}}]}}


def answered(i, ago=10):
    return {"type": "user", "timestamp": stamp(ago), "message": {"role": "user", "content": [
        {"tool_use_id": f"toolu_{i}", "type": "tool_result", "content": "ok é"}]}}


def codex(i, sid, ago, done=False):
    """Codex: a command left running (a session id), or its poll that says it exited."""
    arg = json.dumps({"session_id": sid} if done else {"cmd": ["gh", "pr", "checks"]})
    out = json.dumps({"exit_code": 0} if done else {"session_id": sid})
    return [{"type": "response_item", "timestamp": stamp(ago), "payload": {"type": "function_call", "call_id": f"k{i}", "arguments": arg}},
            {"type": "response_item", "timestamp": stamp(ago), "payload": {"type": "function_call_output", "call_id": f"k{i}", "output": out}}]


class LogPlaces(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.log = os.path.join(self.dir, "s.jsonl")
        self.places = os.path.join(self.dir, ".log-places")
        self.lines_read = 0
        real = agents._bg_scan

        def scan(lines, seen):
            self.lines_read += sum(1 for x in lines if x)
            return real(lines, seen)
        for p in (mock.patch.object(log_places, "PLACES", self.places), mock.patch.object(agents, "_bg_scan", scan)):
            p.start()
            self.addCleanup(p.stop)
        self.addCleanup(agents._bg_cache.clear)
        self.fresh()

    def fresh(self):
        """A new process: nothing in memory, only what a tick kept on disk."""
        agents._bg_cache.clear()
        log_places._read.update(sig=None, logs={})
        self.lines_read = 0

    def add(self, *rows, mode="a"):
        with open(self.log, mode) as f:
            f.write("".join(json.dumps(r, ensure_ascii=False, separators=(",", ":")) + "\n" for r in rows))

    def look(self):
        return agents.background_jobs(self.log), agents.open_tool(self.log)

    def tick(self):
        """One tick, a process of its own: what it finds, and how many lines it read for it."""
        self.fresh()
        got = self.look()
        agents.keep_places()
        return got, self.lines_read

    def kept(self):
        with open(self.places) as f:
            return sorted(json.load(f))

    def whole(self):
        """What reading the whole log finds, nothing kept."""
        with mock.patch.object(log_places, "recall", lambda *a: None):
            self.fresh()
            return self.look()

    def test_the_next_tick_reads_only_what_was_added(self):
        self.add(*[r for i in range(50) for r in (call(i), answered(i))], started("b1"))
        (jobs, _), n = self.tick()
        self.assertEqual((list(jobs[0]), n), (["b1"], 101))
        (jobs, _), n = self.tick()
        self.assertEqual((list(jobs[0]), n), (["b1"], 0))
        # the job's end, and another's start, seen by the very next tick
        self.add(ended("b1"), started("b2"), call(99))
        (jobs, tool), n = self.tick()
        self.assertEqual((list(jobs[0]), tool[0], n), (["b2"], "Bash", 3))
        self.assertIsInstance(tool, tuple)

    def test_always_what_the_whole_log_says(self):
        """A log that grows by any bytes between two ticks (half a line, half a letter), Claude Code's and Codex's."""
        for seed in range(12):
            rnd, rows = random.Random(seed), []
            for i in range(60):
                rows += rnd.choice([lambda: [call(i, 600 - i)], lambda: [answered(rnd.randrange(60), 600 - i)],
                                    lambda: [started(f"b{rnd.randrange(9)}", 600 - i)], lambda: [ended(f"b{rnd.randrange(9)}", 600 - i)],
                                    lambda: codex(i, rnd.randrange(5), 600 - i), lambda: codex(i, rnd.randrange(5), 600 - i, done=True)])()
            data, at = "".join(json.dumps(r, ensure_ascii=False, separators=(",", ":")) + "\n" for r in rows).encode(), 0
            open(self.log, "wb").close()
            while at < len(data):
                step = rnd.randrange(1, 2500)
                with open(self.log, "ab") as f:
                    f.write(data[at:at + step])
                at += step
                got, _ = self.tick()
                self.assertEqual(got, self.whole(), f"seed {seed} at {at}")

    def test_another_log_in_its_place_is_read_whole(self):
        self.add(started("b1"), *[call(i) for i in range(5)])
        self.tick()
        self.add(started("b7"), *[answered(i) for i in range(40)], mode="w")  # written over: the same file, longer
        (jobs, _), n = self.tick()
        self.assertEqual((list(jobs[0]), n), (["b7"], 41))
        self.add(started("b8"), mode="w")  # shorter
        self.assertEqual(list(self.tick()[0][0][0]), ["b8"])
        other = self.log + ".new"
        os.replace(self.log, other)
        self.add(started("b9"), started("b8"))  # another file by its name
        self.assertEqual(sorted(self.tick()[0][0][0]), ["b8", "b9"])

    def test_written_over_between_the_reading_and_the_keeping_is_read_whole(self):
        """fork: (Shepherdr fixes, one merge) the same file written over, longer, before the tick left its places."""
        self.add(started("b1"), *[call(i) for i in range(5)])
        self.fresh()
        self.look()
        self.add(started("b7"), *[answered(i) for i in range(40)], mode="w")
        agents.keep_places()
        self.assertEqual(list(self.tick()[0][0][0]), ["b7"])

    def test_kept_by_another_version_or_broken_is_not_used(self):
        self.add(started("b1"))
        self.tick()
        with mock.patch.dict(agents._reader, version="another"):
            self.assertEqual(self.tick()[1], 1)
        self.assertEqual(self.tick()[1], 1)
        for bad in ("", "[]", "{", json.dumps({self.log: 5}), json.dumps({self.log: {"version": agents._reader_version(), "seen": "{}"}})):
            with open(self.places, "w") as f:
                f.write(bad)
            (jobs, _), n = self.tick()
            self.assertEqual((list(jobs[0]), n), (["b1"], 1), bad)

    def test_a_reader_whose_code_cant_be_read_keeps_nothing(self):
        self.add(started("b1"))
        with mock.patch.dict(agents._reader, version=None):
            self.tick()
            self.assertFalse(os.path.exists(self.places))
            self.assertEqual(list(self.tick()[0][0][0]), ["b1"])

    def test_written_only_when_a_log_grew_and_for_its_owner_only(self):
        self.add(started("b1"))
        self.tick()
        self.assertEqual(stat.S_IMODE(os.stat(self.places).st_mode), 0o600)
        was = os.stat(self.places).st_ino, os.stat(self.places).st_mtime_ns
        self.tick()
        self.assertEqual((os.stat(self.places).st_ino, os.stat(self.places).st_mtime_ns), was)

    def test_a_log_not_looked_at_stays_kept_until_its_gone(self):
        self.add(started("b1"))
        self.tick()
        first, self.log = self.log, os.path.join(self.dir, "other.jsonl")
        self.add(started("b2"))
        self.tick()
        self.assertEqual(self.kept(), sorted([first, self.log]))
        os.remove(first)
        self.add(ended("b2"))
        self.tick()
        self.assertEqual(self.kept(), [self.log])


if __name__ == "__main__":
    unittest.main()

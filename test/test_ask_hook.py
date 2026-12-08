"""hooks/ask-hook.sh, the PermissionRequest hook of Claude Code and Codex (SHEP-91): every ask waits for the chat's
card, whether or not a chat shows the agent right now (a person on the web or a phone still gets it), and the terminal
stays a way to answer. Runs the real script on a throwaway app home with a fake hc; never the real data/chat-asks."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HOOK = os.path.join(ROOT, "hooks", "ask-hook.sh")
REQ = {"tool_name": "Bash", "tool_input": {"command": "touch made.txt"}, "cwd": "/tmp/x", "transcript_path": ""}
ALLOW = json.dumps({"hookSpecificOutput": {"hookEventName": "PermissionRequest", "decision": {"behavior": "allow"}}})

# hc get <t> --json: the terminal as the test's state file says (status, argv)
FAKE_HC = """#!/bin/sh
[ "$1" = get ] || exit 1
cat "$FAKE_HC_STATE"
"""


@unittest.skipUnless(shutil.which("jq"), "the hook watches the terminal with jq")
class AskHook(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="ask-hook-")
        self.app = os.path.join(self.tmp, "app")
        self.bin = os.path.join(self.tmp, "bin")
        os.makedirs(self.bin)
        with open(os.path.join(self.bin, "hc"), "w") as f:
            f.write(FAKE_HC)
        os.chmod(os.path.join(self.bin, "hc"), 0o755)
        self.state = os.path.join(self.tmp, "state.json")
        self.term({"state": "live", "status": "working", "argv": ["claude"]})
        self.asks = os.path.join(self.app, "data", "chat-asks")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def term(self, t):
        with open(self.state + ".tmp", "w") as f:
            json.dump(t, f)
        os.replace(self.state + ".tmp", self.state)

    def start(self, req=None, **env):
        e = {"PATH": f"{self.bin}:{os.environ['PATH']}", "HOME": self.tmp, "HERDR_APP_HOME": self.app,
             "HC_TERMINAL_ID": "t9", "FAKE_HC_STATE": self.state, **env}
        p = subprocess.Popen(["sh", HOOK], stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=e)
        p.stdin.write(json.dumps(req or REQ).encode())
        p.stdin.close()
        return p

    @staticmethod
    def out(p, timeout=10):
        p.wait(timeout=timeout)
        with p.stdout:
            return p.stdout.read()

    def waiting(self, timeout=5):
        end = time.time() + timeout
        while time.time() < end:
            d = os.path.join(self.asks, "req")
            got = [n for n in os.listdir(d) if n.endswith(".json")] if os.path.isdir(d) else []
            if got:
                return got[0][:-5]
            time.sleep(0.05)
        return None

    def test_asks_the_chat_with_no_chat_showing_the_agent(self):
        # no data/chat-asks/open/<terminal>: before SHEP-91 it left this to the terminal at once
        p = self.start()
        ask = self.waiting()
        self.assertIsNotNone(ask, "the request waits for a card")
        self.assertTrue(ask.startswith("t9."))
        with open(os.path.join(self.asks, "ans", ask + ".json"), "w") as f:
            f.write(ALLOW)
        out = self.out(p)
        self.assertEqual(json.loads(out), json.loads(ALLOW))
        self.assertFalse(os.path.exists(os.path.join(self.asks, "req", ask + ".json")), "the card closes")

    # fork: (Files answer an open question) the chat box's files answer a question as its Other: the words, then each
    # file's path on a line of its own (service/asks.ts writes the answer); the hook hands Claude Code exactly that
    def test_an_other_answer_with_files_reaches_claude_as_written(self):
        q = "Pay $2,213.64 to Chase?"
        p = self.start({"tool_name": "AskUserQuestion", "tool_input": {"questions": [{"question": q, "header": "Pay", "options": [{"label": "Yes"}, {"label": "No"}]}]}})
        ask = self.waiting()
        other = "Check the due date first\n\n/home/x/.config/herdr-app/data/chat-attach/web-mq1-statement.png\n\n/var/put/p1/web-mq2-statement.pdf"
        ans = {"hookSpecificOutput": {"hookEventName": "PermissionRequest", "decision": {"behavior": "allow", "updatedInput": {
            "questions": [{"question": q, "header": "Pay", "options": [{"label": "Yes"}, {"label": "No"}]}], "answers": {q: other}}}}}
        with open(os.path.join(self.asks, "ans", ask + ".json"), "w") as f:
            json.dump(ans, f)
        got = json.loads(self.out(p))
        self.assertEqual(got["hookSpecificOutput"]["decision"]["updatedInput"]["answers"][q], other)

    def test_answered_in_the_terminal_closes_the_card(self):
        p = self.start()
        ask = self.waiting()
        self.term({"state": "live", "status": "blocked", "argv": ["claude"]})
        time.sleep(0.8)
        self.term({"state": "live", "status": "working", "argv": ["claude"]})
        out = self.out(p)
        self.assertEqual(out, b"", "no decision from the hook: the terminal's answer stands")
        with open(os.path.join(self.asks, "end", ask)) as f:
            self.assertEqual(f.read().strip(), "Answered in the terminal")

    def test_answer_in_terminal_from_the_card(self):
        p = self.start()
        ask = self.waiting()
        open(os.path.join(self.asks, "ans", ask + ".json"), "w").close()
        out = self.out(p)
        self.assertEqual(out, b"")

    def test_a_task_workers_codex_hands_it_over_through_its_own_hook(self):
        # Codex runs ~/.codex/hooks.json's copy beside the worker's `shepherdr-task _allow` and waits for both: this copy
        # steps aside, and the one _allow runs (SHEPHERDR_ASK_CHAINED) asks the card
        # its real argv (#866: the hook is inside a -c value, never a word of its own, and both put up a card)
        sys_path = os.path.join(ROOT, "mods", "tasks", "bin")
        code = f"import sys; sys.path.insert(0, {sys_path!r}); from shepherdr_task.launch import own_argv; import json; print(json.dumps(own_argv(['codex', 'go'])))"
        argv = json.loads(subprocess.run(["python3", "-c", code], capture_output=True, text=True, check=True).stdout)
        self.assertNotIn("_allow", argv)
        self.term({"state": "live", "status": "working", "argv": ["sh", "-c", "x", *argv]})
        out = self.out(self.start())
        self.assertEqual(out, b"")
        self.assertIsNone(self.waiting(0.2))
        p = self.start(SHEPHERDR_ASK_CHAINED="1")
        self.assertIsNotNone(self.waiting())
        p.kill()
        p.wait()
        p.stdout.close()

    def test_a_task_workers_claude_hands_it_over_through_its_own_hook(self):
        # SHEP-139: a Claude worker gets `shepherdr-task _allow` in its --settings (own_argv), so a machine without this hook in
        # ~/.claude/settings.json still asks on the card; where both run, this copy steps aside for the chained one
        sys_path = os.path.join(ROOT, "mods", "tasks", "bin")
        code = f"import sys; sys.path.insert(0, {sys_path!r}); from shepherdr_task.launch import own_argv; import json; print(json.dumps(own_argv(['claude', 'go'])))"
        argv = json.loads(subprocess.run(["python3", "-c", code], capture_output=True, text=True, check=True).stdout)
        self.term({"state": "live", "status": "working", "argv": ["sh", "-c", "x", *argv]})
        self.assertEqual(self.out(self.start()), b"")
        self.assertIsNone(self.waiting(0.2))
        p = self.start(SHEPHERDR_ASK_CHAINED="1")
        self.assertIsNotNone(self.waiting())
        p.kill()
        p.wait()
        p.stdout.close()

    def test_a_labelled_worker_hands_it_over_whatever_its_argv(self):
        # SHEP-40: shepherdr-task labels a worker with its own hook shepherdr.asks=chained; the label alone is enough
        self.term({"state": "live", "status": "working", "argv": ["sh", "-c", "anything"], "labels": {"shepherdr.asks": "chained"}})
        self.assertEqual(self.out(self.start()), b"")
        self.assertIsNone(self.waiting(0.2))

    def test_a_fish_workers_one_string_command_is_its_own_hook(self):
        # SHEP-40 (INF-23): a worker started from fish under the low-priority wrapper, before the label: Claude's
        # --settings is inside fish's one -ic string, and both copies put a card up for the one question
        sys_path = os.path.join(ROOT, "mods", "tasks", "bin")
        for agent in ("claude", "codex"):
            code = (f"import sys, os, json; sys.path.insert(0, {sys_path!r}); os.environ['SHELL'] = '/usr/bin/fish'; "
                    f"from shepherdr_task.launch import own_argv, in_shell, low_priority, clean_env; "
                    f"print(json.dumps(['systemd-run', '--user', '--scope', '--', *low_priority(clean_env(in_shell(own_argv([{agent!r}, 'go']))), 'x')]))")
            argv = json.loads(subprocess.run(["python3", "-c", code], capture_output=True, text=True, check=True).stdout)
            self.assertNotIn("--settings", argv)
            self.term({"state": "live", "status": "working", "argv": argv})
            self.assertEqual(self.out(self.start()), b"", agent)
            self.assertIsNone(self.waiting(0.2), agent)

    def test_a_card_waits_past_the_old_30_minutes(self):
        # SHEP-40: the wait is a deadline (a week by default, the hook's timeout), not 6000 rounds; here two seconds
        p = self.start(SHEPHERDR_ASK_WAIT="2")
        ask = self.waiting()
        self.assertIsNotNone(ask)
        self.assertEqual(self.out(p), b"")
        with open(os.path.join(self.asks, "end", ask)) as f:
            self.assertEqual(f.read().strip(), "No answer here in a week; it waits in the terminal")
        hook = open(HOOK).read()
        self.assertIn("${SHEPHERDR_ASK_WAIT:-604740}", hook)
        sys.path.insert(0, os.path.join(ROOT, "mods", "tasks", "bin"))
        from shepherdr_task import launch
        self.assertEqual(launch.ASK_TIMEOUT - 60, 604740, "it ends itself a minute before the agent's timeout")

    def test_a_stopped_worker_hook_takes_its_card_down(self):
        # SHEP-40: Claude stops the worker's own hook (shepherdr-task _allow) when its timeout runs out; the card's hook it
        # runs (ask_card) stops too and says why, never a card left up with nobody waiting on its answer
        import signal
        sys_path = os.path.join(ROOT, "mods", "tasks", "bin")
        code = (f"import sys; sys.path.insert(0, {sys_path!r}); from shepherdr_task import launch; "
                f"launch.ask_hook = lambda: {HOOK!r}; print(repr(launch.ask_card(sys.stdin.buffer.read())))")
        e = {"PATH": f"{self.bin}:{os.environ['PATH']}", "HOME": self.tmp, "HERDR_APP_HOME": self.app,
             "HC_TERMINAL_ID": "t9", "FAKE_HC_STATE": self.state}
        p = subprocess.Popen(["python3", "-c", code], stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=e)
        p.stdin.write(json.dumps(REQ).encode())
        p.stdin.close()
        ask = self.waiting()
        self.assertIsNotNone(ask, "the chained hook put the card up")
        p.send_signal(signal.SIGTERM)
        self.out(p)
        end = time.time() + 5
        while os.path.exists(os.path.join(self.asks, "req", ask + ".json")) and time.time() < end:
            time.sleep(0.05)
        self.assertFalse(os.path.exists(os.path.join(self.asks, "req", ask + ".json")), "the card goes")
        self.assertTrue(os.path.exists(os.path.join(self.asks, "end", ask)), "with why")

    def test_codex_on_approve_for_me_gets_no_card(self):
        # #1464: an Assistant on Codex's Approve for me: Codex runs this before its own review, which answers, so no
        # card waits on the person; the same Codex on Auto still asks on it
        self.term({"state": "live", "status": "working", "argv": ["codex", "--no-daemon", "--approve-for-me"]})
        self.assertEqual(self.out(self.start()), b"")
        self.assertIsNone(self.waiting(0.2))
        self.term({"state": "live", "status": "working", "argv": ["codex", "--no-daemon", "-s", "workspace-write", "-a", "on-request"]})
        p = self.start()
        self.assertIsNotNone(self.waiting())
        p.kill()
        p.wait()
        p.stdout.close()

    def test_a_brief_that_names_the_hook_is_no_worker_hook(self):
        # only the --settings that follows the flag counts, not any argument that mentions it
        self.term({"state": "live", "status": "working", "argv": ["claude", "fix ` _allow --command ` in launch.py"]})
        p = self.start()
        self.assertIsNotNone(self.waiting())
        p.kill()
        p.wait()
        p.stdout.close()
        # nor a fish line whose brief names it: only right after `claude --settings '`
        shutil.rmtree(os.path.join(self.asks, "req"))
        self.term({"state": "live", "status": "working", "argv": ["fish", "-ic", "claude 'fix ` _allow --command ` in launch.py'"]})
        p = self.start()
        self.assertIsNotNone(self.waiting())
        p.kill()
        p.wait()
        p.stdout.close()

    def test_without_hc_only_while_a_chat_shows_it(self):
        # no hc or jq: it can't tell the terminal answered, so only a fresh flag brings the card
        env = {"PATH": "/usr/bin:/bin" if not os.path.exists("/usr/bin/hc") else "/bin"}
        shutil.rmtree(self.bin)
        out = self.out(self.start(**env))
        self.assertEqual(out, b"")
        self.assertIsNone(self.waiting(0.2))

    # #1078 #1137 #1141 #1145 #1146: Codex shows nothing while its hook waits (only "Running hook", the task Working),
    # so a card no window or web page picked up (seen/<id>) goes back to Codex's own prompt in seconds, not 30 minutes.
    CODEX_REQ = {**REQ, "turn_id": "turn-1", "session_id": "s-1"}

    def test_codex_ask_nobody_shows_goes_back_to_its_terminal_fast(self):
        t0 = time.time()
        p = self.start(req=self.CODEX_REQ, SHEPHERDR_ASK_SEEN_WAIT="1")
        ask = self.waiting()
        self.assertIsNotNone(ask, "it still asks the chat first")
        self.assertEqual(self.out(p, timeout=10), b"", "no decision: Codex asks in its terminal")
        self.assertLess(time.time() - t0, 8)
        with open(os.path.join(self.asks, "end", ask)) as f:
            self.assertIn("Codex asks in its terminal", f.read())
        self.assertFalse(os.path.exists(os.path.join(self.asks, "req", ask + ".json")), "its card closes")

    def test_codex_ask_a_card_shows_waits_for_its_answer(self):
        p = self.start(req=self.CODEX_REQ, SHEPHERDR_ASK_SEEN_WAIT="1")
        ask = self.waiting()
        os.makedirs(os.path.join(self.asks, "seen"), exist_ok=True)
        open(os.path.join(self.asks, "seen", ask), "w").close()
        time.sleep(2)
        self.assertIsNone(p.poll(), "a card shows it: still waiting for the person")
        with open(os.path.join(self.asks, "ans", ask + ".json"), "w") as f:
            f.write(ALLOW)
        self.assertEqual(json.loads(self.out(p)), json.loads(ALLOW))
        self.assertFalse(os.path.exists(os.path.join(self.asks, "seen", ask)), "its mark goes with it")

    def test_claude_ask_nobody_shows_keeps_waiting(self):
        # Claude shows its own prompt meanwhile: its card stays for a person who opens the chat later
        p = self.start(SHEPHERDR_ASK_SEEN_WAIT="1")
        self.assertIsNotNone(self.waiting())
        time.sleep(2)
        self.assertIsNone(p.poll())
        p.kill()
        p.wait()
        p.stdout.close()


if __name__ == "__main__":
    unittest.main()

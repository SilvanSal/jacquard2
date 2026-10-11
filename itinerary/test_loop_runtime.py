"""End-to-end measured changes using real Git/commands in disposable projects."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

import changes
import loop_checks as checks
import loop_runner as runner


class MeasuredLoop(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / "project"
        self.root.mkdir()
        checks.git(self.root, ["init"])
        checks.git(self.root, ["config", "user.name", "Test"])
        checks.git(self.root, ["config", "user.email", "test@localhost"])
        (self.root / "core.py").write_text("VALUE = 1\n")
        (self.root / "verify.py").write_text("from core import VALUE\nassert VALUE == 2, 'expected 2'\n")
        checks.git(self.root, ["add", "."])
        checks.git(self.root, ["commit", "-m", "baseline"])
        self.change = changes.create_change(self.root, intent="Return 2", done_when=[{"kind": "command", "value": "repro"}])
        self.cid = self.change["id"]
        (self.root / ".grex").mkdir()
        self.recipe = {"version": 1, "commands": {"repro": {"command": [sys.executable, "-B", "verify.py"],
                                                                     "paths": ["verify.py"]}},
                       "fast": ["repro"], "full": ["repro"]}
        self.save_recipe()

    def tearDown(self):
        runner.shutdown()
        self.temp.cleanup()

    def save_recipe(self):
        (self.root / checks.RECIPE).write_text(json.dumps(self.recipe))
        item = changes.read_change(self.root, self.cid)
        checks.approve_recipe(self.root, self.cid, item["revision"])

    def approve(self):
        scope = {"touch": [{"path": "core.py", "why": "value", "evidence": "core.py:1"}],
                 "verify": [], "frozen": [], "estimate": {"lines": 2, "files": 1}, "untested": [],
                 "plan": [{"step": 1, "kind": "change", "title": "correct value",
                           "check": {"kind": "command", "value": "repro"}, "targets": ["file:core.py"]}], "notes": ""}
        (changes.change_dir(self.root, self.cid) / "scope.json").write_text(json.dumps(scope))
        changes.set_status(self.root, self.cid, "proposed", None, via="cli")
        c = changes.read_change(self.root, self.cid)
        changes.review_change(self.root, self.cid, c["revision"])

    def progress(self, receipt, turn=1):
        return changes.record_progress(self.root, self.cid, step=1, turn=turn, checks=[],
                                       diff_lines=0, diff_files=0, touched=[], receipts=[receipt["id"]])

    def test_dirty_snapshot_includes_untracked_and_preserves_index_head_and_stash(self):
        (self.root / "core.py").write_text("VALUE = 7\n")
        checks.git(self.root, ["add", "core.py"])
        (self.root / "core.py").write_text("VALUE = 8\n")
        (self.root / "untracked.txt").write_text("keep me")
        before_index = (self.root / ".git/index").read_bytes()
        head = checks.git(self.root, ["rev-parse", "HEAD"])
        snap = checks.snapshot(self.root, self.cid)
        self.assertEqual(checks.git(self.root, ["show", snap["commit"] + ":core.py"]), b"VALUE = 8\n")
        self.assertEqual(checks.git(self.root, ["show", snap["commit"] + ":untracked.txt"]), b"keep me")
        self.assertEqual((self.root / ".git/index").read_bytes(), before_index)
        self.assertEqual(checks.git(self.root, ["rev-parse", "HEAD"]), head)
        self.assertEqual(checks.cleanup(self.root, self.cid), 1)
        self.assertEqual((self.root / "untracked.txt").read_text(), "keep me")
        self.assertEqual((self.root / ".git/index").read_bytes(), before_index)

    def test_receipt_is_measured_and_cannot_colour_later_candidate(self):
        self.approve()
        (self.root / "core.py").write_text("VALUE = 2\n")
        receipt = checks.run_check(self.root, self.cid, "repro", "final")
        self.assertEqual(receipt["exit"], 0)
        entry, _ = self.progress(receipt)
        self.assertEqual(entry["source"], "measured")
        self.assertEqual(changes.change_state(self.root, changes.read_change(self.root, self.cid), {}, None)["node_status"]["file:core.py"], "green")
        (self.root / "core.py").write_text("VALUE = 3\n")
        projected = changes.change_state(self.root, changes.read_change(self.root, self.cid), {}, None)
        self.assertEqual(projected["node_status"]["file:core.py"], "unknown")
        self.assertEqual(projected["progress"]["last"]["source"], "earlier measurement")
        self.assertEqual(projected["progress"]["last"]["checks"]["pass"], 0)
        with self.assertRaisesRegex(changes.ChangeError, "not verified"):
            changes.set_status(self.root, self.cid, "done", None, via="cli")
        with self.assertRaisesRegex(changes.ChangeError, "older code"):
            self.progress(receipt, 2)

    def test_legitimate_preparation_then_frozen_evaluator_and_new_epoch(self):
        self.approve()
        changes.activate(self.root, self.cid)
        receipt = checks.run_check(self.root, self.cid, "repro", "baseline")
        active = changes.read_active(self.root)
        self.assertIn("verify.py", active["checks"])
        self.assertIn(checks.RECIPE, active["checks"])
        changes.deactivate(self.root, self.cid, "stopped by person")
        (self.root / "verify.py").write_text("from core import VALUE\nassert VALUE in (1, 2)\n")
        new = checks.run_check(self.root, self.cid, "repro", "final")
        self.assertNotEqual(receipt["evaluator_version"], new["evaluator_version"])
        with self.assertRaises(changes.ChangeError):
            checks.measured_checks(self.root, self.cid, [receipt["id"]])

    def test_new_directory_check_is_frozen_after_preparation_and_versioned(self):
        (self.root / "evals").mkdir()
        self.recipe["commands"]["repro"]["paths"] = ["evals"]
        self.save_recipe(); self.approve(); changes.activate(self.root, self.cid)
        (self.root / "evals/new_check.py").write_text("assert True\n")
        receipt = checks.run_check(self.root, self.cid, "repro", "baseline")
        self.assertIn("evals/new_check.py", changes.read_active(self.root)["checks"])
        (self.root / "evals/new_check.py").write_text("assert False\n")
        with self.assertRaisesRegex(changes.ChangeError, "frozen"):
            checks.run_check(self.root, self.cid, "repro")
        changes.deactivate(self.root, self.cid)
        new = checks.run_check(self.root, self.cid, "repro", "final")
        self.assertNotEqual(receipt["evaluator_version"], new["evaluator_version"])

    def test_repeated_failures_pause_and_continue_keeps_budget(self):
        self.approve()
        for _ in range(3):
            checks.run_check(self.root, self.cid, "repro")
        packet = checks.read_resume(self.root, self.cid)
        self.assertEqual(packet["stop_reason"], "no progress")
        self.assertIn("Reconsider", packet["pivot"])
        packet = checks.write_resume(self.root, self.cid, restart=True)
        self.assertIsNone(packet["stop_reason"])
        self.assertEqual(packet["failure_ack_count"], 3)

    def test_environment_failure_retries_are_bounded_and_preserve_next_action(self):
        self.recipe["commands"]["broken-start"] = {"command": ["grex-command-that-does-not-exist"],
                                                     "category": "environment", "transient": True}
        self.save_recipe()
        receipt = checks.run_check(self.root, self.cid, "broken-start")
        self.assertEqual(receipt["category"], "environment")
        self.assertEqual(receipt["attempts"], 2)
        self.assertEqual(checks.read_resume(self.root, self.cid)["stop_reason"], "environment trouble")

    def test_command_that_changes_candidate_cannot_claim_success(self):
        self.recipe["commands"]["bad-eval"] = {"command": [sys.executable, "-c", "from pathlib import Path; Path('core.py').write_text('VALUE=2')"]}
        self.save_recipe()
        receipt = checks.run_check(self.root, self.cid, "bad-eval")
        self.assertFalse(receipt["valid"])
        self.assertEqual(receipt["category"], "evaluator")

    def test_resume_budget_never_goes_backwards_and_verified_work_survives_stop(self):
        self.approve()
        (self.root / "core.py").write_text("VALUE = 2\n")
        r = checks.run_check(self.root, self.cid, "repro", "final")
        self.progress(r, 7)
        changes.activate(self.root, self.cid)
        changes.deactivate(self.root, self.cid, "provider limit")
        packet = checks.read_resume(self.root, self.cid)
        self.assertEqual(packet["consumed"]["turns"], 7)
        self.assertEqual(packet["remaining"]["turns"], 13)
        self.assertEqual(packet["stop_reason"], "provider limit")
        self.assertEqual(packet["last_verified_candidate"], r["candidate"])
        with self.assertRaisesRegex(changes.ChangeError, "backwards"):
            self.progress(r, 1)

    def test_api_credential_refuses_launch_before_any_cli_call(self):
        with patch.dict(os.environ, {"ANTHROPIC_API_KEY": "test-only-not-real"}), patch.object(subprocess, "run") as run:
            with self.assertRaisesRegex(changes.ChangeError, "API/provider"):
                runner.start(self.root, self.cid, Path(__file__).parent.parent)
            run.assert_not_called()
        safe = runner.subscription_env(self.root, True, {"ANTHROPIC_API_KEY": "test-only", "PATH": os.environ.get("PATH", "")})
        self.assertNotIn("ANTHROPIC_API_KEY", safe)

    def test_queued_bridge_stop_never_claims_cancelled_process(self):
        changes.mark_queued(self.root, self.cid, "scout", "act-queued")
        result = runner.stop(self.root, self.cid)
        self.assertFalse(result["cancelled"])
        self.assertIn("queued", result["message"])

    def test_real_grex_budget_warning_from_saved_feedback_to_regression_fix(self):
        """The real UI had > instead of >= for the reached turn limit; use its actual source."""
        (self.root / "change-logic.js").write_bytes((Path(__file__).parent / "change-logic.js").read_bytes())
        node = shutil.which("node")
        if not node:
            self.skipTest("Node required")
        (self.root / "verify-budget.cjs").write_text("const L=require('./change-logic.js'); const assert=require('node:assert/strict'); assert.equal(L.summarize({budget:{lines:100,turns:20}, progress:[{turn:20,step:1,checks:[],diff:{lines:1,files:1}}]}).overTurns,true);\n")
        original = (self.root / "change-logic.js").read_text()
        # Replay the actual previously broken source before recording the tester's observation.
        bad = original.replace("turn >= num(budget.turns)", "turn > num(budget.turns)")
        (self.root / "change-logic.js").write_text(bad)
        fid = "00000000-0000-0000-0000-000000000001"
        folder = self.root / "feedback" / fid
        folder.mkdir(parents=True)
        (folder / "feedback.json").write_text(json.dumps({"id": fid, "text": "The UI does not warn when the turn budget is reached", "state_file": "itinerary/state.json"}))
        self.change = checks.from_feedback(self.root, self.root / "feedback", fid, "itinerary/state.json")
        self.cid = self.change["id"]
        self.recipe = {"version": 1, "commands": {"repro": {"command": [node, "verify-budget.cjs"], "paths": ["verify-budget.cjs"]}}, "fast": ["repro"], "full": ["repro"]}
        self.save_recipe()
        checks.set_reproduction(self.root, self.cid, "repro")
        baseline = checks.run_check(self.root, self.cid, "repro", "baseline", "fail")
        self.assertNotEqual(baseline["exit"], 0)
        fixed = bad.replace("turn > num(budget.turns)", "turn >= num(budget.turns)")
        (self.root / "change-logic.js").write_text(fixed)
        final = checks.run_check(self.root, self.cid, "repro", "final")
        self.assertEqual(final["exit"], 0)
        self.assertEqual(baseline["evaluator_version"], final["evaluator_version"])
        self.assertFalse(checks.review_summary(self.root, self.cid)["open"])
        checks.git(self.root, ["add", "change-logic.js", "verify-budget.cjs"])
        checks.git(self.root, ["commit", "-m", "Fix reached budget warning; retain regression check"])
        integrated = checks.run_check(self.root, self.cid, "repro", "final")
        self.assertEqual(integrated["exit"], 0)

    def launch_worker(self, events, *, linger=False):
        """Actual child process and supervisor protocol; only subscription auth is substituted."""
        runtime = self.root / ".grex/runtime"
        runtime.mkdir(exist_ok=True)
        worker = runtime / "worker.py"
        worker.write_text("import json,sys,time\nsys.stdin.read()\n" +
                          "\n".join("print(" + repr(json.dumps(e)) + ",flush=True)" for e in events) +
                          ("\ntime.sleep(60)\n" if linger else "\n"))
        native_spawn = checks.spawn
        captured = []
        def spawn(command, **kwargs):
            if command[0] == "test-claude":
                captured.append(command)
                command = [sys.executable, "-B", str(worker)]
            return native_spawn(command, **kwargs)
        with patch.object(runner, "auth", return_value=("test-claude", dict(os.environ))), \
                patch.object(changes, "guard_installed", return_value=True), patch.object(checks, "spawn", side_effect=spawn):
            runner.start(self.root, self.cid, Path(__file__).parent.parent, prompt="test task")
            owned = runner._owned[str(self.root.resolve())]
            if not linger:
                self.assertTrue(owned["finished"].wait(15), "supervisor did not finish")
            return owned, captured

    def test_owned_process_limit_resume_and_cumulative_budget(self):
        self.approve()
        (self.root / "core.py").write_text("VALUE = 2\n")
        r = checks.run_check(self.root, self.cid, "repro", "final")
        self.progress(r, 3)
        events = [{"type": "system", "subtype": "init", "session_id": "session-test"},
                  {"type": "assistant", "message": {"id": "message-1"}},
                  {"type": "rate_limit_event", "rate_limit_info": {"status": "rejected", "resetsAt": 1900000000}},
                  {"type": "result", "subtype": "error", "result": "usage limit", "num_turns": 2}]
        owned, _ = self.launch_worker(events)
        self.assertEqual(owned["record"]["reason"], "provider limit")
        self.assertEqual(owned["record"]["reset_at"], 1900000000)
        self.assertEqual(checks.read_resume(self.root, self.cid)["last_verified_candidate"], r["candidate"])
        owned, args = self.launch_worker([{"type": "result", "subtype": "success", "num_turns": 2}])
        self.assertIn("--resume", args[0])
        self.assertIn("session-test", args[0])
        self.assertNotIn("--bare", args[0])
        packet = checks.read_resume(self.root, self.cid)
        self.assertEqual(packet["provider_turns"], 4)
        self.assertEqual(packet["consumed"]["turns"], 4)
        self.assertEqual(packet["remaining"]["turns"], 16)

    def test_stop_really_terminates_own_process_and_preserves_midstep_turn(self):
        self.approve()
        owned, _ = self.launch_worker([{"type": "system", "subtype": "init", "session_id": "interrupted"},
                                      {"type": "assistant", "message": {"id": "started-step"}}], linger=True)
        deadline = time.monotonic() + 8
        while not owned["record"].get("observed_turns") and time.monotonic() < deadline:
            time.sleep(0.05)
        with self.assertRaisesRegex(changes.ChangeError, "already running"):
            runner.start(self.root, self.cid, Path(__file__).parent.parent)
        self.assertTrue(runner.stop(self.root, self.cid)["cancelled"])
        self.assertTrue(owned["finished"].wait(10))
        self.assertIsNotNone(owned["process"].poll())
        self.assertEqual(owned["record"]["reason"], "stopped by person")
        self.assertEqual(checks.read_resume(self.root, self.cid)["consumed"]["turns"], 1)
        self.assertEqual(changes.read_change(self.root, self.cid)["run"]["session_id"], "interrupted")

    def test_bad_readiness_stops_as_environment_and_cleans_owned_service(self):
        self.approve()
        self.recipe["commands"].update({"server": {"command": [sys.executable, "-c", "import time; time.sleep(60)"]},
                                        "ready": {"command": [sys.executable, "-c", "raise SystemExit(1)"]}})
        self.recipe.update(start="server", readiness="ready")
        self.save_recipe()
        owned, _ = self.launch_worker([])
        self.assertEqual(owned["record"]["reason"], "environment trouble")
        self.assertTrue(all(p.poll() is not None for p, _ in owned["services"]))
        self.assertEqual(checks.read_receipts(self.root, self.cid)[-1]["category"], "environment")
        self.assertEqual((self.root / "core.py").read_text(), "VALUE = 1\n")

    def test_malformed_receipts_do_not_break_review(self):
        (changes.change_dir(self.root, self.cid) / "receipts.jsonl").write_text('{"id":"r-1","candidate":42}\nnot json\n')
        self.assertEqual(checks.read_receipts(self.root, self.cid), [])
        self.assertTrue(checks.review_summary(self.root, self.cid)["open"])


class RunnerEvents(unittest.TestCase):
    def test_limit_permission_and_turn_errors_have_distinct_reasons(self):
        self.assertEqual(runner.result_reason({}, "You've hit your usage limit"), "provider limit")
        self.assertEqual(runner.result_reason({}, "permission denied"), "permission needed")
        self.assertEqual(runner.result_reason({"subtype": "error_max_turns"}, ""), "turns")


if __name__ == "__main__":
    unittest.main()

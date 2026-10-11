"""Change loop (CHANGE-LOOP.md): records, scope validation, review, guard paths, progress CLI, per-node status,
the scout / loop requests through the reviewed bridge, the state section and the guard's decision helper."""
from __future__ import annotations

import contextlib
import functools
import importlib.util
import io
import json
import shutil
import tempfile
import threading
import time
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import changes
import serve

HERE = Path(__file__).resolve().parent
KNOWN = {"file:src/core.py": "src/core.py", "file:src/api.py": "src/api.py", "region:src": "src",
         "file:tests/test_core.py": "tests/test_core.py", "decision:D-01": "specs/decision.md"}


def load_module(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def make_project(base: Path) -> Path:
    root = base / "project"
    (root / "src").mkdir(parents=True)
    (root / "tests").mkdir()
    (root / "specs").mkdir()
    (root / "src" / "core.py").write_text("def total(items):\n    return sum(items)\n\n\ndef unused():\n    pass\n",
                                          encoding="utf-8")
    (root / "src" / "api.py").write_text("from core import total\n\n\ndef handler(req):\n    return total(req)\n",
                                         encoding="utf-8")
    (root / "tests" / "test_core.py").write_text("from core import total\n\n\ndef test_total():\n    assert total([1]) == 1\n",
                                                 encoding="utf-8")
    (root / "specs" / "decision.md").write_text("# Decision\nD-01 keep the API\n", encoding="utf-8")
    # the built model beside the project, where the CLI looks its ids up (problems._find_state)
    (root / "state.json").write_text(json.dumps({"model": {"elements": [{"id": k, "path": v} for k, v in KNOWN.items()]}}),
                                     encoding="utf-8")
    return root


def good_scope() -> dict:
    return {
        "touch": [{"id": "file:src/core.py", "why": "total lives here",
                   "evidence": [{"path": "src/core.py", "line": 1, "snippet": "def total(items):"}]},
                  {"path": "tests/test_rounding.py", "new": True, "why": "characterisation test",
                   "evidence": "src/core.py:2"}],
        "verify": [{"id": "file:src/api.py", "why": "calls total", "evidence": [{"path": "src/api.py", "line": 5}]}],
        "frozen": [{"id": "decision:D-01", "why": "the API must stay", "evidence": [{"path": "specs/decision.md", "line": 2}]}],
        "estimate": {"lines": 30, "files": 2},
        "untested": ["file:src/core.py"],
        "plan": [
            {"step": 1, "kind": "cover", "title": "Pin today's totals", "check": {"kind": "test", "value": "tests/test_rounding.py"},
             "targets": ["file:src/core.py"]},
            {"step": 2, "kind": "change", "title": "Round totals", "check": {"kind": "command", "value": "pytest tests/test_core.py"},
             "targets": ["file:src/core.py"]},
        ],
        "notes": "searched tests/ for total(",
    }


def write_scope(root: Path, cid: str, scope: dict) -> None:
    (changes.change_dir(root, cid) / "scope.json").write_text(json.dumps(scope), encoding="utf-8")


def cli(*args) -> tuple[int, str, str]:
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        rc = changes.main([str(a) for a in args])
    return rc, out.getvalue(), err.getvalue()


class Base(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = make_project(Path(self.temp.name))

    def tearDown(self):
        self.temp.cleanup()

    def new(self, **kw):
        args = dict(intent="Totals are rounded to cents", done_when=[{"kind": "test", "value": "tests/test_core.py"}],
                    frozen=["src/api.py"], pointers=["file:src/core.py"], known=KNOWN)
        args.update(kw)
        return changes.create_change(self.root, **args)

    def approved(self, scope=None):
        item = self.new()
        write_scope(self.root, item["id"], scope or good_scope())
        self.assertEqual(cli("validate-scope", item["id"], "--root", self.root)[0], 0)
        item = changes.read_change(self.root, item["id"])
        item, _ = changes.review_change(self.root, item["id"], item["revision"], known=KNOWN)
        return item


class ChangeRecordTests(Base):
    def test_create_defaults_and_revision(self):
        item = changes.create_change(self.root, intent="  Make   totals exact ", known=KNOWN)
        self.assertRegex(item["id"], r"^make-totals-exact-[0-9a-f]{6}$")
        self.assertEqual(item["title"], "Make totals exact")
        self.assertEqual(item["status"], "draft")
        self.assertEqual(item["budget"], {"lines": 100, "turns": 20})
        self.assertEqual(item["done_when"], [{"kind": "proposed", "value": ""}])
        self.assertTrue(item["tests_read_only"])
        saved = json.loads((changes.change_dir(self.root, item["id"]) / "change.json").read_text(encoding="utf-8"))
        self.assertNotIn("revision", saved, "the revision is derived, not stored")
        self.assertEqual(changes.read_change(self.root, item["id"])["revision"], item["revision"])

    def test_paths_become_nodes_and_frozen_folders_keep_a_slash(self):
        item = self.new(pointers=["src/core.py", "file:src/core.py"], frozen=["src", "decision:D-01"])
        self.assertEqual(item["pointers"], ["file:src/core.py"])
        self.assertEqual(item["frozen"], ["src/", "decision:D-01"])

    def test_invalid_input_is_rejected(self):
        bad = [dict(intent=""), dict(intent="x" * (changes.MAX_INTENT + 1)), dict(budget={"lines": 0}),
               dict(budget={"lines": True}), dict(budget={"minutes": 3}), dict(pointers=["file:nope.py"]),
               dict(pointers=["decision:D-99"]), dict(frozen=["../outside"]), dict(done_when=[{"kind": "test", "value": "tests/missing.py"}]),
               dict(done_when=[{"kind": "vibes", "value": "x"}]), dict(done_when=[{"kind": "command", "value": ""}]),
               dict(tests_read_only="yes")]
        for kw in bad:
            with self.subTest(kw=kw), self.assertRaises(changes.ChangeError):
                self.new(**kw)
        for cid in ("../x", "A", "", None, "x" * 70):
            with self.assertRaises(changes.ChangeError):
                changes.read_change(self.root, cid)

    def test_update_checks_revision_and_status(self):
        item = self.new()
        updated = changes.update_change(self.root, item["id"], item["revision"], intent="Round half up", budget={"turns": 5},
                                        known=KNOWN)
        self.assertEqual((updated["intent"], updated["budget"]), ("Round half up", {"lines": 100, "turns": 5}))
        with self.assertRaises(changes.ChangeConflict):
            changes.update_change(self.root, item["id"], item["revision"], intent="stale", known=KNOWN)
        with self.assertRaises(changes.ChangeError):
            changes.update_change(self.root, item["id"], updated["revision"], status="done", known=KNOWN)
        with self.assertRaises(changes.ChangeError):
            changes.update_change(self.root, item["id"], None, intent="no revision", known=KNOWN)
        approved = self.approved()
        with self.assertRaisesRegex(changes.ChangeError, "cannot be edited"):
            changes.update_change(self.root, approved["id"], approved["revision"], intent="late", known=KNOWN)

    def test_status_transitions(self):
        item = self.new()
        with self.assertRaises(changes.ChangeError):
            changes.set_status(self.root, item["id"], "approved", item["revision"])
        with self.assertRaises(changes.ChangeError):
            changes.set_status(self.root, item["id"], "running", item["revision"])
        with self.assertRaises(changes.ChangeError):
            changes.set_status(self.root, item["id"], "done", item["revision"])
        gone = changes.abandon_change(self.root, item["id"], item["revision"])
        self.assertEqual(gone["status"], "abandoned")
        with self.assertRaises(changes.ChangeError):
            changes.set_status(self.root, item["id"], "draft", gone["revision"])

    def test_list_reports_broken_records(self):
        item = self.new()
        broken = changes.changes_root(self.root) / "broken-1"
        broken.mkdir()
        (broken / "change.json").write_text("{", encoding="utf-8")
        listed = {c["id"]: c for c in changes.list_changes(self.root)}
        self.assertIn("error", listed["broken-1"])
        self.assertEqual(listed[item["id"]]["status"], "draft")


class ScopeValidationTests(Base):
    def setUp(self):
        super().setUp()
        self.item = self.new()

    def check(self, scope):
        write_scope(self.root, self.item["id"], scope)
        return changes.validate_scope(self.root, self.item["id"], KNOWN)

    def test_valid_scope_and_cli_marks_proposed(self):
        result = self.check(good_scope())
        self.assertTrue(result["valid"], result["errors"])
        self.assertEqual(result["scope"]["plan"][0]["kind"], "cover")
        rc, out, _ = cli("validate-scope", self.item["id"], "--root", self.root)
        self.assertEqual(rc, 0)
        self.assertIn(": valid", out)
        self.assertEqual(changes.read_change(self.root, self.item["id"])["status"], "proposed")

    def test_missing_and_bad_evidence(self):
        cases = {
            "required": None,
            "line": [{"path": "src/core.py", "line": 99}],
            "not a readable file": [{"path": "src/nope.py", "line": 1}],
            "line number": [{"path": "src/core.py", "line": 0}],
            "project-relative": [{"path": "../x.py", "line": 1}],
            "path:line": "src/core.py",
        }
        for needle, evidence in cases.items():
            scope = good_scope()
            scope["verify"][0]["evidence"] = evidence
            result = self.check(scope)
            with self.subTest(needle=needle):
                self.assertFalse(result["valid"])
                self.assertTrue(any(needle in e for e in result["errors"]), result["errors"])

    def test_unknown_ids_and_paths(self):
        scope = good_scope()
        scope["verify"].append({"id": "file:src/ghost.py", "why": "x", "evidence": [{"path": "src/core.py", "line": 1}]})
        scope["frozen"].append({"id": "decision:D-99", "why": "x", "evidence": [{"path": "src/core.py", "line": 1}]})
        scope["plan"][1]["targets"].append("component:nowhere")
        scope["untested"].append("file:src/none.py")
        errors = self.check(scope)["errors"]
        for needle in ("verify[1]", "frozen[1]", "plan[1].targets[1]", "untested[1]"):
            self.assertTrue(any(e.startswith(needle) for e in errors), (needle, errors))

    def test_plan_rules(self):
        scope = good_scope()
        scope["plan"][0]["step"] = 2
        scope["plan"][1]["kind"] = "refactor"
        scope["plan"][1]["check"] = {"kind": "test", "value": "tests/missing.py"}
        errors = self.check(scope)["errors"]
        self.assertTrue(any("plan[0].step" in e for e in errors), errors)
        self.assertTrue(any("plan[1].kind" in e for e in errors), errors)
        self.assertTrue(any("plan[1].check" in e for e in errors), errors)
        scope = good_scope()
        scope["plan"] = []
        self.assertIn("plan: needs at least one step", self.check(scope)["errors"])

    def test_brief_frozen_cannot_be_touched_and_warnings(self):
        scope = good_scope()
        scope["touch"].append({"path": "src/api.py", "why": "x", "evidence": [{"path": "src/api.py", "line": 1}]})
        scope["verify"] = []
        result = self.check(scope)
        self.assertTrue(any("frozen by the brief" in e for e in result["errors"]), result["errors"])
        scope = good_scope()
        scope["plan"] = [scope["plan"][1], dict(scope["plan"][0], step=2)]
        scope["plan"][0]["step"] = 1
        scope["estimate"]["lines"] = 500
        result = self.check(scope)
        self.assertTrue(result["valid"], result["errors"])
        self.assertTrue(any("cover → tidy → change" in w for w in result["warnings"]))
        self.assertTrue(any("exceed the budget" in w for w in result["warnings"]))
        scope["plan"] = [dict(scope["plan"][0], step=1)]
        result = self.check(scope)
        self.assertTrue(any("no cover step" in w for w in result["warnings"]), result["warnings"])

    def test_new_file_stays_valid_after_the_loop_creates_it(self):
        self.assertTrue(self.check(good_scope())["valid"])
        (self.root / "tests" / "test_rounding.py").write_text("def test_x():\n    pass\n", encoding="utf-8")
        result = self.check(good_scope())
        self.assertTrue(result["valid"], result["errors"])
        scope = good_scope()
        scope["verify"][0]["new"] = True
        self.assertFalse(self.check(scope)["valid"])

    def test_ids_come_from_the_state_file_beside_the_project(self):
        scope = good_scope()
        scope["frozen"][0]["id"] = "decision:D-07"
        write_scope(self.root, self.item["id"], scope)
        self.assertFalse(changes.validate_scope(self.root, self.item["id"])["valid"])
        (self.root / "state.json").write_text(json.dumps({"model": {"elements": [{"id": "decision:D-07"}]}}), encoding="utf-8")
        self.assertTrue(changes.validate_scope(self.root, self.item["id"])["valid"])

    def test_not_json_and_duplicate_keys(self):
        path = changes.change_dir(self.root, self.item["id"]) / "scope.json"
        path.write_text('{"touch": [], "touch": []}', encoding="utf-8")
        self.assertIn("duplicate key", changes.validate_scope(self.root, self.item["id"], KNOWN)["errors"][0])
        path.write_text("nope", encoding="utf-8")
        self.assertFalse(changes.validate_scope(self.root, self.item["id"], KNOWN)["valid"])
        rc, out, _ = cli("validate-scope", self.item["id"], "--root", self.root)
        self.assertEqual(rc, 1)
        self.assertIn("error:", out)


class ReviewAndLoopTests(Base):
    def test_review_requires_a_valid_proposed_scope(self):
        item = self.new()
        with self.assertRaises(changes.ChangeError):
            changes.review_change(self.root, item["id"], item["revision"], known=KNOWN)
        write_scope(self.root, item["id"], good_scope())
        cli("validate-scope", item["id"], "--root", self.root)
        item = changes.read_change(self.root, item["id"])
        with self.assertRaises(changes.ChangeConflict):
            changes.review_change(self.root, item["id"], item["revision"], scope_hash="0" * 64, known=KNOWN)
        with self.assertRaises(changes.ChangeConflict):
            changes.review_change(self.root, item["id"], "0" * 64, known=KNOWN)
        with self.assertRaises(changes.ChangeError):
            changes.review_change(self.root, item["id"], item["revision"], cover="maybe", known=KNOWN)
        approved, review = changes.review_change(self.root, item["id"], item["revision"], promote=["file:src/api.py"],
                                                 demote=["file:tests/test_core.py"], budget={"lines": 60},
                                                 cover="drop", known=KNOWN)
        self.assertEqual(approved["status"], "approved")
        self.assertEqual(review["cover"], "dropped")
        self.assertEqual(review["budget"], {"lines": 60, "turns": 20})
        saved = changes.read_review(self.root, item["id"])
        self.assertEqual(saved["scope_hash"], changes.validate_scope(self.root, item["id"], KNOWN)["hash"])
        scope = changes.validate_scope(self.root, item["id"], KNOWN)["scope"]
        eff = changes.effective_scope(approved, scope, review, self.root)
        # brief-frozen src/api.py was verify-level in the scope; the brief freezes it, promotion lifts it one level
        self.assertIn("file:src/api.py", eff["verify"])
        self.assertIn("file:tests/test_core.py", eff["frozen"])
        self.assertIn("file:tests/test_rounding.py", eff["touch"])
        self.assertEqual([s["kind"] for s in changes.plan_steps(scope, review)], ["change"])

    def test_activate_writes_the_guard_and_scope_edits_invalidate_the_approval(self):
        item = self.approved()
        rc, out, _ = cli("activate", item["id"], "--root", self.root)
        self.assertEqual(rc, 0, out)
        active = changes.read_active(self.root)
        self.assertEqual(active["change"], item["id"])
        self.assertIn("src/api.py", active["frozen"])
        self.assertIn("specs/decision.md", active["frozen"])
        self.assertIn("tests/test_core.py", active["checks"])
        self.assertNotIn("tests/test_rounding.py", active["checks"], "the cover step still has to create it")
        self.assertEqual(changes.read_change(self.root, item["id"])["status"], "running")
        guard = changes.guard_state(self.root)
        self.assertEqual((guard["active"], guard["installed"]), (item["id"], False))
        self.assertIn("change-guard.sh", guard["enable_snippet"])
        rc, out, _ = cli("deactivate", "--root", self.root, "--reason", "done for now")
        self.assertEqual(rc, 0)
        self.assertIsNone(changes.read_active(self.root))
        stopped = changes.read_change(self.root, item["id"])
        self.assertEqual((stopped["status"], stopped["stopped"]["reason"]), ("stopped", "done for now"))
        scope = good_scope()
        scope["notes"] = "edited after approval"
        write_scope(self.root, item["id"], scope)
        with self.assertRaises(changes.ChangeConflict):
            changes.loop_ready(self.root, stopped, KNOWN)
        rc, _, err = cli("activate", item["id"], "--root", self.root)
        self.assertEqual(rc, 2)
        self.assertIn("approve it again", err)

    def test_guard_detects_installation(self):
        (self.root / ".claude").mkdir()
        (self.root / ".claude" / "settings.local.json").write_text(
            '{"hooks": {"PreToolUse": [{"matcher": "Bash", "hooks": [{"type": "command", "command": "x/change-guard.sh"}]}]}}',
            encoding="utf-8")
        guard = changes.guard_state(self.root)
        self.assertEqual((guard["installed"], guard["settings"]), (True, [".claude/settings.local.json"]))
        self.assertNotIn("enable_snippet", guard)

    def test_progress_cli_computes_frozen_touched_and_stops(self):
        item = self.approved()
        cid = item["id"]
        rc, out, err = cli("progress", cid, "--root", self.root, "--step", 0, "--turn", 0, "--check", "x=pass",
                           "--diff-lines", 0, "--diff-files", 0)
        self.assertEqual(rc, 0, err)       # approved but not yet activated: recorded, frozen from the record
        cli("activate", cid, "--root", self.root)
        (self.root / "tests" / "test_rounding.py").write_text("def test_x():\n    pass\n", encoding="utf-8")
        rc, out, err = cli("progress", cid, "--root", self.root, "--step", 1, "--turn", 1,
                           "--check", "tests/test_rounding.py=pass", "--check", "pytest tests/test_core.py=pass",
                           "--diff-lines", 12, "--diff-files", 1, "--touched", "tests/test_rounding.py",
                           "--note", "pinned")
        self.assertEqual(rc, 0, out + err)
        self.assertIn("tests/test_rounding.py", changes.read_active(self.root)["checks"],
                      "a passing cover step's test becomes read-only")
        rc, out, err = cli("progress", cid, "--root", self.root, "--step", 2, "--turn", 20,
                           "--check", "tests/test_rounding.py=fail", "--check", "pytest tests/test_core.py=pass",
                           "--diff-lines", 140, "--diff-files", 3, "--touched", "src/core.py,src/api.py,./tests/test_core.py")
        self.assertEqual(rc, changes.EXIT_STOP, out)
        self.assertIn("STOP: frozen path or check file touched", out)
        self.assertIn("STOP: diff budget exceeded: 140 > 100", out)
        self.assertIn("STOP: turn budget reached: 20 of 20", out)
        entries, errors = changes.read_progress(self.root, cid)
        self.assertEqual(errors, [])
        self.assertEqual(len(entries), 3)
        last = entries[-1]
        self.assertEqual(last["frozen_touched"], ["src/api.py", "tests/test_core.py"])
        self.assertEqual(last["checks"], [{"check": "tests/test_rounding.py", "status": "fail", "source": "reported"},
                                          {"check": "pytest tests/test_core.py", "status": "pass", "source": "reported"}])
        self.assertEqual(set(last), {"at", "step", "turn", "checks", "diff", "touched", "frozen_touched", "note", "source"})
        self.assertEqual(entries[1]["note"], "pinned")
        rc, out, _ = cli("status", cid, "--root", self.root)
        self.assertEqual(rc, 0)
        for needle in ("running", "last step 2 turn 20", "diff: 140 of 100 lines", "violations: src/api.py",
                       "regressed: tests/test_rounding.py", "guard: active"):
            self.assertIn(needle, out)

    def test_progress_rejects_bad_input(self):
        item = self.new()
        rc, _, err = cli("progress", item["id"], "--root", self.root, "--step", 1, "--turn", 1, "--check", "a=pass",
                         "--diff-lines", 1, "--diff-files", 1)
        self.assertEqual(rc, 2)
        self.assertIn("approve and activate", err)
        item = self.approved()
        for extra in (["--check", "a=maybe"], ["--check", "=pass"], [], ["--check", "a=pass", "--touched", "../x"],
                      ["--check", "a=pass", "--step", "9"]):
            args = ["progress", item["id"], "--root", self.root, "--turn", 1, "--diff-lines", 1, "--diff-files", 1]
            if "--step" not in extra:
                args += ["--step", 1]
            with self.subTest(extra=extra):
                self.assertEqual(cli(*args, *extra)[0], 2)

    def test_damaged_progress_lines_are_reported(self):
        item = self.approved()
        path = changes.change_dir(self.root, item["id"]) / "progress.jsonl"
        path.write_text('nope\n{"step": 1}\n{"step": 1, "turn": 1, "checks": [{"check": "a", "status": "pass"}]}\n',
                        encoding="utf-8")
        entries, errors = changes.read_progress(self.root, item["id"])
        self.assertEqual(len(entries), 1)
        self.assertEqual(len(errors), 2)


class NodeStatusTests(unittest.TestCase):
    def test_unknown_red_green_regressed(self):
        root = Path(".")
        eff = {"touch": ["file:a.py", "file:b.py"], "verify": ["file:c.py"], "frozen": ["file:z.py"]}
        plan = [{"step": 1, "kind": "cover", "check": {"kind": "test", "value": "t_a"}, "targets": ["file:a.py"]},
                {"step": 2, "kind": "change", "check": {"kind": "command", "value": "t_b"}, "targets": ["file:b.py"]}]

        def line(step, **checks):
            return {"step": step, "turn": step, "checks": [{"check": k, "status": v} for k, v in checks.items()],
                    "touched": [], "frozen_touched": []}
        self.assertEqual(changes.node_status(eff, plan, [], root),
                         {"file:a.py": "unknown", "file:b.py": "unknown", "file:c.py": "unknown"})
        entries = [line(1, t_a="fail")]
        self.assertEqual(changes.node_status(eff, plan, entries, root)["file:a.py"], "red")
        entries.append(line(1, t_a="pass"))
        self.assertEqual(changes.node_status(eff, plan, entries, root)["file:a.py"], "green")
        entries.append(line(2, t_a="fail", t_b="pass"))
        status = changes.node_status(eff, plan, entries, root)
        self.assertEqual((status["file:a.py"], status["file:b.py"], status["file:c.py"]), ("regressed", "red", "unknown"))
        entries.append(line(2, t_a="pass", t_b="pass"))
        status = changes.node_status(eff, plan, entries, root)
        self.assertEqual((status["file:a.py"], status["file:b.py"]), ("green", "green"))
        entries.append(dict(line(2, t_a="pass", t_b="error"), touched=["c.py"]))
        status = changes.node_status(eff, plan, entries, root)
        self.assertEqual((status["file:b.py"], status["file:c.py"]), ("regressed", "red"))
        self.assertTrue(set(status.values()) <= set(changes.NODE_STATUSES))


class PreambleTests(Base):
    def test_scout_preamble_carries_the_rules(self):
        item = self.new()
        text = changes.scout_preamble(item, self.root, self.root)
        for needle in ("read-only", "change nothing", f"specs/changes/{item['id']}/scope.json", "validate-scope",
                       f'--root "."', "evidence", "cover", "tidy", "estimate", "untested", "Do not start the change",
                       "Totals are rounded to cents", "`src/api.py`", "`file:src/core.py`", "not a fence",
                       "change-guard.sh", '"matcher": "Write|Edit|MultiEdit|NotebookEdit|Bash"', "Do not edit the settings"):
            self.assertIn(needle, text)
        self.assertEqual(text, changes.scout_preamble(item, self.root, self.root), "deterministic")
        (self.root / ".claude").mkdir()
        (self.root / ".claude" / "settings.json").write_text('{"x": "change-guard.sh"}', encoding="utf-8")
        text = changes.scout_preamble(item, self.root, self.root)
        self.assertIn("is installed", text)
        self.assertNotIn('"matcher"', text)

    def test_loop_preamble_compiles_the_goal(self):
        item = self.approved()
        text = changes.loop_preamble(item, self.root, self.root.parent, known=KNOWN)
        for needle in ("**Goal", "All checks pass", "`tests/test_core.py`", "`pytest tests/test_core.py`",
                       "no frozen path and no check file was modified", "after 20 turns", "exceeds 100 changed lines",
                       "/goal", "do not depend on it", "activate " + item["id"], "progress " + item["id"],
                       "deactivate " + item["id"], '--root "project"', "STOP", "subagent", "correctness",
                       "Never commit, push or merge", "1. cover · Pin today's totals", "2. change · Round totals",
                       "every existing test file", "`src/api.py`", "Touch (you may edit)"):
            self.assertIn(needle, text)
        draft = self.new()
        with self.assertRaises(changes.ChangeError):
            changes.loop_preamble(draft, self.root, self.root, known=KNOWN)


class StateSectionTests(Base):
    def test_build_state_lists_changes_and_keeps_them_out_of_the_structure(self):
        scope = good_scope()        # this build's model is the plain project's code map: no decision:D-01
        scope["frozen"][0] = {"path": "specs/decision.md", "why": "the API must stay", "evidence": "specs/decision.md:2"}
        item = self.approved(scope)
        cli("activate", item["id"], "--root", self.root)
        cli("progress", item["id"], "--root", self.root, "--step", 2, "--turn", 1, "--check", "pytest tests/test_core.py=pass",
            "--diff-lines", 4, "--diff-files", 1, "--touched", "src/core.py")
        bs = load_module("itinerary_build_state_changes_test", HERE / "build-state.py")
        now = time.time()
        data = bs.Builder(self.root, self.root / "state.json", bs.load_catalogue(), now, None).build()
        again = bs.Builder(self.root, self.root / "state.json", bs.load_catalogue(), now, None).build()
        self.assertEqual(json.dumps(data["changes"]), json.dumps(again["changes"]), "deterministic")
        [rec] = data["changes"]
        self.assertEqual((rec["id"], rec["status"], rec["active"]), (item["id"], "running", True))
        self.assertTrue(rec["scope"]["valid"], rec["scope"]["errors"])
        self.assertTrue(rec["review_current"])
        self.assertEqual(rec["progress"]["last"]["step"], 2)
        self.assertEqual(rec["progress"]["diff"], {"lines": 4, "files": 1})
        self.assertEqual(rec["progress"]["budget"], {"lines": 100, "turns": 20})
        self.assertEqual(rec["node_status"]["file:src/core.py"], "unknown")
        self.assertEqual(rec["reported_node_status"]["file:src/core.py"], "green")
        self.assertEqual(rec["node_status"]["file:tests/test_rounding.py"], "unknown")
        self.assertNotIn("file:src/api.py", rec["node_status"], "the brief froze it: hatched, not coloured")
        self.assertIn("file:src/api.py", rec["effective"]["frozen"])
        self.assertIn("file:src/core.py", rec["effective"]["touch"])
        self.assertEqual(data["change_guard"]["active"], item["id"])
        ids = {e["id"] for e in data["structure"]["elements"]}
        self.assertIn("file:src/core.py", ids)
        self.assertFalse(any(i.startswith("file:specs/changes") for i in ids), "change records are not project files")

    def test_broken_records_never_break_the_section(self):
        item = self.new()
        write_scope(self.root, item["id"], {"touch": "nope"})
        (changes.change_dir(self.root, item["id"]) / "progress.jsonl").write_text("garbage\n", encoding="utf-8")
        broken = changes.changes_root(self.root) / "broken-2"
        broken.mkdir()
        (broken / "change.json").write_text("[]", encoding="utf-8")
        out = {c["id"]: c for c in changes.state_changes(self.root, KNOWN)}
        self.assertIn("error", out["broken-2"])
        self.assertFalse(out[item["id"]]["scope"]["valid"])
        self.assertIsNone(out[item["id"]]["effective"])
        self.assertEqual(out[item["id"]]["progress"]["errors"], ["progress.jsonl:1: not JSON"])


class GuardHelperTests(unittest.TestCase):
    """hooks/change-guard.py — the decision behind hooks/change-guard.sh (the hook itself: hooks/test-hooks.sh)."""

    @classmethod
    def setUpClass(cls):
        cls.guard = load_module("change_guard_helper", HERE.parent / "hooks" / "change-guard.py")

    def decide(self, payload):
        active = {"change": "demo-1", "frozen": ["src/core.py", "vendor/"], "checks": ["tests/test_core.py"]}
        return self.guard.decide(payload, ["C:/work/proj", "/c/work/proj"], active)

    def bash(self, command):
        return self.decide({"tool_name": "Bash", "tool_input": {"command": command}, "cwd": "C:\\work\\proj"})

    def test_edits(self):
        self.assertIn("frozen", self.decide({"tool_name": "Edit", "tool_input": {"file_path": "C:\\work\\proj\\src\\core.py"}}))
        self.assertIn("check file", self.decide({"tool_name": "Write", "tool_input": {"file_path": "/c/work/proj/tests/test_core.py"}}))
        self.assertIn("frozen", self.decide({"tool_name": "Write", "tool_input": {"file_path": "C:/work/proj/vendor/x/y.js"}}))
        self.assertIn("change record", self.decide({"tool_name": "Edit", "tool_input": {"file_path": "C:/work/proj/specs/changes/demo-1/scope.json"}}))
        self.assertIn("frozen", self.decide({"tool_name": "NotebookEdit", "tool_input": {"notebook_path": "C:/work/proj/SRC/Core.py"}}))
        self.assertIsNone(self.decide({"tool_name": "Edit", "tool_input": {"file_path": "C:/work/proj/src/other.py"}}))
        self.assertIsNone(self.decide({"tool_name": "Edit", "tool_input": {"file_path": "C:/work/proj/specs/changes/demo-1/notes.md"}}))

    def test_bash_writes_are_denied(self):
        for command in ("echo x > src/core.py", "echo x >> ./tests/test_core.py", "cat a | tee tests/test_core.py",
                        "sed -i 's/a/b/' src/core.py", "perl -pi -e 's/a/b/' tests/test_core.py", "rm -rf tests",
                        "rm tests/*.py", "mv src/core.py src/old.py", "cp /tmp/x tests/test_core.py",
                        "git checkout -- src/core.py", "git restore tests/test_core.py", "truncate -s 0 src/core.py",
                        "python -c \"open('src/core.py','w').write('')\"", "bash -c 'echo > src/core.py'",
                        "npm test && echo x > vendor/lib.js", "ruff format .", "npx prettier --write src",
                        "rm specs/changes/active.json", "echo x > specs\\changes\\active.json",
                        "pwsh -Command \"Set-Content src/core.py x\"", "dd if=/dev/zero of=src/core.py",
                        "find tests -name '*.py' -delete", "(cd . && echo x > src/core.py)"):
            with self.subTest(command=command):
                self.assertIsNotNone(self.bash(command))

    def test_bash_reads_and_check_runs_are_allowed(self):
        for command in ("python -m pytest tests/test_core.py", "cat src/core.py", "grep -n total src/core.py",
                        "cp src/core.py /tmp/backup", "git diff -- src/core.py", "echo x > src/other.py",
                        "black --check .", "ruff check .", "sed -n 1,5p tests/test_core.py", "ls vendor",
                        "python itinerary/changes.py progress demo-1 --step 1 --turn 1 --check x=pass --diff-lines 1 "
                        "--diff-files 1 --touched src/core.py,tests/test_core.py", "npm test 2>&1 | tail -5",
                        "echo done > /dev/null"):
            with self.subTest(command=command):
                self.assertIsNone(self.bash(command))


class ChangeServerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = make_project(Path(self.temp.name))
        self.inbox = self.root / "specs" / ".pipeline-state" / "inbox.jsonl"
        self.state = {"model": {"elements": [
            {"id": "decision:D-01", "kind": "decision", "label": "Keep the API", "state": None,
             "defined_at": {"path": "specs/decision.md", "line": 2}, "facts": []}],
            "relations": [], "index": {"by_path": {}}},
            "structure": {"elements": [{"id": k, "kind": "file", "path": v} for k, v in KNOWN.items() if k.startswith("file:")]}}
        self.saved = (serve.ROOT, serve.TARGETS, serve.INBOX_OVERRIDE, serve.TOKEN, serve.Handler._load_model_state)
        serve.ROOT = self.root
        serve.TARGETS = {"itinerary/state.json": self.root}
        serve.INBOX_OVERRIDE = self.inbox
        serve.TOKEN = "test-token"
        serve.Handler._load_model_state = lambda handler, rel, force=False: self.state
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(serve.Handler, directory=str(self.root)))
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        self.base = f"http://127.0.0.1:{self.httpd.server_address[1]}"

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(timeout=3)
        serve.ROOT, serve.TARGETS, serve.INBOX_OVERRIDE, serve.TOKEN, serve.Handler._load_model_state = self.saved
        self.temp.cleanup()

    def request(self, path, body, token="test-token", host=None, origin=None, content_type="application/json"):
        headers = {"Content-Type": content_type}
        if token is not None:
            headers["X-Itinerary-Token"] = token
        if host:
            headers["Host"] = host
        if origin:
            headers["Origin"] = origin
        req = Request(self.base + path, data=json.dumps(body).encode("utf-8"), headers=headers, method="POST")
        try:
            with urlopen(req, timeout=20) as response:
                return response.status, json.loads(response.read())
        except HTTPError as exc:
            return exc.code, json.loads(exc.read())

    def create(self, **kw):
        body = {"operation": "create", "intent": "Totals are rounded to cents", "pointers": ["file:src/core.py", "decision:D-01"],
                "frozen": ["src/api.py"], "done_when": [{"kind": "test", "value": "tests/test_core.py"}]}
        body.update(kw)
        status, payload = self.request("/__changes", body)
        self.assertEqual(status, 200, payload)
        return payload["change"]

    def test_route_guards(self):
        body = {"operation": "create", "intent": "x"}
        self.assertEqual(self.request("/__changes", body, token=None)[0], 403)
        self.assertEqual(self.request("/__changes", body, token="wrong")[0], 403)
        self.assertEqual(self.request("/__changes", body, host="evil.example")[0], 403)
        self.assertEqual(self.request("/__changes", body, origin="http://evil.example")[0], 403)
        self.assertEqual(self.request("/__changes", body, content_type="text/plain")[0], 415)
        self.assertEqual(self.request("/__changes", {"operation": "create", "intent": "x" * 40000})[0], 413)
        self.assertEqual(self.request("/__changes", {"operation": "delete"})[0], 400)
        self.assertEqual(self.request("/__changes", dict(body, state="../x.json"))[0], 400)
        self.assertEqual(changes.list_changes(self.root), [])

    def test_records_through_the_route(self):
        status, payload = self.request("/__changes", {"operation": "create", "intent": "x", "pointers": ["file:src/ghost.py"]})
        self.assertEqual(status, 400, payload)
        self.assertEqual(payload["unknown"], ["file:src/ghost.py"])
        item = self.create()
        self.assertEqual((item["status"], item["pointers"]), ("draft", ["file:src/core.py", "decision:D-01"]))
        status, payload = self.request("/__changes", {"operation": "update", "id": item["id"], "revision": "0" * 64,
                                                      "intent": "stale"})
        self.assertEqual(status, 409, payload)
        self.assertEqual(payload["change"]["revision"], item["revision"])
        status, payload = self.request("/__changes", {"operation": "update", "id": item["id"], "intent": "no revision"})
        self.assertEqual(status, 400, payload)
        status, payload = self.request("/__changes", {"operation": "update", "id": item["id"], "revision": item["revision"],
                                                      "budget": {"lines": 50, "turns": 8}})
        self.assertEqual((status, payload["change"]["budget"]), (200, {"lines": 50, "turns": 8}))
        item = payload["change"]
        status, payload = self.request("/__changes", {"operation": "review", "id": item["id"], "revision": item["revision"]})
        self.assertEqual(status, 400, payload)          # nothing scouted yet
        status, payload = self.request("/__changes", {"operation": "status", "id": item["id"], "revision": item["revision"],
                                                      "status": "running"})
        self.assertEqual(status, 400, payload)
        status, payload = self.request("/__changes", {"operation": "abandon", "id": "missing-1", "revision": "0" * 64})
        self.assertEqual(status, 404, payload)
        status, payload = self.request("/__changes", {"operation": "abandon", "id": item["id"], "revision": item["revision"]})
        self.assertEqual((status, payload["change"]["status"]), (200, "abandoned"))
        status, payload = self.request("/__changes", {"operation": "list"})
        self.assertEqual([c["id"] for c in payload["changes"]], [item["id"]])

    def test_scout_review_and_loop_through_the_bridge(self):
        item = self.create()
        body = {"verb": "scout", "change": item["id"], "state": "itinerary/state.json"}
        status, preview = self.request("/__action", dict(body, preview=True))
        self.assertEqual(status, 200, preview)
        self.assertFalse(self.inbox.exists(), "a preview queues nothing")
        context = preview["context_md"]
        for needle in ("From the itinerary map — Scout", "read-only", "validate-scope", "scope.json",
                       "Totals are rounded to cents", "`decision:D-01`"):
            self.assertIn(needle, context)
        status, payload = self.request("/__action", dict(body, preview_hash="0" * 64, source_fingerprint="0" * 64))
        self.assertEqual(status, 409, payload)
        self.assertFalse(self.inbox.exists())
        status, queued = self.request("/__action", dict(body, preview_hash=preview["delivery_hash"],
                                                        source_fingerprint=preview["source_fingerprint"]))
        self.assertEqual(status, 200, queued)
        self.assertTrue(queued["summary"].startswith("Scout queued"))
        self.assertEqual(queued["change"]["status"], "scouting")
        [entry] = [json.loads(line) for line in self.inbox.read_text(encoding="utf-8").splitlines()]
        self.assertEqual((entry["verb"], entry["change_id"], entry["elements"]), ("scout", item["id"], ["decision:D-01"]))
        self.assertEqual(changes.read_change(self.root, item["id"])["scout"]["action_id"], entry["id"])

        loop = {"verb": "loop", "change": item["id"], "state": "itinerary/state.json", "preview": True}
        status, payload = self.request("/__action", loop)
        self.assertEqual(status, 400, payload)          # not approved
        write_scope(self.root, item["id"], good_scope())
        self.assertEqual(cli("validate-scope", item["id"], "--root", self.root)[0], 0)
        current = changes.read_change(self.root, item["id"])
        hash_ = changes.validate_scope(self.root, item["id"], KNOWN)["hash"]
        status, payload = self.request("/__changes", {"operation": "review", "id": item["id"], "revision": current["revision"],
                                                      "scope_hash": hash_, "promote": [], "demote": ["file:src/api.py"],
                                                      "budget": {"lines": 80}, "cover": "keep"})
        self.assertEqual(status, 200, payload)
        self.assertEqual((payload["change"]["status"], payload["review"]["budget"]["lines"]), ("approved", 80))
        status, preview = self.request("/__action", loop)
        self.assertEqual(status, 200, preview)
        for needle in ("From the itinerary map — Change loop", "**Goal", "exceeds 80 changed lines", "activate",
                       "Never commit, push or merge"):
            self.assertIn(needle, preview["context_md"])
        scope = good_scope()
        scope["notes"] = "edited after approval"
        write_scope(self.root, item["id"], scope)
        status, payload = self.request("/__action", loop)
        self.assertEqual(status, 409, payload)
        status, payload = self.request("/__action", dict(loop, elements=["decision:D-01"]))
        self.assertEqual(status, 400, payload)
        status, payload = self.request("/__action", dict(loop, change="missing-1"))
        self.assertEqual(status, 404, payload)


if __name__ == "__main__":
    unittest.main()

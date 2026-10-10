"""Change intent (CHANGE.md): targets, patch preview, hashes/staleness, impact paths, the reviewed change verb
through the HTTP bridge, and reconciliation — all against a disposable copy of the bundled demo."""
from __future__ import annotations

import functools
import hashlib
import importlib.util
import json
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import actions
import intent
import serve

HERE = Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("itinerary_bs_for_intent", HERE / "build-state.py")
bs = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(bs)

A02 = "intent/decision%3AA-02/answer/operator-resolution"
NEW_A02 = "Keep them in a separate list; remove them automatically after 7 days."


class DemoCopy(unittest.TestCase):
    """Each test gets its own copy of itinerary/demo and a model built from it."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="itinerary-intent-")
        self.project = Path(self.temp.name) / "demo copy"
        shutil.copytree(HERE / "demo", self.project,
                        ignore=shutil.ignore_patterns("state.json", "inbox.jsonl*", "actions"))
        self.rebuild()

    def tearDown(self):
        self.temp.cleanup()

    def rebuild(self):
        self.state = bs.build(self.project, self.project / "state.json")
        return self.state

    def file(self, rel):
        return self.project / rel

    def edit(self, rel, old, new):
        path = self.file(rel)
        raw = path.read_bytes().decode("utf-8")
        self.assertIn(old, raw)
        path.write_bytes(raw.replace(old, new, 1).encode("utf-8"))


class TargetTests(DemoCopy):
    def test_assumption_answer_is_one_identified_field(self):
        (target,) = intent.discover(self.state, self.project, ["decision:A-02"])
        self.assertEqual(target["target_id"], A02)
        self.assertEqual(target["path"], "specs/pantry-tracker/assumptions.md")
        self.assertEqual(target["line"], 41)
        self.assertTrue(target["current_value"].startswith("Keep them in a separate list, but let me tick"))
        self.assertEqual(target["status"], "corrected")
        self.assertEqual(target["target_hash"], hashlib.sha256(self.file(target["path"]).read_bytes()).hexdigest())
        self.assertFalse(any(key.startswith("_") for key in target), "private spans never leave the module")

    def test_requirement_and_criterion_statements_exclude_trailing_references(self):
        (req,) = intent.discover(self.state, self.project, ["decision:REQ-03"])
        self.assertEqual(req["current_value"], 'List expired items separately; ticking "thrown away" removes them.')
        (crit,) = intent.discover(self.state, self.project, ["criterion:E-04.1"])
        self.assertEqual(crit["current_value"], "at most 3 recipes are shown; recorded API response (unit)")
        self.assertEqual((req["line"], crit["line"]), (5, 6))

    def test_contract_properties_are_addressed_by_json_pointer(self):
        targets = intent.discover(self.state, self.project, ["file:specs/pantry-tracker/contracts/pantry-item.schema.json"])
        pointers = [t["target_key"] for t in targets]
        self.assertIn("/properties/best_before", pointers)
        self.assertTrue(all(t["mode"] == "json_property" for t in targets))

    def test_unsupported_and_ambiguous_targets_fail_closed_with_a_reason(self):
        cases = {"decision:ADR-001": "superseding ADR", "file:src/pantry/models.py": "not intent",
                 "stage:schema": "Brief", "file:specs/pantry-tracker/design.md": "no single identified field"}
        for eid, words in cases.items():
            with self.subTest(eid=eid), self.assertRaises(intent.IntentError) as raised:
                intent.discover(self.state, self.project, [eid])
            self.assertIn(words, str(raised.exception))
        with self.assertRaises(intent.IntentError):
            intent.discover(self.state, self.project, ["decision:A-02", "decision:REQ-03"])
        # a second answer field inside the A-02 section makes the target ambiguous
        self.edit("specs/pantry-tracker/assumptions.md", "- **Status:** corrected\n",
                  "- **Status:** corrected\n- **Answer:** something else\n")
        with self.assertRaises(intent.IntentError) as raised:
            intent.discover(self.state, self.project, ["decision:A-02"])
        self.assertIn("exactly one", str(raised.exception))

    def test_model_and_file_disagreeing_about_the_definition_is_refused(self):
        self.edit("specs/pantry-tracker/requirements.md", "# Requirements: Pantry tracker\n",
                  "# Requirements: Pantry tracker\n\nIntro line.\n")
        with self.assertRaises(intent.IntentError) as raised:
            intent.discover(self.state, self.project, ["decision:REQ-03"])   # model not rebuilt yet
        self.assertIn("refresh", str(raised.exception))
        self.rebuild()
        self.assertEqual(intent.discover(self.state, self.project, ["decision:REQ-03"])[0]["line"], 7)

    def test_paths_outside_or_hidden_are_never_targets(self):
        for rel in ("../outside.md", "/etc/passwd", "specs/.pipeline-state/inbox.jsonl", "C:/x.md", "specs/x/state.json"):
            with self.subTest(rel=rel), self.assertRaises(intent.IntentError):
                intent._safe_path(self.project, rel)


class PreviewTests(DemoCopy):
    def test_complete_patch_preview_is_side_effect_free_and_deterministic(self):
        before = {p: p.read_bytes() for p in self.project.rglob("*") if p.is_file()}
        first = intent.prepare_change(self.state, self.project, A02, NEW_A02, "seven days is enough")
        second = intent.prepare_change(self.state, self.project, A02, NEW_A02, "seven days is enough")
        after = {p: p.read_bytes() for p in self.project.rglob("*") if p.is_file()}
        self.assertEqual(before, after, "previewing writes nothing")
        self.assertEqual(first["context_md"], second["context_md"])
        self.assertEqual(first["patch_hash"], hashlib.sha256(first["patch_md"].encode()).hexdigest())
        self.assertEqual(first["after_hash"], hashlib.sha256(first["after_text"].encode()).hexdigest())
        self.assertIn("-- **Operator resolution:** Keep them in a separate list, but let me tick", first["patch_md"])
        self.assertIn("+- **Operator resolution:** " + NEW_A02, first["patch_md"])
        self.assertEqual(sum(1 for l in first["patch_md"].splitlines() if l.startswith(("+", "-"))
                             and not l.startswith(("+++", "---"))), 2, "exactly one line changes")
        # the complete before/after file differ only in the target field
        self.assertEqual(first["before_text"].replace(first["before_value"], NEW_A02, 1), first["after_text"])
        md = first["context_md"]
        for needle in ("## From the itinerary map — Change intent", "seven days is enough", first["target_hash"],
                       first["patch_hash"], "check-base", "Stage 11", "**proposed**", "STOP"):
            self.assertIn(needle, md)

    def test_line_endings_and_other_fields_are_preserved(self):
        path = self.file("specs/pantry-tracker/requirements.md")
        path.write_bytes(path.read_bytes().replace(b"\n", b"\r\n"))
        self.rebuild()
        (req,) = intent.discover(self.state, self.project, ["decision:REQ-03"])
        result = intent.prepare_change(self.state, self.project, req["target_id"], "List expired items separately.")
        self.assertIn("- **REQ-03** List expired items separately. _(A-02)_\r\n", result["after_text"])
        self.assertEqual(result["after_text"].count("\r\n"), result["before_text"].count("\r\n"))

    def test_json_property_patch_rejects_invalid_json(self):
        target = "intent/" + "/".join([
            "file%3Aspecs%2Fpantry-tracker%2Fcontracts%2Fpantry-item.schema.json", "json_property",
            "%2Fproperties%2Fbest_before"])
        result = intent.prepare_change(self.state, self.project, target, '{"type": "string", "format": "date-time"}')
        self.assertIn('"format": "date-time"', result["after_text"])
        self.assertEqual(result["requested_value"], {"type": "string", "format": "date-time"})
        with self.assertRaises(intent.IntentError):
            intent.prepare_change(self.state, self.project, target, "{not json")

    def test_invalid_replacements_are_refused(self):
        for value in ("", "   ", "two\nlines", "x" * 4001, "bell\x07", "Keep them in a separate list, but let me tick "
                      "\"thrown away\" to remove them."):
            with self.subTest(value=value[:20]), self.assertRaises(intent.IntentError):
                intent.prepare_change(self.state, self.project, A02, value)

    def test_impact_paths_carry_evidence_and_narrow_to_defined_items(self):
        result = intent.prepare_change(self.state, self.project, A02, NEW_A02)
        by_id = {item["element_id"]: item for item in result["impacts"]}
        for eid in ("decision:REQ-01", "decision:REQ-03", "criterion:E-03.1", "decision:ADR-001",
                    "file:specs/pantry-tracker/contracts/pantry-item.schema.json"):
            self.assertEqual(by_id[eid]["hops"], 1, eid)
        step = by_id["decision:REQ-03"]["path"][0]
        self.assertEqual((step["via"], step["evidence"][0]["path"], step["evidence"][0]["line"]),
                         ("file:specs/pantry-tracker/requirements.md", "specs/pantry-tracker/requirements.md", 5))
        code = by_id["file:src/pantry/models.py"]
        self.assertEqual((code["hops"], code["category"]), (2, "code"))
        self.assertEqual([s["to"] for s in code["path"]], ["decision:A-02", "file:specs/pantry-tracker/contracts/pantry-item.schema.json"])
        for item in result["impacts"]:
            self.assertLessEqual(item["hops"], 2)
            for s in item["path"]:
                self.assertTrue(s["evidence"] and all(e["path"] and e["line"] for e in s["evidence"]))
                self.assertNotIn(s["type"], ("writes", "flow", "contains", "loop"))
        summary = result["summary"]["text"]
        self.assertTrue(summary.startswith("Touches 1 contract, 2 requirements, 2 criteria"), summary)
        self.assertTrue(any("E-03.1" in gap and "No test" in gap for gap in result["gaps"]))
        self.assertTrue(any("two hops" in gap for gap in result["gaps"]))

    def test_no_recorded_impact_is_stated_as_limited(self):
        (crit,) = intent.discover(self.state, self.project, ["criterion:E-04.1"])
        result = intent.prepare_change(self.state, self.project, crit["target_id"], "at most 5 recipes are shown")
        self.assertEqual(result["impacts"], [])
        self.assertEqual(result["summary"]["text"], "No recorded impact found")
        self.assertTrue(any("does not establish that nothing else is affected" in g for g in result["gaps"]))

    def test_check_base_cli_detects_a_changed_target(self):
        result = intent.prepare_change(self.state, self.project, A02, NEW_A02)
        cmd = [sys.executable, "-B", str(HERE / "intent.py"), "check-base", "--project", str(self.project),
               "--path", result["target"]["path"], "--sha256", result["target_hash"]]
        self.assertEqual(subprocess.run(cmd, capture_output=True).returncode, 0)
        self.edit("specs/pantry-tracker/assumptions.md", "A — 3 days", "A — three days")
        self.assertEqual(subprocess.run(cmd, capture_output=True).returncode, 3)


class ReconcileTests(DemoCopy):
    def snapshot(self):
        result = intent.prepare_change(self.state, self.project, A02, NEW_A02)
        return result, intent.snapshot(result, self.state, self.project)

    def test_not_applied_yet(self):
        _, snap = self.snapshot()
        report = intent.reconcile(self.rebuild(), self.project, snap)
        self.assertEqual(report["target"]["status"], "not-applied")
        self.assertTrue(all(row["status"] in ("unchanged", "not-checked") for row in report["predicted"]))
        self.assertIn("tests and reviews are not checked", report["summary"])

    def test_applied_exactly_with_downstream_change_and_test_result(self):
        result, snap = self.snapshot()
        self.file(result["target"]["path"]).write_bytes(result["after_text"].encode("utf-8"))
        self.edit("specs/pantry-tracker/requirements.md", 'ticking "thrown away" removes them.',
                  "they are removed automatically after 7 days.")
        self.edit("specs/pantry-tracker/slices/S01/test-run.md", "7 passed", "8 passed")
        report = intent.reconcile(self.rebuild(), self.project, snap)
        self.assertEqual(report["target"]["status"], "applied")
        rows = {row["element_id"]: row["status"] for row in report["predicted"]}
        self.assertEqual(rows["decision:REQ-03"], "changed")
        self.assertEqual(rows["decision:REQ-01"], "unchanged", "an ID's own definition is compared, not its whole file")
        self.assertEqual(rows["stage:spec"], "not-checked")
        (artifact,) = report["artifacts"]
        self.assertEqual(artifact["status"], "changed")
        self.assertTrue(any("8 passed" in line for line in artifact["results"]))

    def test_other_edits_different_value_and_vanished_target(self):
        result, snap = self.snapshot()
        path = self.file(result["target"]["path"])
        path.write_bytes((result["after_text"] + "\nExtra note.\n").encode("utf-8"))
        self.assertEqual(intent.reconcile(self.rebuild(), self.project, snap)["target"]["status"],
                         "applied-with-other-edits")
        path.write_bytes(result["before_text"].replace(result["before_value"], "Something else entirely.").encode("utf-8"))
        report = intent.reconcile(self.rebuild(), self.project, snap)
        self.assertEqual((report["target"]["status"], report["target"]["current_value"]),
                         ("different", "Something else entirely."))
        path.write_bytes(result["before_text"].replace("### A-02", "### A-02-old").encode("utf-8"))
        report = intent.reconcile(self.rebuild(), self.project, snap)
        self.assertEqual(report["target"]["status"], "unresolved")

    def test_newly_surfaced_relation_is_reported(self):
        _, snap = self.snapshot()
        self.edit("tests/test_expiry.py", "\n", "\n# covers A-02: expired items are kept until thrown away\n")
        report = intent.reconcile(self.rebuild(), self.project, snap)
        surfaced = {row["element_id"] for row in report["surfaced"]}
        self.assertIn("file:tests/test_expiry.py", surfaced)


class ChangeBridgeTests(DemoCopy):
    """The change verb through serve.py's guarded, reviewed bridge (same freezing/hashing/receipts)."""

    def setUp(self):
        super().setUp()
        self.inbox = Path(self.temp.name) / "inbox" / "inbox.jsonl"
        self.saved = (serve.ROOT, serve.TARGETS, serve.INBOX_OVERRIDE, serve.TOKEN, serve.Handler._load_model_state)
        serve.TARGETS = {"itinerary/demo/state.json": self.project}
        serve.INBOX_OVERRIDE = self.inbox
        serve.TOKEN = "test-token"
        serve.Handler._load_model_state = lambda handler, rel, force=False: self.rebuild() if force else self.state
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(serve.Handler, directory=str(self.project)))
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        self.base = f"http://127.0.0.1:{self.httpd.server_address[1]}"

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(timeout=3)
        serve.ROOT, serve.TARGETS, serve.INBOX_OVERRIDE, serve.TOKEN, serve.Handler._load_model_state = self.saved
        super().tearDown()

    def post(self, route, body, token="test-token", origin=None):
        headers = {"Content-Type": "application/json", "X-Itinerary-Token": token}
        if origin:
            headers["Origin"] = origin
        req = Request(self.base + route, data=json.dumps(body).encode(), headers=headers, method="POST")
        try:
            with urlopen(req, timeout=20) as response:
                return response.status, json.loads(response.read())
        except HTTPError as exc:
            return exc.code, json.loads(exc.read() or b"{}")

    def change(self, **fields):
        body = {"verb": "change", "elements": ["decision:A-02"], "target_id": A02, "replacement": NEW_A02,
                "reason": "a week is enough", "state": "demo/state.json"}
        body.update(fields)
        return self.post("/__action", body)

    def rows(self):
        return [json.loads(l) for l in self.inbox.read_text(encoding="utf-8").splitlines()] if self.inbox.exists() else []

    def test_targets_operation_and_brief_fallback(self):
        status, payload = self.post("/__change", {"operation": "targets", "elements": ["decision:A-02"], "state": "demo/state.json"})
        self.assertEqual(status, 200, payload)
        self.assertEqual(payload["targets"][0]["target_id"], A02)
        self.assertTrue(payload["impact"]["summary"]["text"].startswith("Touches"), "impact is visible before editing")
        status, payload = self.post("/__change", {"operation": "targets", "elements": ["decision:ADR-001"], "state": "demo/state.json"})
        self.assertEqual((status, payload["fallback"]), (400, "brief"))
        status, payload = self.post("/__change", {"operation": "targets", "elements": ["decision:A-02"],
                                                  "state": "demo/state.json"}, token="wrong")
        self.assertEqual(status, 403)
        status, payload = self.post("/__change", {"operation": "targets", "elements": ["decision:A-02"],
                                                  "state": "demo/state.json"}, origin="http://evil.example")
        self.assertEqual(status, 403)

    def test_preview_then_reviewed_send_freezes_the_same_body_and_snapshot(self):
        status, preview = self.change(preview=True)
        self.assertEqual(status, 200, preview)
        self.assertFalse(self.inbox.exists(), "a preview queues nothing")
        self.assertEqual(preview["change"]["target_hash"], intent.discover(self.state, self.project, ["decision:A-02"])[0]["target_hash"])
        self.assertIn("Touches", preview["change"]["summary"]["text"])
        self.assertEqual(preview["delivery_mode"], "artifact")
        status, error = self.change()
        self.assertEqual(status, 400, "an unreviewed change is refused")
        before = self.file("specs/pantry-tracker/assumptions.md").read_bytes()
        status, queued = self.change(preview_hash=preview["delivery_hash"], source_fingerprint=preview["source_fingerprint"],
                                     base_hash=preview["change"]["target_hash"])
        self.assertEqual(status, 200, queued)
        self.assertEqual(self.file("specs/pantry-tracker/assumptions.md").read_bytes(), before, "the server never applies it")
        (entry,) = self.rows()
        self.assertEqual((entry["verb"], entry["delivery_hash"], entry["context_hash"]),
                         ("change", preview["delivery_hash"], preview["context_hash"]))
        self.assertEqual(entry["change"]["requested_value"], NEW_A02)
        self.assertEqual(entry["change"]["base_hash"], preview["change"]["target_hash"])
        artifact = Path(entry["artifact_path"])
        self.assertEqual(hashlib.sha256(artifact.read_bytes()).hexdigest(), entry["context_hash"])
        self.assertTrue(queued["summary"].startswith("Change queued · A-02"))
        # the normal hook delivers it whole, with a read receipt
        out = actions.deliver(self.inbox)
        self.assertIn("REQUIRED READ", out["hookSpecificOutput"]["additionalContext"])
        self.assertIn("Change", out["systemMessage"])

    def test_stale_target_returns_refreshed_preview_and_never_queues(self):
        _, preview = self.change(preview=True)
        self.edit("specs/pantry-tracker/assumptions.md", "but let me tick", "but I want to tick")
        status, refreshed = self.change(preview_hash=preview["delivery_hash"], source_fingerprint=preview["source_fingerprint"],
                                        base_hash=preview["change"]["target_hash"])
        self.assertEqual(status, 409, refreshed)
        self.assertTrue(refreshed["stale"])
        self.assertIn("I want to tick", refreshed["change"]["before_value"])
        self.assertNotEqual(refreshed["change"]["target_hash"], preview["change"]["target_hash"])
        self.assertFalse(self.inbox.exists())
        status, queued = self.change(preview_hash=refreshed["delivery_hash"], source_fingerprint=refreshed["source_fingerprint"],
                                     base_hash=refreshed["change"]["target_hash"])
        self.assertEqual(status, 200, queued)

    def test_changed_impact_evidence_requires_another_review(self):
        _, preview = self.change(preview=True)
        self.edit("specs/pantry-tracker/schema.md", "## 2. PERFORM", "## 2. PERFORM (edited)")
        status, refreshed = self.change(preview_hash=preview["delivery_hash"], source_fingerprint=preview["source_fingerprint"],
                                        base_hash=preview["change"]["target_hash"])
        self.assertEqual(status, 409, refreshed)
        self.assertNotEqual(refreshed["source_fingerprint"], preview["source_fingerprint"])
        self.assertFalse(self.inbox.exists())

    def test_bad_change_requests_are_refused(self):
        for fields in ({"elements": ["decision:A-02", "decision:REQ-03"]}, {"target_id": ""},
                       {"replacement": "x" * 4001}, {"replacement": "two\nlines", "preview": True},
                       {"elements": ["decision:REQ-03"], "preview": True}, {"state": "../x"}):
            with self.subTest(fields=list(fields)):
                status, payload = self.change(**fields)
                self.assertEqual(status, 400, payload)
        self.assertFalse(self.inbox.exists())

    def test_reconcile_operation_reports_the_actual_change(self):
        _, preview = self.change(preview=True)
        _, queued = self.change(preview_hash=preview["delivery_hash"], source_fingerprint=preview["source_fingerprint"],
                                base_hash=preview["change"]["target_hash"])
        status, report = self.post("/__change", {"operation": "reconcile", "id": queued["id"], "state": "demo/state.json"})
        self.assertEqual((status, report["reconciliation"]["target"]["status"]), (200, "not-applied"))
        self.file("specs/pantry-tracker/assumptions.md").write_bytes(preview["change"]["after_text"].encode("utf-8"))
        status, report = self.post("/__change", {"operation": "reconcile", "id": queued["id"], "state": "demo/state.json"})
        self.assertEqual(report["reconciliation"]["target"]["status"], "applied")
        status, missing = self.post("/__change", {"operation": "reconcile", "id": "act-none", "state": "demo/state.json"})
        self.assertEqual(status, 404)


if __name__ == "__main__":
    unittest.main()

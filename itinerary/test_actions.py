"""Focused contract tests for immutable action delivery and reconciliation."""
import hashlib
import json
import shlex
import tempfile
import unittest
from pathlib import Path

import actions


class ActionDeliveryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.inbox = Path(self.temp.name) / "queue folder" / "inbox.jsonl"

    def tearDown(self):
        self.temp.cleanup()

    def queue(self, context, action_id=None):
        composed = {"context_md": context, "likely_missing": []}
        plan = actions.prepare_delivery(composed, Path(self.temp.name), self.inbox)
        entry = actions.new_entry("brief", [], "", "", composed, plan=plan)
        if action_id:
            entry["id"] = action_id
        actions.append_inbox(self.inbox, entry)
        return entry

    def rows(self):
        return [json.loads(line) for line in self.inbox.read_text(encoding="utf-8").splitlines()]

    def test_oversized_request_and_proposal_are_frozen_in_hashed_artifact(self):
        request = "PERSON REQUEST START\n" + "r" * 4200 + "\nPERSON REQUEST END"
        proposal = "PROPOSAL START\n" + "p" * 4200 + "\nPROPOSAL END"
        context = f"{request}\n\n{proposal}\n"
        plan = actions.prepare_delivery({"context_md": context}, Path(self.temp.name), self.inbox)
        self.assertEqual(plan["delivery_mode"], "artifact")
        self.assertFalse(Path(plan["artifact_path"]).exists(), "preview planning must not persist an artifact")
        entry = actions.new_entry("brief", [], request, proposal, {"context_md": context, "likely_missing": []}, plan=plan)
        actions.append_inbox(self.inbox, entry)
        path = Path(entry["artifact_path"])
        self.assertEqual(path.read_text(encoding="utf-8"), context)
        self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(), entry["context_hash"])
        self.assertIn("PERSON REQUEST END", path.read_text(encoding="utf-8"))
        self.assertIn("PROPOSAL END", path.read_text(encoding="utf-8"))
        self.assertIn("REQUIRED READ", entry["delivery_md"])

    def test_batching_defers_whole_action_and_preserves_exact_body(self):
        body1, body2 = "FIRST-BODY\n" + "a" * 4400, "SECOND-BODY\n" + "b" * 4400
        first = self.queue(body1, "act-one")
        self.queue(body2, "act-two")
        result = actions.deliver(self.inbox, budget=6000)
        packet = result["hookSpecificOutput"]["additionalContext"]
        self.assertIn(body1, packet)
        self.assertNotIn(body2, packet)
        self.assertLessEqual(len(packet), 6000)
        rows = {r["id"]: r for r in self.rows()}
        self.assertEqual(rows["act-one"]["delivery_status"], "uncertain")
        self.assertEqual(rows["act-two"]["delivery_status"], "queued")
        self.assertEqual(rows["act-one"]["delivery_hash"], first["delivery_hash"])
        attempt = rows["act-one"]["attempt_history"][-1]
        self.assertEqual(attempt["packet_md"], packet)
        self.assertEqual(attempt["packet_hash"], hashlib.sha256(packet.encode("utf-8")).hexdigest())
        self.assertNotIn("packet_md", actions.action_history(self.inbox)[0]["attempt_history"][-1])

    def test_receipt_wrapper_and_unicode_are_included_in_packet_budget(self):
        body = "é" * 3500 + "📎" * 100
        entry = self.queue(body, "act-unicode")
        packet = actions.deliver(self.inbox)["hookSpecificOutput"]["additionalContext"]
        self.assertLessEqual(len(packet), actions.HOOK_BUDGET)
        self.assertIn(body, packet)
        self.assertIn("consumer-reported, not independent proof", packet)
        self.assertNotIn("--content-hash", packet)
        self.assertIn(shlex.quote(str(self.inbox.resolve())), packet)
        self.assertIn(entry["delivery_hash"], packet)

    def test_maximum_inline_body_fits_with_all_headers_and_receipt(self):
        body = "m" * actions.INLINE_ACTION_LIMIT
        entry = self.queue(body, "act-max-inline")
        self.assertEqual(entry["delivery_mode"], "inline")
        packet = actions.deliver(self.inbox)["hookSpecificOutput"]["additionalContext"]
        self.assertLessEqual(len(packet), actions.HOOK_BUDGET)
        self.assertIn(body, packet)
        self.assertEqual(entry["delivery_hash"], self.rows()[0]["delivery_hash"])

    def test_legacy_queued_entry_migrates_without_changing_context(self):
        context = "legacy complete body\n" + "x" * 100
        legacy = {"id": "act-legacy", "created": "2026-10-09T00:00:00Z", "verb": "ask",
                  "elements": [], "text": "", "proposal": "", "context_md": context,
                  "likely_missing": [], "state": "", "delivered": False}
        self.inbox.parent.mkdir(parents=True, exist_ok=True)
        self.inbox.write_text(json.dumps(legacy) + "\n", encoding="utf-8")
        result = actions.deliver(self.inbox)
        self.assertIn(context, result["hookSpecificOutput"]["additionalContext"])
        saved = self.rows()[0]
        self.assertEqual(saved["context_md"], context)
        self.assertEqual(saved["context_hash"], hashlib.sha256(context.encode()).hexdigest())
        self.assertEqual(saved["delivery_status"], "uncertain")

    def test_deferred_legacy_entry_is_saved_with_frozen_hashes(self):
        context = "legacy deferred context"
        legacy = {"id": "act-legacy-deferred", "created": "2026-10-09T00:00:00Z", "verb": "ask",
                  "elements": [], "text": "", "proposal": "", "context_md": context,
                  "likely_missing": [], "state": "", "delivered": False}
        self.inbox.parent.mkdir(parents=True, exist_ok=True)
        self.inbox.write_text(json.dumps(legacy) + "\n", encoding="utf-8")
        self.assertIsNone(actions.deliver(self.inbox, budget=100))
        saved = self.rows()[0]
        self.assertEqual(saved["delivery_status"], "queued")
        self.assertEqual(saved["context_hash"], hashlib.sha256(context.encode()).hexdigest())
        self.assertEqual(saved["delivery_hash"], hashlib.sha256(context.encode()).hexdigest())

    def test_corrupt_delivery_hash_is_failed_and_retained(self):
        self.queue("complete body", "act-corrupt")
        row = self.rows()[0]
        row["delivery_hash"] = "0" * 64
        self.inbox.write_text(json.dumps(row) + "\n", encoding="utf-8")
        self.assertIsNone(actions.deliver(self.inbox))
        saved = self.rows()[0]
        self.assertEqual(saved["delivery_status"], "failed")
        self.assertIn("hash mismatch", saved["delivery_error"])

    def test_missing_artifact_is_failed_not_recreated_silently(self):
        entry = self.queue("large\n" + "z" * 8000, "act-artifact")
        Path(entry["artifact_path"]).unlink()
        self.assertIsNone(actions.deliver(self.inbox))
        saved = self.rows()[0]
        self.assertEqual(saved["delivery_status"], "failed")
        self.assertIn("unavailable", saved["delivery_error"])
        self.assertFalse(Path(entry["artifact_path"]).exists())

    def test_corrupt_attempt_metadata_fails_cleanly(self):
        self.queue("body", "act-bad-attempts")
        row = self.rows()[0]
        row["attempts"] = "many"
        self.inbox.write_text(json.dumps(row) + "\n", encoding="utf-8")
        self.assertIsNone(actions.deliver(self.inbox))
        saved = self.rows()[0]
        self.assertEqual(saved["delivery_status"], "failed")
        self.assertIn("malformed", saved["delivery_error"])
        self.assertEqual(saved["attempt_history"][-1]["status"], "failed")

    def test_ack_rejects_unattempted_and_artifact_requires_read_hash(self):
        inline = self.queue("not yet handed over", "act-pre-ack")
        with self.assertRaisesRegex(ValueError, "not been handed over"):
            actions.acknowledge(self.inbox, inline["id"], inline["delivery_hash"])
        artifact = self.queue("artifact\n" + "q" * 8000, "act-artifact-ack")
        actions.deliver(self.inbox, max_actions=1)
        actions.deliver(self.inbox, max_actions=1)
        with self.assertRaisesRegex(ValueError, "requires --content-hash"):
            actions.acknowledge(self.inbox, artifact["id"], artifact["delivery_hash"])
        with self.assertRaisesRegex(ValueError, "content hash does not match"):
            actions.acknowledge(self.inbox, artifact["id"], artifact["delivery_hash"], "wrong")
        receipt = actions.acknowledge(self.inbox, artifact["id"], artifact["delivery_hash"], artifact["context_hash"])
        self.assertEqual(receipt["delivery_status"], "acknowledged")

    def test_ack_requires_matching_hash_and_retry_keeps_id_and_payload(self):
        entry = self.queue("body", "act-reconcile")
        actions.deliver(self.inbox)
        with self.assertRaises(ValueError):
            actions.acknowledge(self.inbox, entry["id"], "bad-hash")
        queued = actions.retry(self.inbox, entry["id"])
        self.assertEqual(queued["delivery_hash"], entry["delivery_hash"])
        self.assertEqual(self.rows()[0]["id"], entry["id"])
        second = actions.deliver(self.inbox)
        self.assertIn("body", second["hookSpecificOutput"]["additionalContext"])
        saved = self.rows()[0]
        self.assertEqual(saved["attempts"], 2)
        self.assertEqual([event["status"] for event in saved["attempt_history"]],
                         ["uncertain", "queued", "uncertain"])
        actions.acknowledge(self.inbox, entry["id"], entry["delivery_hash"])
        with self.assertRaises(ValueError):
            actions.retry(self.inbox, entry["id"])
        summary = actions.action_history(self.inbox)[0]
        self.assertEqual(summary["delivery_status"], "acknowledged")
        self.assertEqual(summary["attempt_history"][-1]["status"], "acknowledged")
        self.assertNotIn("context_md", summary)


class ActionRelevanceTests(unittest.TestCase):
    def demo(self):
        return json.loads((Path(__file__).parent / "demo" / "state.json").read_text(encoding="utf-8"))

    def definition(self, eid, path, label=None):
        kind = eid.split(":", 1)[0]
        return {"id": eid, "kind": kind, "label": label or eid, "state": None, "progress": None,
                "attention": None, "parent": None, "path": path, "abs": None,
                "defined_at": {"path": path, "line": 1}, "time": None, "facts": []}

    def test_active_slice_material_precedes_equal_stage_input_and_keeps_earlier_handoff(self):
        state = self.demo()
        suggestions = actions.likely_missing(actions.Model(state), ["stage:execute"])
        ids = [item["id"] for item in suggestions]
        current = "file:specs/pantry-tracker/slices/S02/step-spec.md"
        earlier = "file:specs/pantry-tracker/slices/S01/handoff.md"
        self.assertLess(ids.index(current), ids.index(earlier))
        self.assertIn("current piece `piece:S02`", suggestions[ids.index(current)]["reason"])
        earlier_item = suggestions[ids.index(earlier)]
        relation = next(r for r in state["model"]["relations"]
                        if r["from"] == "stage:execute" and r["to"] == earlier and r["type"] == "reads")
        citation = relation["evidence"][0]
        self.assertIn(f"{citation['path']}:{citation['line']}", earlier_item["reason"])
        self.assertIn("reads relation", earlier_item["reason"])

    def test_explicit_selected_piece_overrides_active_piece_ranking(self):
        state = self.demo()
        suggestions = actions.likely_missing(actions.Model(state), ["stage:execute", "piece:S01"])
        ids = [item["id"] for item in suggestions]
        earlier = "file:specs/pantry-tracker/slices/S01/handoff.md"
        current = "file:specs/pantry-tracker/slices/S02/step-spec.md"
        self.assertIn(earlier, ids)
        self.assertIn(current, ids)
        self.assertLess(ids.index(earlier), ids.index(current))

    def test_unique_current_piece_is_fallback_without_current_metadata(self):
        state = self.demo()
        state.pop("current", None)
        suggestions = actions.likely_missing(actions.Model(state), ["stage:execute"])
        ids = [item["id"] for item in suggestions]
        self.assertLess(ids.index("file:specs/pantry-tracker/slices/S02/step-spec.md"),
                        ids.index("file:specs/pantry-tracker/slices/S01/handoff.md"))

    def test_duplicate_local_ids_in_different_features_are_not_grouped(self):
        state = {"project": {"feature": "alpha"}, "model": {"elements": [
            self.definition("decision:A-01@specs/alpha/assumptions.md", "specs/alpha/assumptions.md"),
            self.definition("decision:A-01@specs/beta/assumptions.md", "specs/beta/assumptions.md"),
        ], "relations": [], "index": {}}}
        suggestions = actions.likely_missing(actions.Model(state),
                                             ["decision:A-01@specs/alpha/assumptions.md"])
        self.assertFalse(any("contradiction" in item["rules"] for item in suggestions))

    def test_duplicate_local_ids_within_feature_are_multiple_definitions_not_conflict(self):
        first = "decision:A-01@specs/alpha/assumptions.md"
        second = "decision:A-01@specs/alpha/decisions.md"
        state = {"project": {"feature": "alpha"}, "model": {"elements": [
            self.definition(first, "specs/alpha/assumptions.md"),
            self.definition(second, "specs/alpha/decisions.md"),
        ], "relations": [], "index": {}}}
        suggestions = actions.likely_missing(actions.Model(state), [first])
        item = next(item for item in suggestions if item["id"] == second)
        self.assertEqual(item["rules"], ["contradiction"])
        self.assertIn("multiple", item["reason"])
        self.assertIn("no conflict has been assessed", item["reason"])

    def test_composition_preserves_basket_request_and_proposal(self):
        state = self.demo()
        basket = ["stage:execute"]
        request = "Focus on expiry ordering."
        proposal = "Keep the existing date representation."
        composed = actions.compose(state, Path(__file__).parent / "demo", "brief", basket,
                                   request, proposal)
        self.assertEqual(composed["elements"], basket)
        self.assertIn(request, composed["context_md"])
        self.assertIn(proposal, composed["context_md"])
        self.assertTrue(composed["likely_missing"])


if __name__ == "__main__":
    unittest.main()

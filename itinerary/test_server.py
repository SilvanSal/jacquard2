"""HTTP integration coverage for preview verification, action history, and static file boundaries."""
from __future__ import annotations

import functools
import hashlib
import json
import tempfile
import threading
import unittest
from unittest.mock import patch
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import serve


class ServerActionTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / "project root"
        self.root.mkdir()
        self.inbox = self.root / "specs" / ".pipeline-state" / "inbox.jsonl"
        self.source = self.root / "specs" / "decision.md"
        self.source.parent.mkdir(parents=True, exist_ok=True)
        self.source.write_text("# Decision\n" + "line\n" * 100, encoding="utf-8")
        self.state = {
            "model": {
                "elements": [{"id": "decision:D-01", "kind": "decision", "label": "Choose a path",
                              "state": "active", "defined_at": {"path": "specs/decision.md", "line": 1},
                              "facts": []}],
                "relations": [], "index": {"by_path": {}}
            }
        }
        self.old_root, self.old_targets = serve.ROOT, serve.TARGETS
        self.old_inbox, self.old_token = serve.INBOX_OVERRIDE, serve.TOKEN
        self.old_comments_root = serve.COMMENTS_ROOT_OVERRIDE
        self.old_loader = serve.Handler._load_model_state
        self.force_refreshes = []
        serve.ROOT = self.root
        serve.TARGETS = {"itinerary/state.json": self.root}
        serve.INBOX_OVERRIDE = self.inbox
        self.comments_root = Path(self.temp.name) / "separate annotations root"
        serve.COMMENTS_ROOT_OVERRIDE = self.comments_root
        serve.TOKEN = "test-token"

        def load_state(handler, rel, force=False):
            self.force_refreshes.append(force)
            return self.state

        serve.Handler._load_model_state = load_state
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(serve.Handler, directory=str(self.root)))
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        self.base = f"http://127.0.0.1:{self.httpd.server_address[1]}"

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(timeout=3)
        serve.ROOT, serve.TARGETS = self.old_root, self.old_targets
        serve.INBOX_OVERRIDE, serve.TOKEN = self.old_inbox, self.old_token
        serve.COMMENTS_ROOT_OVERRIDE = self.old_comments_root
        serve.Handler._load_model_state = self.old_loader
        self.temp.cleanup()

    def request(self, method, path, body=None, token="test-token", host=None, origin=None):
        data = json.dumps(body).encode("utf-8") if body is not None else None
        headers = {}
        if data is not None:
            headers["Content-Type"] = "application/json"
        if token is not None:
            headers["X-Itinerary-Token"] = token
        if host is not None:
            headers["Host"] = host
        if origin is not None:
            headers["Origin"] = origin
        req = Request(self.base + path, data=data, headers=headers, method=method)
        try:
            with urlopen(req, timeout=5) as response:
                raw = response.read()
                content_type = response.headers.get("Content-Type", "")
                parsed = json.loads(raw) if "json" in content_type else raw.decode("utf-8", errors="replace")
                return response.status, parsed
        except HTTPError as exc:
            raw = exc.read()
            content_type = exc.headers.get("Content-Type", "")
            parsed = json.loads(raw) if "json" in content_type else raw.decode("utf-8", errors="replace")
            return exc.code, parsed

    def action_request(self, *, preview=False, text="question", proposal="", **fields):
        request = {"verb": "brief", "elements": ["decision:D-01"], "text": text,
                   "proposal": proposal, "state": "itinerary/state.json"}
        if preview:
            request["preview"] = True
        request.update(fields)
        return self.request("POST", "/__action", request)

    def preview(self, text="question", proposal=""):
        status, payload = self.action_request(preview=True, text=text, proposal=proposal)
        self.assertEqual(status, 200, payload)
        for key in ("delivery_md", "delivery_hash", "context_hash", "delivery_mode", "artifact_path",
                    "source_fingerprint"):
            self.assertIn(key, payload)
        return payload

    def post_actions(self, operation, **fields):
        return self.request("POST", "/__actions", {"operation": operation, **fields})

    def post_comments(self, operation, **fields):
        return self.request("POST", "/__comments", {"operation": operation, **fields})

    def test_preview_is_side_effect_free_and_verified_inline_send_freezes_same_body(self):
        preview = self.preview(text="Keep this request intact")
        self.assertFalse(self.inbox.exists())
        self.assertFalse((self.inbox.parent / "actions").exists())
        status, queued = self.action_request(text="Keep this request intact", preview_hash=preview["delivery_hash"],
                                             source_fingerprint=preview["source_fingerprint"])
        self.assertEqual(status, 200, queued)
        self.assertEqual(self.force_refreshes[-1], True, "send must force a fresh model/source check")
        history_status, history = self.post_actions("history", state="itinerary/state.json")
        self.assertEqual(history_status, 200, history)
        self.assertEqual(len(history["entries"]), 1)
        action_id = queued["id"]
        detail_status, detail = self.post_actions("detail", id=action_id, state="itinerary/state.json")
        self.assertEqual(detail_status, 200, detail)
        entry = detail["entry"]
        self.assertEqual(entry["delivery_md"], preview["delivery_md"])
        self.assertEqual(entry["delivery_hash"], preview["delivery_hash"])
        self.assertEqual(entry["context_hash"], preview["context_hash"])
        self.assertEqual(hashlib.sha256(entry["delivery_md"].encode()).hexdigest(), entry["delivery_hash"])

    def test_large_request_and_proposal_are_preserved_in_artifact(self):
        text = "REQUEST START\n" + "r" * 3900 + "\nREQUEST END"
        proposal = "PROPOSAL START\n" + "p" * 3900 + "\nPROPOSAL END"
        preview = self.preview(text, proposal)
        self.assertEqual(preview["delivery_mode"], "artifact")
        self.assertFalse(Path(preview["artifact_path"]).exists(), "preview must not create the artifact")
        status, queued = self.action_request(text=text, proposal=proposal, preview_hash=preview["delivery_hash"],
                                             source_fingerprint=preview["source_fingerprint"])
        self.assertEqual(status, 200, queued)
        detail_status, detail = self.post_actions("detail", id=queued["id"], state="itinerary/state.json")
        self.assertEqual(detail_status, 200, detail)
        entry = detail["entry"]
        artifact = Path(entry["artifact_path"])
        full_context = artifact.read_text(encoding="utf-8")
        self.assertIn(text, full_context)
        self.assertIn(proposal, full_context)
        self.assertEqual(hashlib.sha256(artifact.read_bytes()).hexdigest(), entry["context_hash"])

    def test_source_change_beyond_excerpt_returns_refreshed_409_without_queue(self):
        preview = self.preview()
        before_context = preview["context_md"]
        source = self.source.read_text(encoding="utf-8").splitlines()
        source[-1] = "changed outside the excerpt"
        self.source.write_text("\n".join(source) + "\n", encoding="utf-8")
        status, refreshed = self.action_request(preview_hash=preview["delivery_hash"],
                                                source_fingerprint=preview["source_fingerprint"])
        self.assertEqual(status, 409, refreshed)
        self.assertFalse(refreshed["ok"])
        self.assertEqual(refreshed["context_md"], before_context)
        self.assertEqual(refreshed["delivery_hash"], preview["delivery_hash"])
        self.assertEqual(refreshed["delivery_md"], preview["delivery_md"])
        self.assertNotEqual(refreshed["source_fingerprint"], preview["source_fingerprint"])
        self.assertFalse(self.inbox.exists())
        status, queued = self.action_request(preview_hash=refreshed["delivery_hash"],
                                             source_fingerprint=refreshed["source_fingerprint"])
        self.assertEqual(status, 200, queued)

    def test_partial_or_wrong_preview_contract_is_rejected_without_queue(self):
        preview = self.preview()
        status, error = self.action_request(source_fingerprint=preview["source_fingerprint"])
        self.assertEqual(status, 400, error)
        self.assertFalse(self.inbox.exists())
        status, error = self.action_request(preview_hash="0" * 64,
                                            source_fingerprint=preview["source_fingerprint"])
        self.assertEqual(status, 409, error)
        self.assertFalse(self.inbox.exists())

    def test_failed_rebuild_blocks_send_instead_of_using_cached_declarations(self):
        cached = self.root / "itinerary" / "state.json"
        cached.parent.mkdir()
        cached.write_text(json.dumps(self.state), encoding="utf-8")
        with patch.object(serve, "regenerate", return_value=False):
            self.assertIsNone(self.old_loader(None, "itinerary/state.json", force=True))
        self.state = None
        code, result = self.action_request()
        self.assertEqual(code, 503)
        self.assertFalse(self.inbox.exists())

    def test_unverified_legacy_send_is_marked_unverified(self):
        status, queued = self.action_request(text="legacy send")
        self.assertEqual(status, 200, queued)
        _, detail = self.post_actions("detail", id=queued["id"], state="itinerary/state.json")
        self.assertFalse(detail["entry"].get("preview_verified", True))

    def test_history_detail_and_retry_share_local_origin_token_guards(self):
        preview = self.preview()
        status, queued = self.action_request(preview_hash=preview["delivery_hash"],
                                             source_fingerprint=preview["source_fingerprint"])
        self.assertEqual(status, 200, queued)
        for operation, fields in (("history", {}), ("detail", {"id": queued["id"]}),
                                  ("retry", {"id": queued["id"]})):
            for headers in ({"token": None}, {"token": "wrong"}, {"host": "attacker.invalid"},
                            {"origin": "https://attacker.invalid"}):
                status, _ = self.request("POST", "/__actions", {"operation": operation, **fields}, **headers)
                self.assertEqual(status, 403, (operation, headers))

    def test_retry_preserves_id_and_only_accepts_uncertain_or_failed(self):
        preview = self.preview()
        _, queued = self.action_request(preview_hash=preview["delivery_hash"],
                                       source_fingerprint=preview["source_fingerprint"])
        action_id = queued["id"]
        self.assertIn("Receipt is not confirmed", serve.actions.deliver(self.inbox)["systemMessage"])
        status, retried = self.post_actions("retry", id=action_id, state="itinerary/state.json")
        self.assertEqual(status, 200, retried)
        self.assertEqual(retried["id"], action_id)
        self.assertEqual(retried["delivery_status"], "queued")
        serve.actions.deliver(self.inbox)
        _, detail = self.post_actions("detail", id=action_id, state="itinerary/state.json")
        entry = detail["entry"]
        serve.actions.acknowledge(self.inbox, action_id, entry["delivery_hash"])
        status, error = self.post_actions("retry", id=action_id, state="itinerary/state.json")
        self.assertEqual(status, 409, error)

    def test_runtime_inbox_and_artifacts_are_hidden_for_get_and_head_but_continue_is_served(self):
        runtime = self.inbox.parent
        runtime.mkdir(parents=True, exist_ok=True)
        paths = [runtime / "inbox.jsonl", runtime / "inbox.jsonl.lock", runtime / "inbox.jsonl.tmp",
                 runtime / "actions" / ("a" * 64 + ".md")]
        for path in paths:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("private marker", encoding="utf-8")
        continued = runtime / "continue.md"
        continued.write_text("continuation is intentionally readable", encoding="utf-8")
        for path in paths:
            rel = "/" + path.relative_to(self.root).as_posix()
            for method in ("GET", "HEAD"):
                status, _ = self.request(method, rel)
                self.assertIn(status, (403, 404), (method, rel, status))
        status, body = self.request("GET", "/specs/.pipeline-state/continue.md")
        self.assertEqual(status, 200)
        self.assertIn("intentionally readable", body)

    def test_comment_creation_validates_anchor_and_limit_and_uses_separate_store(self):
        status, result = self.post_comments("create", state="itinerary/state.json",
                                           elements=["decision:D-01"], text="n" * 4000)
        self.assertEqual(status, 200, result)
        note = result["comment"]
        self.assertEqual(note["status"], "open")
        self.assertEqual(note["elements"], ["decision:D-01"])
        self.assertEqual(len(note["text"]), 4000)
        store = self.comments_root / "specs" / "itinerary-comments.jsonl"
        self.assertTrue(store.is_file())
        self.assertEqual(len(store.read_text(encoding="utf-8").splitlines()), 1)
        self.assertFalse(self.inbox.exists(), "a comment is a note, not a queued action")

        status, error = self.post_comments("create", state="itinerary/state.json",
                                           elements=["missing:ID"], text="unknown anchor")
        self.assertEqual(status, 400, error)
        status, error = self.post_comments("create", state="itinerary/state.json",
                                           elements=["decision:D-01"], text="x" * 4001)
        self.assertEqual(status, 400, error)
        status, error = self.post_comments("create", state="itinerary/state.json", elements=[], text="empty")
        self.assertEqual(status, 400, error)
        self.assertEqual(len(store.read_text(encoding="utf-8").splitlines()), 1)

    def test_comment_resolve_reopen_uses_revision_and_stale_updates_leave_record_unchanged(self):
        status, created = self.post_comments("create", state="itinerary/state.json",
                                             elements=["decision:D-01"], text="Track this decision")
        self.assertEqual(status, 200, created)
        note = created["comment"]
        status, resolved = self.post_comments("resolve", state="itinerary/state.json",
                                              id=note["id"], revision=note["revision"])
        self.assertEqual(status, 200, resolved)
        resolved_note = resolved["comment"]
        self.assertEqual(resolved_note["status"], "resolved")
        store = self.comments_root / "specs" / "itinerary-comments.jsonl"
        before = store.read_bytes()
        status, stale = self.post_comments("reopen", state="itinerary/state.json",
                                           id=note["id"], revision=note["revision"])
        self.assertEqual(status, 409, stale)
        self.assertEqual(store.read_bytes(), before)
        status, reopened = self.post_comments("reopen", state="itinerary/state.json",
                                              id=note["id"], revision=resolved_note["revision"])
        self.assertEqual(status, 200, reopened)
        self.assertEqual(reopened["comment"]["status"], "open")
        self.assertNotEqual(reopened["comment"]["revision"], resolved_note["revision"])
        status, unknown = self.post_comments("resolve", state="itinerary/state.json",
                                             id="note-does-not-exist", revision="0" * 64)
        self.assertEqual(status, 400, unknown)
        status, unknown_operation = self.post_comments("delete", state="itinerary/state.json")
        self.assertEqual(status, 400, unknown_operation)

    def test_comment_anchor_orphan_remains_listable_after_model_element_is_removed(self):
        status, created = self.post_comments("create", state="itinerary/state.json",
                                             elements=["decision:D-01"], text="Keep this annotation")
        self.assertEqual(status, 200, created)
        original = created["comment"]
        self.state["model"]["elements"] = []
        status, listed = self.post_comments("list", state="itinerary/state.json")
        self.assertEqual(status, 200, listed)
        self.assertIn(original, listed["comments"])
        status, filtered = self.post_comments("list", state="itinerary/state.json",
                                              elements=["decision:D-01"])
        self.assertEqual(status, 200, filtered)
        self.assertIn(original["id"], [item["id"] for item in filtered["comments"]])
        self.assertFalse(self.inbox.exists())

    def test_comment_list_and_write_share_host_origin_token_guards_and_filters_validate(self):
        for operation, fields in (("list", {}),
                                  ("create", {"elements": ["decision:D-01"], "text": "guard test"})):
            for headers in ({"token": None}, {"token": "wrong"}, {"host": "attacker.invalid"},
                            {"origin": "https://attacker.invalid"}):
                status, _ = self.request("POST", "/__comments", {"operation": operation,
                                      "state": "itinerary/state.json", **fields}, **headers)
                self.assertEqual(status, 403, (operation, headers))
        status, invalid = self.post_comments("list", state="itinerary/state.json", elements="not-a-list")
        self.assertEqual(status, 400, invalid)


if __name__ == "__main__":
    unittest.main()

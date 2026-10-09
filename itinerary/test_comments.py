"""Focused contract tests for the persistent user-comment store."""
import json
import importlib.util
import shutil
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

import comments


def load_build_state():
    path = Path(__file__).with_name("build-state.py")
    spec = importlib.util.spec_from_file_location("itinerary_build_state", path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


class CommentStoreTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)

    def tearDown(self):
        self.temp.cleanup()

    def test_create_persists_note_and_preserves_orphan_anchor_ids(self):
        anchors = ["piece:S02", "file:specs/pantry-tracker/old-spec.md"]
        created = comments.create_comment(self.root, anchors, "Keep this constraint visible.")
        loaded = comments.list_comments(self.root)
        self.assertEqual(loaded, [created])
        self.assertTrue(created["id"].startswith("note-"))
        self.assertEqual(created["elements"], anchors)
        self.assertEqual(created["status"], "open")
        self.assertEqual(len(created["revision"]), 64)
        # The store has no model dependency, so removed element IDs remain attached to the note.
        self.assertEqual(comments.list_comments(self.root, [anchors[1]]), [created])

    def test_resolve_and_reopen_require_revision_and_keep_anchors_immutable(self):
        anchors = ["decision:A-01", "criterion:E-02.1"]
        original = comments.create_comment(self.root, anchors, "Check the three-day boundary.")
        self.assertEqual(original["version"], 1)
        resolved = comments.resolve_comment(self.root, original["id"], original["revision"])
        self.assertEqual(resolved["status"], "resolved")
        self.assertEqual(resolved["version"], 2)
        self.assertNotEqual(resolved["revision"], original["revision"])
        self.assertEqual(resolved["elements"], anchors)
        self.assertEqual(resolved["text"], original["text"])

        reopened = comments.reopen_comment(self.root, original["id"], resolved["revision"])
        self.assertEqual(reopened["status"], "open")
        self.assertEqual(reopened["version"], 3)
        self.assertEqual(reopened["elements"], anchors)
        self.assertEqual(reopened["text"], original["text"])
        self.assertNotEqual(reopened["revision"], original["revision"])
        with self.assertRaises(comments.CommentConflict):
            comments.resolve_comment(self.root, original["id"], original["revision"])

    def test_legacy_revision_is_readable_then_upgrades_without_aba(self):
        anchors = ["piece:S02"]
        text = "Legacy note."
        path = comments.comments_path(self.root)
        path.parent.mkdir(parents=True, exist_ok=True)
        legacy = {"id": "note-legacy", "elements": anchors, "text": text, "status": "open",
                  "created": "2026-10-09T00:00:00Z", "updated": "2026-10-09T00:00:00Z",
                  "revision": comments._revision(text, anchors, "open")}
        path.write_text(json.dumps(legacy) + "\n", encoding="utf-8")

        loaded = comments.list_comments(self.root)[0]
        self.assertNotIn("version", loaded)
        old_revision = loaded["revision"]
        resolved = comments.resolve_comment(self.root, loaded["id"], old_revision)
        self.assertEqual(resolved["version"], 1)
        reopened = comments.reopen_comment(self.root, loaded["id"], resolved["revision"])
        self.assertEqual(reopened["version"], 2)
        self.assertNotEqual(reopened["revision"], old_revision)
        with self.assertRaises(comments.CommentConflict):
            comments.resolve_comment(self.root, loaded["id"], old_revision)

    def test_stale_revision_cannot_overwrite_note_lifecycle(self):
        note = comments.create_comment(self.root, ["piece:S02"], "Recheck ordering.")
        resolved = comments.resolve_comment(self.root, note["id"], note["revision"])
        with self.assertRaises(comments.CommentConflict):
            comments.reopen_comment(self.root, note["id"], note["revision"])
        self.assertEqual(comments.list_comments(self.root), [resolved])

    def test_note_listing_can_filter_by_any_anchor_and_returns_empty_for_nonmatch(self):
        first = comments.create_comment(self.root, ["piece:S01", "piece:S02"], "Shared note.")
        second = comments.create_comment(self.root, ["file:README.md"], "Another note.")
        self.assertEqual(comments.list_comments(self.root, ["piece:S02"]), [first])
        self.assertEqual(comments.list_comments(self.root, ["stage:unknown"]), [])
        self.assertEqual(comments.list_comments(self.root), [first, second])

    def test_invalid_anchors_text_status_revision_and_id_are_rejected(self):
        for anchors in ([], ["piece:S01", "piece:S01"], ["x"] * (comments.MAX_ANCHORS + 1), [3]):
            with self.subTest(anchors=anchors):
                with self.assertRaises(comments.CommentError):
                    comments.create_comment(self.root, anchors, "A note")
        for text in ("", " \n ", "x" * (comments.MAX_COMMENT_TEXT + 1), "bad\x00text"):
            with self.subTest(text_length=len(text)):
                with self.assertRaises(comments.CommentError):
                    comments.create_comment(self.root, ["piece:S01"], text)
        note = comments.create_comment(self.root, ["piece:S01"], "Valid note")
        with self.assertRaises(comments.CommentError):
            comments.set_comment_status(self.root, note["id"], "deleted", note["revision"])
        with self.assertRaises(comments.CommentError):
            comments.resolve_comment(self.root, "bad/id", note["revision"])
        with self.assertRaises(comments.CommentError):
            comments.resolve_comment(self.root, note["id"], "old")

    def test_create_does_not_queue_an_action_or_create_pipeline_control_data(self):
        comments.create_comment(self.root, ["piece:S02"], "Pin this observation.")
        self.assertTrue(comments.comments_path(self.root).is_file())
        self.assertFalse((self.root / "specs" / ".pipeline-state" / "inbox.jsonl").exists())
        self.assertFalse((self.root / "specs" / ".pipeline-state").exists())

    def test_malformed_store_is_reported_instead_of_losing_saved_notes(self):
        path = comments.comments_path(self.root)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text('{"id":"note-test","elements":"piece:S02"}\n', encoding="utf-8")
        with self.assertRaisesRegex(comments.CommentError, "invalid record"):
            comments.list_comments(self.root)

    def test_concurrent_creates_keep_every_complete_record(self):
        def add(index):
            return comments.create_comment(self.root, [f"piece:S{index:02d}"], f"Note {index}")

        count = 16
        with ThreadPoolExecutor(max_workers=8) as pool:
            created = list(pool.map(add, range(count)))
        saved = comments.list_comments(self.root)
        self.assertEqual(len(saved), count)
        self.assertEqual({row["id"] for row in saved}, {row["id"] for row in created})
        self.assertEqual(len({row["id"] for row in saved}), count)
        raw_lines = comments.comments_path(self.root).read_text(encoding="utf-8").splitlines()
        self.assertEqual(len(raw_lines), count)
        self.assertTrue(all(isinstance(json.loads(line), dict) for line in raw_lines))

    def test_pinning_markdown_comment_does_not_change_model_or_add_reference_edges(self):
        with tempfile.TemporaryDirectory() as temp:
            workspace = Path(temp)
            project = workspace / "project"
            shutil.copytree(Path(__file__).parent / "demo", project, copy_function=shutil.copy2)
            # Keep generated state outside the scanned project so the test itself cannot affect its input.
            before_path = workspace / "state-before.json"
            after_path = workspace / "state-after.json"
            build_state = load_build_state()
            clock = datetime(2026, 10, 9, tzinfo=timezone.utc).timestamp()

            before = build_state.build(project, before_path, clock=clock)
            note = comments.create_comment(
                project,
                ["piece:S02", "decision:A-01"],
                "Please check [A-01](specs/pantry-tracker/assumptions.md#A-01) against "
                "[expiry code](src/pantry/expiry.py). S02 boundary note.",
            )
            after = build_state.build(project, after_path, clock=clock)

            comment_path = "specs/itinerary-comments.jsonl"
            element_ids = {element["id"] for element in after["model"]["elements"]}
            self.assertNotIn("file:" + comment_path, element_ids)
            self.assertEqual(before["model"], after["model"])
            self.assertNotIn(note["text"], json.dumps(after["model"], ensure_ascii=False))
            self.assertFalse(any(
                evidence.get("path") == comment_path
                for relation in after["model"]["relations"]
                for evidence in relation.get("evidence", [])
            ))


if __name__ == "__main__":
    unittest.main()

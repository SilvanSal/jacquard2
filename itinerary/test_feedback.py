"""Feedback storage and local HTTP boundary; no microphone or model required."""
import base64
import functools
import io
import json
import tempfile
import threading
import unittest
import uuid
import wave
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import feedback
import serve


def audio(seconds=.05):
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as wav:
        wav.setnchannels(1); wav.setsampwidth(2); wav.setframerate(16000)
        wav.writeframes(b"\0\0" * int(seconds * 16000))
    return base64.b64encode(buffer.getvalue()).decode()


def snapshot(view="candidate-a"):
    return {"html": '<html><head></head><body><svg><text>Chosen architecture</text></svg></body></html>',
            "state": {"model": {"elements": [{"id": "requirement:REQ-01"}], "relations": []}},
            "context": {"url": f"http://127.0.0.1:8780/itinerary/?state=demo/state.json&pview={view}",
                        "captured_at": "2026-10-10T18:00:00Z", "selected_elements": ["requirement:REQ-01"]}}


class FeedbackTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / "feedback"

    def tearDown(self):
        self.temp.cleanup()

    def save_request(self):
        return {"operation": "save", "id": str(uuid.uuid4()), "text": "The chosen view is hard to read.", "snapshot": snapshot()}

    def test_text_bundle_is_frozen_complete_and_idempotent(self):
        req = self.save_request()
        result = feedback.save(self.root, req, "itinerary/demo/state.json")
        folder = Path(result["folder"])
        self.assertEqual({p.name for p in folder.iterdir()}, {"feedback.json", "note.md", "page.html", "context.json", "state.json"})
        self.assertEqual(json.loads((folder / "state.json").read_text())["model"], req["snapshot"]["state"]["model"])
        self.assertIn("script-src 'none'", (folder / "page.html").read_text())
        self.assertIn("default-src 'none'", (folder / "page.html").read_text())
        self.assertEqual(feedback.save(self.root, req, "itinerary/demo/state.json")["id"], result["id"])
        self.assertEqual(len(feedback.history(self.root)), 1)
        with self.assertRaisesRegex(feedback.FeedbackError, "different content"):
            feedback.save(self.root, {**req, "text": "Different"}, "itinerary/demo/state.json")
        self.assertEqual(json.loads((folder / "feedback.json").read_text())["text"], req["text"])

    def test_audio_is_durable_before_failure_and_keeps_record_start_context(self):
        rec = {"operation": "record", "id": str(uuid.uuid4()), "audio": audio(), "snapshot": snapshot("start-view")}
        feedback.record(self.root, rec, "itinerary/demo/state.json")
        with patch.object(feedback, "speech_config", return_value={"available": False, "error": "Model missing"}):
            result = feedback.transcribe(self.root, rec["id"], "itinerary/demo/state.json", None)
        self.assertFalse(result["ok"]); self.assertTrue(result["audio_saved"])
        req = {**self.save_request(), "recording": rec["id"], "text": "", "snapshot": snapshot("later-view")}
        result = feedback.save(self.root, req, "itinerary/demo/state.json")
        context = json.loads((Path(result["folder"]) / "context.json").read_text())
        self.assertIn("start-view", context["url"])
        self.assertEqual((Path(result["folder"]) / "audio.wav").read_bytes(), base64.b64decode(rec["audio"]))
        with self.assertRaisesRegex(feedback.FeedbackError, "different project"):
            feedback.save(self.root, req, "itinerary/state.json")
        with self.assertRaisesRegex(feedback.FeedbackError, "different project"):
            feedback.transcribe(self.root, rec["id"], "itinerary/state.json", None)

    def test_transcription_result_and_user_correction_are_separate(self):
        rec = {"id": str(uuid.uuid4()), "audio": audio(), "snapshot": snapshot()}
        feedback.record(self.root, rec, "itinerary/state.json")
        folder = self.root / ".recordings" / rec["id"]
        transcript = {"text": "Original speech", "segments": [{"start": 0, "text": "Original speech"}], "model": "test"}
        (folder / "transcription.json").write_text(json.dumps(transcript))
        with patch.object(feedback.subprocess, "run", side_effect=AssertionError("cached transcript must not run inference")):
            self.assertEqual(feedback.transcribe(self.root, rec["id"], "itinerary/state.json", None)["text"], "Original speech")
        result = feedback.save(self.root, {**self.save_request(), "text": "Corrected speech", "recording": rec["id"]}, "itinerary/state.json")
        folder = Path(result["folder"])
        self.assertEqual(json.loads((folder / "transcription.json").read_text())["text"], "Original speech")
        self.assertEqual(json.loads((folder / "feedback.json").read_text())["text"], "Corrected speech")

    def test_rejects_paths_invalid_audio_remote_context_and_empty_notes(self):
        req = self.save_request()
        for invalid in ("../../escape", "C:\\escape", "", None):
            with self.assertRaises(feedback.FeedbackError):
                feedback.save(self.root, {**req, "id": invalid}, "itinerary/state.json")
        for raw in ("not base64", base64.b64encode(b"not a WAV").decode(), audio(121)):
            with self.assertRaises(feedback.FeedbackError):
                feedback.record(self.root, {"id": str(uuid.uuid4()), "audio": raw, "snapshot": snapshot()}, "itinerary/state.json")
        bad = snapshot(); bad["context"]["url"] = "https://remote.example/"
        with self.assertRaises(feedback.FeedbackError):
            feedback.save(self.root, {**req, "snapshot": bad}, "itinerary/state.json")
        with self.assertRaises(feedback.FeedbackError):
            feedback.save(self.root, {**req, "text": " "}, "itinerary/state.json")
        self.assertFalse(self.root.exists())

    def test_photo_context_and_manifest_hashes(self):
        # Storage validation checks the JPEG envelope, not a claim about what it depicts.
        req = {**self.save_request(), "photo": base64.b64encode(b"\xff\xd8\xfffixture\xff\xd9").decode(),
               "photo_context": {"captured_at": "2026-10-10T18:01:00Z", "kind": "user-selected surface", "surface": "window"}}
        result = feedback.save(self.root, req, "itinerary/state.json")
        meta = json.loads((Path(result["folder"]) / "feedback.json").read_text())
        self.assertEqual(meta["photo_context"]["surface"], "window")
        self.assertIn("photo.jpg", meta["files"])
        self.assertTrue(all(len(item["sha256"]) == 64 for item in meta["files"].values()))

    def test_record_and_save_failure_leave_no_partially_submitted_note(self):
        with patch.object(feedback.os, "rename", side_effect=OSError("disk error")):
            with self.assertRaises(OSError):
                feedback.save(self.root, self.save_request(), "itinerary/state.json")
        self.assertEqual(list(self.root.iterdir()), [])

    def test_speech_uses_granola_selected_model_without_startup_inference(self):
        granola = Path(self.temp.name) / "granola"
        (granola / "data").mkdir(parents=True)
        (granola / "data/workspace.json").write_text(json.dumps({"settings": {"speechProvider": "parakeet", "speechModel": "selected-model"}}))
        with patch.object(Path, "exists", return_value=True), patch.object(feedback.subprocess, "run", side_effect=AssertionError("status must not run inference")):
            self.assertEqual(feedback.speech_status(granola)["model"], "selected-model")
        (granola / "data/workspace.json").write_text(json.dumps({"settings": {"speechProvider": "http"}}))
        self.assertFalse(feedback.speech_status(granola)["available"])


class FeedbackHTTPTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(); self.root = Path(self.temp.name)
        self.saved = serve.ROOT, serve.TARGETS, serve.TOKEN, serve.FEEDBACK_ROOT, serve.GRANOLA_ROOT, serve.TESTING
        serve.ROOT, serve.TARGETS, serve.TOKEN = self.root, {"itinerary/state.json": self.root}, "test-token"
        serve.TESTING = True
        serve.FEEDBACK_ROOT, serve.GRANOLA_ROOT = self.root / "itinerary/feedback", self.root / "missing-granola"
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(serve.Handler, directory=str(self.root)))
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True); self.thread.start()
        self.base = f"http://127.0.0.1:{self.httpd.server_address[1]}"

    def tearDown(self):
        self.httpd.shutdown(); self.httpd.server_close(); self.thread.join(3)
        serve.ROOT, serve.TARGETS, serve.TOKEN, serve.FEEDBACK_ROOT, serve.GRANOLA_ROOT, serve.TESTING = self.saved
        self.temp.cleanup()

    def post(self, body, token="test-token", origin=None):
        headers = {"Content-Type": "application/json", "X-Itinerary-Token": token}
        if origin: headers["Origin"] = origin
        req = Request(self.base + "/__feedback", data=json.dumps(body).encode(), headers=headers)
        try:
            with urlopen(req, timeout=10) as response: return response.status, json.loads(response.read())
        except HTTPError as error: return error.code, json.loads(error.read())

    def test_guards_private_files_and_no_queueing(self):
        req = {"operation": "save", "id": str(uuid.uuid4()), "text": "Test note", "snapshot": snapshot()}
        self.assertEqual(self.post(req, token="wrong")[0], 403)
        self.assertEqual(self.post(req, origin="http://evil.example")[0], 403)
        self.assertEqual(self.post({**req, "state": "../state.json"})[0], 400)
        code, result = self.post(req); self.assertEqual(code, 200)
        for suffix in ("", "/", "/" + result["id"] + "/note.md", "/" + result["id"] + "/page.html"):
            with self.assertRaises(HTTPError) as error: urlopen(self.base + "/itinerary/feedback" + suffix)
            self.assertEqual(error.exception.code, 404)
        code, status = self.post({"operation": "status"}); self.assertEqual(code, 200)
        self.assertEqual(len(status["history"]), 1); self.assertFalse(status["speech"]["available"])
        self.assertFalse((self.root / "specs/.pipeline-state/inbox.jsonl").exists())

    def test_feedback_only_in_testing_mode(self):
        serve.TESTING = False
        req = {"operation": "save", "id": str(uuid.uuid4()), "text": "Test note", "snapshot": snapshot()}
        for body in (req, {"operation": "status"}):
            code, result = self.post(body)
            self.assertEqual(code, 403); self.assertFalse(result["ok"]); self.assertIn("--testing", result["error"])
        self.assertFalse(serve.FEEDBACK_ROOT.exists())
        with urlopen(self.base + "/__config") as response: self.assertIs(json.loads(response.read())["testing"], False)
        serve.TESTING = True
        with urlopen(self.base + "/__config") as response: self.assertIs(json.loads(response.read())["testing"], True)
        self.assertEqual(self.post({"operation": "status"})[0], 200)

    def test_testing_flag_defaults_off(self):
        with patch("sys.argv", ["serve.py", "--help"]), patch("sys.stdout", new_callable=io.StringIO) as out:
            with self.assertRaises(SystemExit): serve.main()
        self.assertIn("--testing", out.getvalue()); self.assertIn("show the testing-feedback panel", out.getvalue())

    def test_inference_only_after_explicit_transcribe(self):
        with patch.object(feedback, "transcribe", return_value={"ok": True, "text": "Speech", "segments": []}) as infer:
            self.post({"operation": "status"}); infer.assert_not_called()
            req = {"operation": "record", "id": str(uuid.uuid4()), "audio": audio(), "snapshot": snapshot()}
            self.assertEqual(self.post(req)[0], 200); infer.assert_not_called()
            self.assertEqual(self.post({"operation": "transcribe", "recording": req["id"]})[0], 200)
            infer.assert_called_once()


if __name__ == "__main__":
    unittest.main()

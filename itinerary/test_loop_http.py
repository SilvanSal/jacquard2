"""The page's measured-loop endpoints against a real disposable Git checkout."""
import functools
import json
import os
import threading
import unittest
from http.server import ThreadingHTTPServer
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import changes
import loop_checks as checks
import serve
import test_loop_runtime as fixtures


class LoopHTTP(unittest.TestCase):
    def test_feedback_recipe_measurements_logs_and_billing_refusal(self):
        case = fixtures.MeasuredLoop(); case.setUp()
        root = case.root
        fid = "00000000-0000-0000-0000-000000000002"
        store = root / "feedback"
        folder = store / fid; folder.mkdir(parents=True)
        (folder / "feedback.json").write_text(json.dumps({"text": "The value is wrong", "state_file": "itinerary/state.json"}))
        with patch.object(serve, "ROOT", root), patch.object(serve, "TARGETS", {"itinerary/state.json": root}), \
                patch.object(serve, "FEEDBACK_ROOT", store), patch.object(serve, "TOKEN", "loop-test"), \
                patch.object(serve.Handler, "_load_model_state", return_value={"model": {"elements": []}}):
            server = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(serve.Handler, directory=str(root)))
            thread = threading.Thread(target=server.serve_forever, daemon=True); thread.start()
            base = f"http://127.0.0.1:{server.server_address[1]}"
            def request(fields, token="loop-test", path="/__changes"):
                req = Request(base + path, data=json.dumps(dict(state="itinerary/state.json", **fields)).encode(),
                              headers={"Content-Type": "application/json", "X-Itinerary-Token": token})
                try:
                    with urlopen(req, timeout=30) as response:
                        return response.status, json.load(response)
                except HTTPError as error:
                    return error.code, json.load(error)
            try:
                status, result = request({"operation": "feedback-change", "feedback": fid})
                self.assertEqual(status, 200)
                cid = result["change"]["id"]
                stale = result["change"]["revision"]
                status, result = request({"operation": "approve-recipe", "id": cid, "revision": stale})
                self.assertEqual(status, 200)
                self.assertEqual(request({"operation": "approve-recipe", "id": cid, "revision": stale})[0], 409)
                self.assertEqual(request({"operation": "stop", "id": cid}, token="wrong")[0], 403)
                checks.set_reproduction(root, cid, "repro")
                def measure(phase, expect=None):
                    status, result = request({"operation": "check", "id": cid,
                                              "revision": changes.read_change(root, cid)["revision"],
                                              "name": "repro", "phase": phase, "expect": expect})
                    self.assertEqual(status, 200, result)
                    return result["receipt"]
                before = measure("baseline", "fail")
                self.assertEqual(before["category"], "logic")
                (root / "core.py").write_text("VALUE = 2\n")
                after = measure("final")
                self.assertEqual(after["exit"], 0)
                status, result = request({"operation": "review-result", "id": cid})
                self.assertEqual(status, 200)
                self.assertFalse(result["verification"]["open"])
                status, result = request({"operation": "evidence", "id": cid, "receipt": before["id"]})
                self.assertEqual(status, 200)
                self.assertIn("expected 2", result["text"])
                (changes.change_dir(root, cid) / "claude.log").write_text("test session output")
                self.assertEqual(request({"operation": "evidence", "id": cid, "kind": "run"})[1]["text"], "test session output")
                with self.assertRaises(HTTPError) as denied:
                    urlopen(base + "/" + before["output"])
                self.assertEqual(denied.exception.code, 404)
                with patch.dict(os.environ, {"ANTHROPIC_API_KEY": "test-not-real"}):
                    status, result = request({"operation": "run", "id": cid,
                                              "revision": changes.read_change(root, cid)["revision"]})
                self.assertEqual(status, 400)
                self.assertIn("API/provider", result["error"])
                self.assertFalse(request({"operation": "stop", "id": cid})[1]["cancelled"])
            finally:
                server.shutdown(); server.server_close(); thread.join(3)
                serve._last.pop("itinerary/state.json", None)
                case.tearDown()

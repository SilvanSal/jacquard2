"""Research opt-in persists without executing a checker; projections never trust authored badges."""
import functools
import json
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import research_checks
import serve
import stage_views
import test_stage_views as _stage_fixture


class ResearchBridgeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.state = {"model": {"elements": [], "relations": []}, "design_views": [
            {"id": "stage-architecture", "research_checks": {"available": True, "enabled": False}},
            {"id": "stage-skeleton"}]}
        self.saved = serve.ROOT, serve.TARGETS, serve.TOKEN, serve.Handler._load_model_state
        serve.ROOT, serve.TARGETS, serve.TOKEN = self.root, {"itinerary/state.json": self.root}, "test-token"
        serve.Handler._load_model_state = lambda handler, rel, force=False: self.state
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(serve.Handler, directory=str(self.root)))
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        self.base = f"http://127.0.0.1:{self.httpd.server_address[1]}"

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(3)
        serve.ROOT, serve.TARGETS, serve.TOKEN, serve.Handler._load_model_state = self.saved
        self.temp.cleanup()

    def post(self, body, token="test-token", origin=None):
        headers = {"Content-Type": "application/json", "X-Itinerary-Token": token}
        if origin:
            headers["Origin"] = origin
        req = Request(self.base + "/__research_checks", data=json.dumps(body).encode(), headers=headers)
        try:
            with urlopen(req, timeout=10) as response:
                return response.status, json.loads(response.read())
        except HTTPError as exc:
            return exc.code, json.loads(exc.read())

    def test_toggle_persists_without_running_checker_or_queueing_work(self):
        with patch.object(research_checks, "load_assessments", side_effect=AssertionError("checker not requested")):
            for enabled in (True, False):
                status, payload = self.post({"collection": "stage-architecture", "enabled": enabled})
                self.assertEqual((status, payload["enabled"]), (200, enabled))
                self.assertEqual(research_checks.preferences(self.root)["stage-architecture"], enabled)
        self.assertFalse((self.root / "specs/.pipeline-state/inbox.jsonl").exists())

    def test_guards_and_collection_boundary(self):
        body = {"collection": "stage-architecture", "enabled": True}
        self.assertEqual(self.post(body, token="wrong")[0], 403)
        self.assertEqual(self.post(body, origin="http://evil.example")[0], 403)
        for changes in ({"enabled": 1}, {"enabled": "true"}, {"collection": "stage-skeleton"},
                        {"collection": "../escape"}, {"state": "../state.json"}):
            self.assertEqual(self.post(dict(body, **changes))[0], 400)
        self.assertFalse((self.root / "specs/.pipeline-state/itinerary-research-checks.json").exists())

    def test_provider_records_are_not_static_browser_files(self):
        for relative in ("itinerary-research-provider.json", "itinerary-research-assessments.json", "research-inputs/claim.md"):
            path = self.root / "specs/.pipeline-state" / relative
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("private fixture", encoding="utf-8")
            with self.assertRaises(HTTPError) as error:
                urlopen(self.base + "/specs/.pipeline-state/" + relative, timeout=10)
            self.assertEqual(error.exception.code, 404)


class ResearchProjectionTests(unittest.TestCase):
    setUp = _stage_fixture.StageViewsTests.setUp
    tearDown = _stage_fixture.StageViewsTests.tearDown
    citation = _stage_fixture.StageViewsTests.citation
    save = _stage_fixture.StageViewsTests.save
    stamp = _stage_fixture.StageViewsTests.stamp
    load = _stage_fixture.StageViewsTests.load
    def test_projection_only_on_opted_in_research_findings(self):
        view = {"view_id": "research", "title": "Research", "question": "What is established?",
                "perspective": "research", "notation": "research.network", "why_this_notation": "Record a claim",
                "elements": [{"id": "claim", "kind": "finding", "label": "API calls store.", "status": "recorded",
                              "evidence": [self.citation()]}],
                "edges": []}
        self.stamp(view)
        with patch.object(research_checks, "load_assessments", return_value={"claim": {"status": "review", "label": "Needs review"}}) as load:
            group = self.load()
            self.assertFalse(group["research_checks"]["enabled"])
            self.assertNotIn("assessment", group["views"][0]["spec"]["elements"][0])
            load.assert_not_called()
            research_checks.set_enabled(self.root, "stage-architecture", True)
            group = self.load()
            self.assertEqual(group["views"][0]["spec"]["elements"][0]["assessment"]["status"], "review")
            load.assert_called_once()
            self.source.write_text("changed source\n", encoding="utf-8")
            group = self.load()
            self.assertFalse(group["views"][0]["valid"])
            load.assert_called_once()

    def test_authored_assessment_is_not_a_checker_result(self):
        view = {"view_id": "research", "title": "Research", "question": "What is established?",
                "perspective": "research", "notation": "research.network", "why_this_notation": "Record a claim",
                "elements": [{"id": "claim", "kind": "finding", "label": "API calls store.", "status": "recorded",
                              "evidence": [self.citation()]}], "edges": []}
        view = self.stamp(view)
        view["elements"][0]["assessment"] = {"status": "pass", "label": "invented"}
        self.save(view)
        group = self.load()
        self.assertFalse(group["views"][0]["valid"])
        self.assertNotIn("spec", group["views"][0])

if __name__ == "__main__":
    unittest.main()

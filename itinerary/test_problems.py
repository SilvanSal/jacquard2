"""Problem records, their saved views, the state/model listing and the investigate verb through the bridge."""
from __future__ import annotations

import functools
import importlib.util
import json
import os
import shutil
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import actions
import problems
import serve

HERE = Path(__file__).resolve().parent
DEMO_PROBLEM = "items-saved-without-best-before"


def load_build_state():
    spec = importlib.util.spec_from_file_location("itinerary_build_state_problems_test", HERE / "build-state.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class ProblemRecordTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / "project"
        self.root.mkdir()

    def tearDown(self):
        self.temp.cleanup()

    def test_create_update_resolve_reopen_with_revisions(self):
        item = problems.create_problem(self.root, "  Invoices   1 cent off ", "Seen on EUR invoices", ["file:a.py", "file:a.py"])
        self.assertRegex(item["id"], r"^invoices-1-cent-off-[0-9a-f]{6}$")
        self.assertEqual(item["title"], "Invoices 1 cent off")
        self.assertEqual(item["elements"], ["file:a.py"])
        self.assertEqual(item["status"], "open")
        path = self.root / "specs" / "problems" / item["id"] / "problem.json"
        saved = json.loads(path.read_text(encoding="utf-8"))
        self.assertNotIn("revision", saved, "the revision is derived, not stored")
        self.assertTrue((path.parent / "views").is_dir())
        updated = problems.update_problem(self.root, item["id"], item["revision"], description="Also GBP")
        self.assertEqual(updated["description"], "Also GBP")
        self.assertNotEqual(updated["revision"], item["revision"])
        with self.assertRaises(problems.ProblemConflict):
            problems.resolve_problem(self.root, item["id"], item["revision"])
        resolved = problems.resolve_problem(self.root, item["id"], updated["revision"])
        self.assertEqual(resolved["status"], "resolved")
        reopened = problems.reopen_problem(self.root, item["id"], resolved["revision"])
        self.assertEqual(reopened["status"], "open")
        self.assertEqual([p["id"] for p in problems.list_problems(self.root)], [item["id"]])

    def test_invalid_input_is_rejected(self):
        for title in ("", "   ", "x" * (problems.MAX_TITLE + 1), "a\x00b", None, 3):
            with self.assertRaises(problems.ProblemError):
                problems.create_problem(self.root, title)
        with self.assertRaises(problems.ProblemError):
            problems.create_problem(self.root, "ok", "d" * (problems.MAX_DESCRIPTION + 1))
        for elements in ("file:a", [1], [""], ["x" * 301], ["e"] * 41):
            with self.assertRaises(problems.ProblemError):
                problems.create_problem(self.root, "ok", "", elements)
        item = problems.create_problem(self.root, "ok")
        with self.assertRaises(problems.ProblemError):
            problems.set_status(self.root, item["id"], "done", item["revision"])
        with self.assertRaises(problems.ProblemError):
            problems.resolve_problem(self.root, item["id"], "not-a-hash")
        with self.assertRaises(problems.ProblemError):
            problems.update_problem(self.root, item["id"], item["revision"])
        with self.assertRaises(problems.ProblemError):
            problems.mark_investigation(self.root, item["id"], "../../x")

    def test_ids_are_confined_to_the_problem_folder(self):
        for bad in ("../x", "..", "a/b", "a\\b", "A", "-a", "a-", "", "x" * 70, "c:", None):
            with self.assertRaises(problems.ProblemError):
                problems.problem_dir(self.root, bad)
            with self.assertRaises(problems.ProblemError):
                problems.read_problem(self.root, bad)
        with self.assertRaisesRegex(problems.ProblemError, "not found"):
            problems.resolve_problem(self.root, "missing-1", None)
        outside = Path(self.temp.name) / "outside"
        outside.mkdir()
        (self.root / "specs" / "problems").mkdir(parents=True)
        try:
            os.symlink(outside, self.root / "specs" / "problems" / "escape", target_is_directory=True)
        except (OSError, NotImplementedError):
            self.skipTest("symlinks are not available here")
        with self.assertRaisesRegex(problems.ProblemError, "leaves"):
            problems.problem_dir(self.root, "escape")
        self.assertEqual([p.get("error") is not None for p in problems.list_problems(self.root)], [True])

    def test_failed_write_leaves_the_old_record_intact(self):
        item = problems.create_problem(self.root, "Keep me")
        path = self.root / "specs" / "problems" / item["id"] / "problem.json"
        before = path.read_bytes()
        with patch.object(actions, "_atomic_rewrite", return_value=False):
            with self.assertRaises(OSError):
                problems.update_problem(self.root, item["id"], item["revision"], title="Changed")
        self.assertEqual(path.read_bytes(), before)
        self.assertEqual([p.name for p in path.parent.iterdir() if p.name.endswith(".tmp")], [])

    def test_concurrent_creates_and_updates_keep_complete_records(self):
        with ThreadPoolExecutor(max_workers=8) as pool:
            created = list(pool.map(lambda i: problems.create_problem(self.root, f"Problem {i}"), range(12)))
        listed = problems.list_problems(self.root)
        self.assertEqual({p["id"] for p in listed}, {p["id"] for p in created})
        target = created[0]
        with ThreadPoolExecutor(max_workers=6) as pool:
            list(pool.map(lambda i: problems.update_problem(self.root, target["id"], None, description=f"d{i}"), range(6)))
        final = problems.read_problem(self.root, target["id"])
        self.assertRegex(final["description"], r"^d\d$")

    def test_malformed_record_is_listed_with_an_error(self):
        folder = self.root / "specs" / "problems" / "broken-1"
        folder.mkdir(parents=True)
        (folder / "problem.json").write_text("{not json", encoding="utf-8")
        ok = problems.create_problem(self.root, "fine")
        listed = {p["id"]: p for p in problems.list_problems(self.root)}
        self.assertIn("error", listed["broken-1"])
        self.assertNotIn("error", listed[ok["id"]])

    def test_mark_investigation_records_the_action(self):
        item = problems.create_problem(self.root, "Investigate me")
        marked = problems.mark_investigation(self.root, item["id"], "act-20261010T000000-abcdef0123456789")
        self.assertEqual(marked["investigation"]["action_id"], "act-20261010T000000-abcdef0123456789")
        self.assertNotEqual(marked["revision"], item["revision"])


class ProblemViewsTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / "project"
        shutil.copytree(HERE / "demo", self.root)
        self.folder = self.root / "specs" / "problems" / DEMO_PROBLEM

    def tearDown(self):
        self.temp.cleanup()

    def test_demo_problem_views_validate_and_carry_only_referenced_facts(self):
        loaded = problems.load_views(self.root, DEMO_PROBLEM)
        self.assertEqual(loaded["errors"], [])
        self.assertEqual([(v["title"], v["notation_name"], v["valid"]) for v in loaded["views"]],
                         [("Item validation", "state machine", True), ("Saving an item", "sequence", True)])
        for view in loaded["views"]:
            self.assertEqual(view["errors"], [])
            self.assertIn("spec", view)
        catalog = json.loads((self.folder / "facts.json").read_text(encoding="utf-8"))["facts"]
        self.assertTrue(0 < len(loaded["facts"]) < len(catalog))
        self.assertTrue(all(set(f) == {"id", "kind", "path", "line", "snippet"} for f in loaded["facts"].values()))

    def test_invalid_and_single_view_specs_are_listed_with_errors_not_rendered(self):
        good = json.loads((self.folder / "views" / "saving-an-item.json").read_text(encoding="utf-8"))
        single = dict(good["views"][0], view_id="single", title="Single view")
        (self.folder / "views" / "single.json").write_text(json.dumps(single), encoding="utf-8")
        bad = dict(good["views"][0], view_id="bad")
        bad["edges"] = [dict(bad["edges"][0], evidence=[])] + bad["edges"][1:]
        (self.folder / "views" / "zz-bad.json").write_text(json.dumps(bad), encoding="utf-8")
        (self.folder / "views" / "zz-broken.json").write_text('{"a": 1, "a": 2}', encoding="utf-8")
        views = {v["view_id"] or v["file"].rsplit("/", 1)[-1]: v for v in problems.load_views(self.root, DEMO_PROBLEM)["views"]}
        self.assertTrue(views["single"]["valid"])
        self.assertEqual(views["single"]["title"], "Single view")
        self.assertFalse(views["bad"]["valid"])
        self.assertNotIn("spec", views["bad"])
        self.assertTrue(any("evidence" in e for e in views["bad"]["errors"]))
        broken = views["zz-broken.json"]
        self.assertFalse(broken["valid"])
        self.assertIn("duplicate", broken["errors"][0])

    def test_unknown_fact_reference_is_invalid_when_a_catalog_exists(self):
        spec = json.loads((self.folder / "views" / "item-validation.json").read_text(encoding="utf-8"))
        spec["views"][0]["elements"][0]["evidence"] = ["py-function-000000000000"]
        (self.folder / "views" / "item-validation.json").write_text(json.dumps(spec), encoding="utf-8")
        view = next(v for v in problems.load_views(self.root, DEMO_PROBLEM)["views"] if v["view_id"] == "item-validation")
        self.assertFalse(view["valid"])
        self.assertTrue(any("unknown fact id" in e for e in view["errors"]))

    def test_full_composer_keeps_valid_sibling_views_and_reports_scoped_errors(self):
        original = json.loads((self.folder / "views" / "saving-an-item.json").read_text(encoding="utf-8"))
        good = original["views"][0]
        bad = json.loads(json.dumps(good))
        bad["view_id"] = "broken-sibling"
        bad["edges"][0]["evidence"] = []
        original["views"] = [bad, good]
        (self.folder / "views" / "composer.json").write_text(json.dumps(original), encoding="utf-8")
        loaded = problems.load_views(self.root, DEMO_PROBLEM)
        siblings = {v["view_id"]: v for v in loaded["views"] if v["file"].endswith("composer.json")}
        self.assertFalse(siblings["broken-sibling"]["valid"])
        self.assertTrue(any(e.startswith("views[0]") for e in siblings["broken-sibling"]["errors"]))
        self.assertTrue(siblings[good["view_id"]]["valid"])
        self.assertIn("spec", siblings[good["view_id"]])

    def test_facts_catalog_symlink_must_stay_inside_problem_folder(self):
        outside = Path(self.temp.name) / "outside-facts.json"
        outside.write_text('{"facts": []}', encoding="utf-8")
        (self.folder / "facts.json").unlink()
        try:
            os.symlink(outside, self.folder / "facts.json")
        except (OSError, NotImplementedError):
            self.skipTest("symlink creation is unavailable")
        loaded = problems.load_views(self.root, DEMO_PROBLEM)
        self.assertTrue(any("facts.json: outside the problem folder" in e for e in loaded["errors"]))
        self.assertIsNone(loaded["facts_file"])
        self.assertTrue(all(not view["valid"] for view in loaded["views"]))

    def test_generic_view_folder_can_read_direct_artifacts_with_namespace(self):
        artifact = self.root / "specs" / "isolated-stage" / "views"
        artifact.mkdir(parents=True)
        spec = json.loads((self.folder / "views" / "saving-an-item.json").read_text(encoding="utf-8"))
        (artifact / "overview.json").write_text(json.dumps(spec), encoding="utf-8")
        shutil.copyfile(self.folder / "facts.json", artifact / "facts.json")
        loaded = problems.load_view_folder(self.root, artifact, "architecture", view_dir=artifact)
        self.assertEqual(len(loaded["views"]), 1)
        self.assertTrue(loaded["views"][0]["valid"])
        self.assertTrue(loaded["views"][0]["id"].startswith("view:architecture/"))
        outside = Path(self.temp.name) / "outside-views"
        outside.mkdir()
        escaped = problems.load_view_folder(self.root, artifact, "outside", view_dir=outside)
        self.assertEqual(escaped["views"], [])
        self.assertIn("views: outside the artifact folder", escaped["errors"])

    def test_build_state_lists_problems_and_adds_model_elements(self):
        bad = {"view_id": "broken", "question": "?", "notation": "uml.sequence", "why_this_notation": "x",
               "elements": [], "edges": []}
        (self.folder / "views" / "broken.json").write_text(json.dumps(bad), encoding="utf-8")
        build_state = load_build_state()
        clock = datetime(2026, 10, 9, tzinfo=timezone.utc).timestamp()
        data = build_state.build(self.root, Path(self.temp.name) / "state.json", clock=clock)
        # the demo may hold problems people created while testing; this one is the bundled example
        problem = next(p for p in data["problems"] if p["id"] == DEMO_PROBLEM)
        self.assertEqual(problem["file"], f"specs/problems/{DEMO_PROBLEM}/problem.json")
        validity = {v["view_id"]: v["valid"] for v in problem["views"]}
        self.assertEqual(validity, {"broken": False, "item-validation": True, "saving-an-item": True})
        broken = next(v for v in problem["views"] if v["view_id"] == "broken")
        self.assertNotIn("spec", broken)
        self.assertTrue(broken["errors"])
        model = data["model"]
        self.assertEqual(build_state.validate_model(model, ["code", "links", "sources", "trace"]), [])
        by_id = {e["id"]: e for e in model["elements"]}
        self.assertEqual(by_id["problem:" + DEMO_PROBLEM]["kind"], "problem")
        self.assertEqual(by_id[f"view:{DEMO_PROBLEM}/saving-an-item"]["parent"], "problem:" + DEMO_PROBLEM)
        contains = [r for r in model["relations"] if r["from"] == "problem:" + DEMO_PROBLEM]
        self.assertEqual(len(contains), 3)
        self.assertTrue(all(r["type"] == "contains" and r["evidence"][0]["path"].startswith(f"specs/problems/{DEMO_PROBLEM}/views/")
                            for r in contains))
        self.assertFalse(any(e["kind"] == "file" and e["path"].startswith("specs/problems/") for e in model["elements"]))
        self.assertFalse(any(f.startswith("specs/problems") for f in data["folders"]))


class InvestigatePreambleTests(unittest.TestCase):
    """The fixed task: instructions, validator command and the model-id allow-list for `brief_basket`."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / "project"
        (self.root / "src").mkdir(parents=True)
        self.problem = problems.create_problem(self.root, "Expired items stay listed", "They never leave",
                                               ["decision:A-02", "file:src/expiry.py"])
        ev = [{"path": "specs/x.md", "line": 3, "snippet": "x"}]
        els = ["decision:A-02", "decision:REQ-03", "criterion:E-03.1", "file:src/expiry.py", "file:specs/far.md",
               "problem:" + self.problem["id"]]
        self.state = {"model": {"elements": [{"id": i, "kind": i.split(":")[0], "label": i} for i in els],
                                "relations": [
            {"from": "criterion:E-03.1", "to": "decision:A-02", "type": "trace", "evidence": ev},
            {"from": "file:src/expiry.py", "to": "decision:REQ-03", "type": "code", "evidence": ev},
            {"from": "file:specs/far.md", "to": "criterion:E-03.1", "type": "trace", "evidence": ev},   # two hops away
            {"from": "decision:A-02", "to": "decision:GHOST", "type": "trace", "evidence": ev},       # not in the model
        ], "index": {"by_path": {}}}}

    def tearDown(self):
        self.temp.cleanup()

    def test_allow_list_is_the_whole_model_with_the_selection_first(self):
        ids = problems.allowed_basket_ids(self.problem, self.root, self.state)
        self.assertEqual(ids[:3], ["problem:" + self.problem["id"], "decision:A-02", "file:src/expiry.py"])
        # the selection points; it does not fence: two hops away and unrelated ids are allowed too
        self.assertEqual(set(ids), {"problem:" + self.problem["id"], "decision:A-02", "file:src/expiry.py",
                                    "criterion:E-03.1", "decision:REQ-03", "file:specs/far.md"})
        self.assertNotIn("decision:GHOST", ids)
        self.assertEqual(len(ids), len(set(ids)))
        # without a model: the recorded selection only
        self.assertEqual(problems.allowed_basket_ids(self.problem, self.root, None),
                         ["problem:" + self.problem["id"], "decision:A-02", "file:src/expiry.py"])

    def test_allow_list_is_found_beside_the_project_and_not_capped(self):
        (self.root / "state.json").write_text(json.dumps(self.state), encoding="utf-8")
        self.assertIn("decision:REQ-03", problems.allowed_basket_ids(self.problem, self.root))
        many = dict(self.state, model=dict(self.state["model"], elements=self.state["model"]["elements"] + [
            {"id": f"decision:N{i}", "kind": "decision", "label": "n"} for i in range(80)],
            relations=[{"from": "decision:A-02", "to": f"decision:N{i}", "type": "trace",
                        "evidence": [{"path": "a", "line": 1, "snippet": "s"}]} for i in range(80)]))
        self.assertEqual(len(problems.allowed_basket_ids(self.problem, self.root, many)), 6 + 80)

    def test_preamble_carries_the_validator_flags_and_the_dry_run_lessons(self):
        (self.root / "state.json").write_text(json.dumps(self.state), encoding="utf-8")
        text = problems.investigate_preamble(self.problem, self.root, self.root, self.state)
        self.assertIn("views/viewspec.py", text)
        self.assertIn('--facts "specs/problems/', text)
        self.assertIn('--allow-model "state.json"', text)
        self.assertNotIn("--allow-ids", text)
        self.assertIn("any id in the itinerary model", text)
        self.assertIn("`decision:A-02`, `file:src/expiry.py` as what this is about", text)
        self.assertIn("starting point, not a boundary", text)
        self.assertIn("read anything in the repository (read-only)", text)
        self.assertIn("`views[i]`", text)
        self.assertIn("`<file>: valid`", text)
        self.assertIn("prefer a fact id from `facts.json` wherever one exists", text)
        self.assertIn("contradicts the problem statement", text)
        self.assertIn("Every `likely_missing` item needs evidence", text)
        self.assertIn('facts/extract.py" "', text)
        self.assertIn('--out "specs/problems/', text)
        self.assertIn('viewspec.py" "specs/problems/', text)
        self.assertNotIn("python_facts.py", text)
        self.assertNotIn("<code folders>", text)

    def test_external_project_uses_installed_tools_and_cached_model_from_its_own_directory(self):
        cached_model=self.root.parent/'grex cache'/'state.json'
        text=problems.investigate_preamble(self.problem,self.root,self.root,self.state,model_path=cached_model)
        tools=problems.HERE.resolve().as_posix()
        self.assertIn(f'"{tools}/facts/extract.py"',text)
        self.assertIn(f'`{tools}/prompts/view-composer.md`',text)
        self.assertIn(f'--allow-model "{cached_model.resolve().as_posix()}"',text)
        self.assertNotIn('--allow-ids',text)

    def test_preamble_validator_command_accepts_a_basket_naming_neighbours(self):
        import subprocess
        import sys
        folder = problems.problem_dir(self.root, self.problem["id"])
        spec = {"problem": "p", "hypotheses": ["h"], "brief_basket": ["file:src/expiry.py", "decision:REQ-03", "criterion:E-03.1"],
                "likely_missing": [], "views": [{"view_id": "v1", "question": "q?", "notation": "uml.activity", "why_this_notation": "steps matter", "elements": [
                    {"id": "a", "kind": "action", "label": "a", "model_ref": "file:src/expiry.py",
                     "evidence": [{"path": "src/expiry.py", "line": 2, "snippet": "x"}]}], "edges": []}]}
        (folder / "views" / "composer.json").write_text(json.dumps(spec), encoding="utf-8")
        ids = ",".join(problems.allowed_basket_ids(self.problem, self.root, self.state))
        script = HERE / "views" / "viewspec.py"
        glob_arg = str(folder / "views" / "*.json")
        strict = subprocess.run([sys.executable, str(script), glob_arg], capture_output=True, text=True)
        self.assertEqual(strict.returncode, 1)
        self.assertIn("decision:REQ-03", strict.stderr)
        allowed = subprocess.run([sys.executable, str(script), glob_arg, "--allow-ids", ids], capture_output=True, text=True)
        self.assertEqual(allowed.returncode, 0, allowed.stderr)
        self.assertIn("composer.json: valid", allowed.stdout)
        # --allow-model: any id of the built model, as the preamble's command passes it
        (self.root / "state.json").write_text(json.dumps(self.state), encoding="utf-8")
        whole = subprocess.run([sys.executable, str(script), glob_arg, "--allow-model", str(self.root / "state.json")],
                               capture_output=True, text=True)
        self.assertEqual(whole.returncode, 0, whole.stderr)
        self.assertIn("composer.json: valid", whole.stdout)

    def test_preamble_without_marked_elements_starts_from_the_text(self):
        bare = problems.create_problem(self.root, "Something is slow", "No idea where", [])
        text = problems.investigate_preamble(bare, self.root, self.root, None)
        self.assertIn("The person marked no elements; start from the problem text.", text)
        self.assertIn("starting point, not a boundary", text)
        self.assertIn(f'--allow-ids "problem:{bare["id"]}"', text)


class ProblemServerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / "project root"
        (self.root / "specs").mkdir(parents=True)
        (self.root / "specs" / "decision.md").write_text("# Decision\nline\n", encoding="utf-8")
        self.inbox = self.root / "specs" / ".pipeline-state" / "inbox.jsonl"
        self.problem = problems.create_problem(self.root, "Orders stuck in pending", "Since Tuesday", ["decision:D-01"])
        pid = self.problem["id"]
        self.state = {"model": {"elements": [
            {"id": "decision:D-01", "kind": "decision", "label": "Choose a path", "state": None,
             "defined_at": {"path": "specs/decision.md", "line": 1}, "facts": []},
            {"id": "problem:" + pid, "kind": "problem", "label": "Orders stuck in pending", "state": None,
             "path": f"specs/problems/{pid}/problem.json", "facts": []}],
            "relations": [], "index": {"by_path": {}}}}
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
            with urlopen(req, timeout=10) as response:
                return response.status, json.loads(response.read())
        except HTTPError as exc:
            return exc.code, json.loads(exc.read())

    def test_problem_route_guards(self):
        body = {"operation": "create", "title": "x"}
        self.assertEqual(self.request("/__problems", body, token=None)[0], 403)
        self.assertEqual(self.request("/__problems", body, token="wrong")[0], 403)
        self.assertEqual(self.request("/__problems", body, host="evil.example")[0], 403)
        self.assertEqual(self.request("/__problems", body, origin="http://evil.example")[0], 403)
        self.assertEqual(self.request("/__problems", body, content_type="text/plain")[0], 415)
        self.assertEqual(self.request("/__problems", {"operation": "create", "title": "x" * 40000})[0], 413)
        self.assertEqual(self.request("/__problems", {"operation": "delete"})[0], 400)
        self.assertEqual(self.request("/__problems", {"operation": "create", "title": "x", "state": "../x.json"})[0], 400)
        self.assertEqual(len(problems.list_problems(self.root)), 1)

    def test_create_validates_elements_and_resolve_uses_revision(self):
        status, payload = self.request("/__problems", {"operation": "create", "title": "New", "elements": ["file:nope"]})
        self.assertEqual(status, 400, payload)
        status, payload = self.request("/__problems", {"operation": "create", "title": "New one", "description": "d",
                                                       "elements": ["decision:D-01"]})
        self.assertEqual(status, 200, payload)
        created = payload["problem"]
        self.assertEqual(created["elements"], ["decision:D-01"])
        status, payload = self.request("/__problems", {"operation": "resolve", "id": created["id"], "revision": "0" * 64})
        self.assertEqual(status, 409, payload)
        status, payload = self.request("/__problems", {"operation": "resolve", "id": created["id"], "revision": created["revision"]})
        self.assertEqual((status, payload["problem"]["status"]), (200, "resolved"))
        status, payload = self.request("/__problems", {"operation": "reopen", "id": "../../etc", "revision": None})
        self.assertEqual(status, 400, payload)
        status, payload = self.request("/__problems", {"operation": "list"})
        self.assertEqual({p["id"] for p in payload["problems"]}, {created["id"], self.problem["id"]})

    def test_investigate_goes_through_the_reviewed_bridge(self):
        body = {"verb": "investigate", "problem": self.problem["id"], "state": "itinerary/state.json"}
        status, preview = self.request("/__action", dict(body, preview=True))
        self.assertEqual(status, 200, preview)
        self.assertFalse(self.inbox.exists(), "a preview queues nothing")
        context = preview["context_md"]
        self.assertIn("From the itinerary map — Investigate", context)
        self.assertIn("prompts/view-composer.md", context)
        self.assertIn("facts/extract.py", context)
        self.assertIn("views/viewspec.py", context)
        self.assertIn(f"specs/problems/{self.problem['id']}/views", context)
        self.assertIn("Do not change code", context)
        self.assertIn("Since Tuesday", context)
        self.assertIn("problem:" + self.problem["id"], context)
        status, queued = self.request("/__action", dict(body, preview_hash=preview["delivery_hash"],
                                                        source_fingerprint=preview["source_fingerprint"]))
        self.assertEqual(status, 200, queued)
        self.assertTrue(queued["summary"].startswith("Investigate queued"))
        [entry] = [json.loads(line) for line in self.inbox.read_text(encoding="utf-8").splitlines()]
        self.assertEqual(entry["verb"], "investigate")
        self.assertEqual(entry["elements"], ["problem:" + self.problem["id"], "decision:D-01"])
        self.assertEqual(entry["delivery_hash"], preview["delivery_hash"])
        self.assertTrue(entry["preview_verified"])
        marked = problems.read_problem(self.root, self.problem["id"])
        self.assertEqual(marked["investigation"]["action_id"], entry["id"])

    def test_investigate_rejects_bad_requests(self):
        base = {"verb": "investigate", "state": "itinerary/state.json", "preview": True}
        self.assertEqual(self.request("/__action", dict(base, problem="missing-1"))[0], 404)
        self.assertEqual(self.request("/__action", dict(base, problem="../x"))[0], 400)
        self.assertEqual(self.request("/__action", dict(base, problem=self.problem["id"], elements=["decision:D-01"]))[0], 400)
        self.assertEqual(self.request("/__action", dict(base, problem=self.problem["id"], proposal="p"))[0], 400)
        status, payload = self.request("/__action", dict(base, problem=self.problem["id"], preview=False,
                                                         preview_hash="0" * 64, source_fingerprint="0" * 64))
        self.assertEqual(status, 409, payload)
        self.assertFalse(self.inbox.exists())


if __name__ == "__main__":
    unittest.main()

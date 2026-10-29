"""Selected-project isolation, deterministic opening, and local request boundaries."""
import functools
import json
import subprocess
import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from http.server import ThreadingHTTPServer

import projects
import serve


class ProjectEntryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.base = Path(self.temp.name)
        self.a = self.base / "Software with spaces"
        self.b = self.base / "Other software"
        for folder in (self.a, self.b):
            folder.mkdir()
        (self.a / "model.py").write_text('raise RuntimeError("MUST NOT EXECUTE")\nclass Item: pass\n', encoding="utf-8")
        (self.b / "model.py").write_text('class Invoice: pass\n', encoding="utf-8")
        (self.a / ".env").write_text("SECRET=do-not-serve", encoding="utf-8")
        (self.a / "index.html").write_text('<script>mustNotExecute()</script>', encoding="utf-8")
        self.old = serve.PROJECTS, serve.TARGETS, serve.STATE_FILES, serve.TOKEN, dict(serve._last)
        serve.PROJECTS = projects.Store(self.base / "cache")
        serve.TARGETS = {"itinerary/state.json": serve.ROOT}
        serve.STATE_FILES = {}
        serve.TOKEN = "project-test-token"
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(serve.Handler, directory=str(serve.ROOT)))
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"

    def tearDown(self):
        self.server.shutdown(); self.server.server_close(); self.thread.join()
        serve.PROJECTS, serve.TARGETS, serve.STATE_FILES, serve.TOKEN, previous = self.old
        serve._last.clear(); serve._last.update(previous)
        self.temp.cleanup()

    def post(self, body, token="project-test-token", origin=None):
        headers = {"Content-Type": "application/json", "X-Itinerary-Token": token}
        if origin:
            headers["Origin"] = origin
        req = Request(self.url + "/__projects", json.dumps(body).encode(), headers)
        try:
            with urlopen(req, timeout=20) as response:
                return response.status, json.load(response)
        except HTTPError as error:
            return error.code, json.load(error)

    def test_open_is_read_only_and_caches_analysis_outside_selected_folder(self):
        original = sorted(p.relative_to(self.a).as_posix() for p in self.a.rglob("*"))
        code, result = self.post({"operation": "open", "path": str(self.a)})
        self.assertEqual(code, 200, result)
        with urlopen(self.url + "/itinerary/" + result["state"]) as response:
            state = json.load(response)
        self.assertEqual(state["mode"], "plain")
        self.assertEqual(state["root"], f"/__project_files/{result['project']['id']}/")
        self.assertEqual(sorted(p.relative_to(self.a).as_posix() for p in self.a.rglob("*")), original)
        self.assertTrue(serve.PROJECTS.state_path(result["project"]).is_file())
        self.assertEqual(state["structure"]["stats"]["files"], 2)

    def test_two_projects_have_independent_source_routes_and_targets(self):
        _, a = self.post({"operation": "open", "path": str(self.a)})
        _, b = self.post({"operation": "open", "path": str(self.b)})
        for result, expected in ((a, "Item"), (b, "Invoice")):
            prefix = f"/__project_files/{result['project']['id']}/"
            with urlopen(self.url + prefix + "model.py") as response:
                self.assertIn(expected, response.read().decode())
            for path in (".env", "../Other%20software/model.py", "/etc/passwd"):
                with self.assertRaises(HTTPError):
                    urlopen(self.url + prefix + path)
        self.assertNotEqual(a["state"], b["state"])
        with urlopen(self.url + f"/__project_files/{a['project']['id']}/index.html") as response:
            self.assertEqual(response.headers.get_content_type(), "text/plain")
            self.assertEqual(response.headers["X-Content-Type-Options"], "nosniff")

    def test_registry_survives_restart_and_reopening_does_not_duplicate_recent(self):
        self.post({"operation": "open", "path": str(self.a)})
        self.post({"operation": "open", "path": str(self.a)})
        fresh = projects.Store(self.base / "cache")
        self.assertEqual(len(fresh.records()), 1)
        self.assertEqual(fresh.records()[0]["path"], str(self.a.resolve()))

    def test_paths_tokens_and_origins_are_checked_before_open_or_picker(self):
        for path in ("relative/folder", str(self.a / "model.py"), str(self.base / "missing"), self.a.anchor):
            code, _ = self.post({"operation": "open", "path": path})
            self.assertEqual(code, 400)
        with patch.object(projects, "pick_folder") as picker:
            self.assertEqual(self.post({"operation": "pick"}, token="wrong")[0], 403)
            self.assertEqual(self.post({"operation": "pick"}, origin="https://other.example")[0], 403)
            picker.assert_not_called()

    def test_picker_returns_selection_or_cancellation_without_opening_or_registering_a_project(self):
        for selection in (None, str(self.b)):
            with self.subTest(selection=selection), patch.object(projects, "pick_folder", return_value=selection) as picker:
                code, result = self.post({"operation": "pick", "initial": str(self.a)})
                self.assertEqual(code, 200, result)
                self.assertEqual(result["path"], selection)
                self.assertEqual(result["cancelled"], selection is None)
                picker.assert_called_once_with(str(self.a))
                self.assertFalse(serve._picker_lock.locked(), "the next picker must work after cancellation or selection")
        self.assertEqual(serve.PROJECTS.records(), [], "selection alone must not start a scan or register a project")

    def test_picker_failure_releases_lock_and_an_already_open_picker_cannot_be_duplicated(self):
        with patch.object(projects, "pick_folder", side_effect=projects.ProjectError("Picker unavailable")):
            code, result = self.post({"operation": "pick"})
            self.assertEqual(code, 400)
            self.assertEqual(result["error"], "Picker unavailable")
        self.assertFalse(serve._picker_lock.locked())
        self.assertTrue(serve._picker_lock.acquire(blocking=False))
        try:
            with patch.object(projects, "pick_folder") as picker:
                code, result = self.post({"operation": "pick"})
                self.assertEqual(code, 400)
                self.assertIn("already open", result["error"])
                picker.assert_not_called()
        finally:
            serve._picker_lock.release()

    def test_reveal_is_confined_to_the_requested_project(self):
        _, result = self.post({"operation": "open", "path": str(self.a)})
        def reveal(path):
            request = Request(self.url + "/__open", json.dumps({"state": result["state"], "path": str(path), "action": "reveal"}).encode(),
                              {"Content-Type": "application/json", "X-Itinerary-Token": serve.TOKEN})
            return urlopen(request)
        with patch.object(serve, "launch") as launch:
            with reveal(self.a / "model.py") as response:
                self.assertEqual(response.status, 200)
            launch.assert_called_once()
            with self.assertRaises(HTTPError) as error:
                reveal(self.b / "model.py")
            self.assertEqual(error.exception.code, 403)

    def test_new_workspace_has_no_completed_stages_and_never_overwrites_existing_folder(self):
        target = self.base / "New project"
        code, result = self.post({"operation": "create", "path": str(target), "idea": "A calendar for our workshop."})
        self.assertEqual(code, 200, result)
        self.assertEqual((target / "input/idea.md").read_text(encoding="utf-8").strip(), "A calendar for our workshop.")
        self.assertIn("00-START-HERE.md", (target / "CLAUDE.md").read_text(encoding="utf-8"))
        with urlopen(self.url + "/itinerary/" + result["state"]) as response:
            state = json.load(response)
        self.assertEqual(state["mode"], "jacquard")
        self.assertFalse(any(s.get("status") == "done" for s in state["stages"].values()))
        self.assertFalse(any(s.get("status") in ("current", "blocked") for s in state["stages"].values()))
        self.assertIsNone(state["current"]["stage"])
        self.assertFalse((target / "specs/constitution.md").exists())
        code, _ = self.post({"operation": "create", "path": str(target), "idea": "Replace it"})
        self.assertEqual(code, 400)
        self.assertIn("calendar", (target / "input/idea.md").read_text(encoding="utf-8"))

    def test_ai_check_reports_auth_and_handoff_separately_without_starting_work(self):
        _, result = self.post({"operation": "open", "path": str(self.a)})
        with patch.object(serve.loop_runner, "auth", return_value=("claude", {})) as auth, patch.object(Path, "home", return_value=self.base / "isolated user"):
            code, status = self.post({"operation": "ai-status", "state": result["state"]})
            self.assertEqual(code, 200)
            self.assertIn("subscription login verified", status["message"])
            self.assertFalse(status["inbox_hook"])
            auth.assert_called_once_with(self.a)
        self.assertFalse((self.a / "specs").exists())

    def test_investigation_preview_uses_tools_and_cached_model_resolvable_from_selected_project(self):
        _, opened=self.post({"operation":"open","path":str(self.a)})
        def request(route,body):
            req=Request(self.url+route,json.dumps(body).encode(),{"Content-Type":"application/json","X-Itinerary-Token":serve.TOKEN})
            with urlopen(req,timeout=20) as response:
                return json.load(response)
        problem=request('/__problems',{'operation':'create','state':opened['state'],'title':'QA type links','elements':[]})['problem']
        preview=request('/__action',{'verb':'investigate','problem':problem['id'],'state':opened['state'],'preview':True})
        context=preview['context_md']
        tools=serve.HERE.resolve().as_posix()
        self.assertIn(f'"{tools}/facts/extract.py" "."',context)
        self.assertIn(f'`{tools}/prompts/view-composer.md`',context)
        model=serve.PROJECTS.state_path(opened['project'])
        self.assertTrue(model.is_file())
        self.assertIn(f'--allow-model "{model.resolve().as_posix()}"',context)
        self.assertNotIn('--allow-ids',context)
        self.assertFalse((self.a/'specs/.pipeline-state/inbox.jsonl').exists(),'preview must not queue agent work')


@unittest.skipUnless(projects.sys.platform == "win32", "native picker launches only on Windows")
class NativePickerTests(unittest.TestCase):
    def test_modern_picker_passes_initial_path_as_data_and_decodes_unicode_selection(self):
        with tempfile.TemporaryDirectory() as directory:
            initial = Path(directory) / "literal $(value) 'quoted'"
            initial.mkdir()
            selected = str(Path(directory) / "München software")
            completed = SimpleNamespace(returncode=0, stdout=("\ufeff" + selected).encode("utf-8"))
            with patch.object(projects.subprocess, "run", return_value=completed) as run:
                self.assertEqual(projects.pick_folder(str(initial)), selected)
            command = run.call_args.args[0]
            options = run.call_args.kwargs
            self.assertIn("-STA", command)
            script = command[-1]
            self.assertIn("Microsoft.Win32.OpenFolderDialog", script)
            self.assertNotIn("FolderBrowserDialog", script)
            self.assertNotIn(str(initial), script, "user paths must never become PowerShell source")
            self.assertEqual(options["env"]["GREX_PICKER_INITIAL"], str(initial.resolve()))
            self.assertTrue(options["creationflags"] & subprocess.CREATE_NO_WINDOW)

    def test_cancelled_picker_ignores_missing_or_inherited_initial_directory(self):
        completed = SimpleNamespace(returncode=0, stdout=b"")
        with patch.dict(projects.os.environ, {"GREX_PICKER_INITIAL": "inherited-untrusted-path"}), \
             patch.object(projects.subprocess, "run", return_value=completed) as run:
            self.assertIsNone(projects.pick_folder("relative/not-a-folder"))
        self.assertNotIn("GREX_PICKER_INITIAL", run.call_args.kwargs["env"])

    def test_native_picker_errors_offer_the_path_entry_fallback(self):
        for failure in (SimpleNamespace(returncode=1, stdout=b""), OSError("cannot launch"),
                        subprocess.TimeoutExpired("picker", 180)):
            with self.subTest(failure=type(failure).__name__):
                options = {"side_effect": failure} if isinstance(failure, Exception) else {"return_value": failure}
                with patch.object(projects.subprocess, "run", **options):
                    with self.assertRaisesRegex(projects.ProjectError, "Enter the folder path instead"):
                        projects.pick_folder()


if __name__ == "__main__":
    unittest.main()

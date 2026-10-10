"""Local integration rehearsal; no provider calls or live project mutations.

The consumer here is the test runner, not Claude. Human gates remain outside this
rehearsal. It checks the complete reviewed transport and refresh boundary.
"""
import functools
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.request import Request, urlopen

import actions
import intent
import problems
import serve
import stage_views

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("workflow_builder", HERE / "build-state.py")
builder = importlib.util.module_from_spec(spec)
spec.loader.exec_module(builder)


class WorkflowTests(unittest.TestCase):
    def test_investigation_brief_reviewed_change_and_refreshed_design(self):
        with tempfile.TemporaryDirectory(prefix="itinerary-workflow-") as directory:
            project = Path(directory) / "demo with spaces"
            shutil.copytree(HERE / "demo", project,
                            ignore=shutil.ignore_patterns("state.json", "inbox.jsonl*", "actions"))
            inbox = Path(directory) / "inbox.jsonl"
            saved = serve.TARGETS, serve.INBOX_OVERRIDE, serve.TOKEN, serve.Handler._load_model_state
            rebuild = lambda: builder.build(project, project / "state.json")
            serve.TARGETS = {"itinerary/demo/state.json": project}
            serve.INBOX_OVERRIDE, serve.TOKEN = inbox, "workflow-token"
            serve.Handler._load_model_state = lambda handler, rel, force=False: rebuild()
            server = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(serve.Handler, directory=str(HERE.parent)))
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                def post(route, body):
                    body = dict(body, state="demo/state.json")
                    request = Request(f"http://127.0.0.1:{server.server_address[1]}" + route,
                                      data=json.dumps(body).encode(), method="POST",
                                      headers={"Content-Type": "application/json", "X-Itinerary-Token": "workflow-token"})
                    with urlopen(request, timeout=20) as response:
                        return json.loads(response.read())

                def reviewed_send(body):
                    preview = post("/__action", dict(body, preview=True))
                    self.assertEqual(actions.pending_count(inbox), 0)
                    fields = {"preview_hash": preview["delivery_hash"], "source_fingerprint": preview["source_fingerprint"]}
                    if body["verb"] == "change":
                        fields["base_hash"] = preview["change"]["target_hash"]
                    queued = post("/__action", dict(body, **fields))
                    entry = next(row for _, row in actions._read_entries(inbox) if row and row["id"] == queued["id"])
                    packet = actions.deliver(inbox)["hookSpecificOutput"]["additionalContext"]
                    self.assertIn(entry["delivery_md"], packet)
                    if entry["delivery_mode"] == "artifact":
                        self.assertEqual(Path(entry["artifact_path"]).read_text(encoding="utf-8"), entry["context_md"])
                    actions.acknowledge(inbox, entry["id"], entry["delivery_hash"], entry["context_hash"])
                    return preview, entry

                pid = "items-saved-without-best-before"
                preview, _ = reviewed_send({"verb": "investigate", "problem": pid})
                self.assertIn("contradicts the problem statement", preview["context_md"])
                self.assertIn("facts/extract.py", preview["context_md"])
                folder = project / "specs/problems" / pid
                extracted = subprocess.run([sys.executable, "-B", str(HERE / "facts/extract.py"), str(project),
                                            "--out", str(folder / "facts.json")], capture_output=True, text=True)
                self.assertEqual(extracted.returncode, 0, extracted.stderr)
                loaded = problems.load_views(project, pid)
                self.assertTrue(loaded["views"] and all(v["valid"] for v in loaded["views"]))
                # Exercise the demo's actual guard instead of assuming that the report describes a reproduced bug.
                guard = subprocess.run([sys.executable, "-B", "-c",
                    "from pantry.models import PantryItem\ntry:\n PantryItem('milk',1,None)\nexcept ValueError as e:\n print(e)\nelse:\n raise SystemExit('missing-date guard failed')"],
                    env=dict(os.environ, PYTHONPATH=str(project / "src")), capture_output=True, text=True)
                self.assertEqual(guard.returncode, 0, guard.stderr)
                self.assertIn("best_before is required", guard.stdout)
                reviewed_send({"verb": "brief", "elements": ["problem:" + pid, "decision:REQ-03"],
                    "text": "The recorded missing-date symptom contradicts the inspected guard. Check the real entry path.",
                    "proposal": "Keep the current validation; review the expired-items requirement separately."})

                source = project / "specs/pantry-tracker/requirements.md"
                line = next((i, text) for i, text in enumerate(source.read_text().splitlines(), 1) if "**REQ-03**" in text)
                path = project / "specs/pantry-tracker/views/design/expired-items.json"
                view = {"view_id": "expired-items", "question": "What should happen to expired items?", "perspective": "planned",
                        "basis": [], "notation": "uml.activity", "why_this_notation": "One planned operation",
                        "elements": [{"id": "remove", "kind": "action", "label": "Tick thrown away to remove",
                            "evidence": [{"path": "specs/pantry-tracker/requirements.md", "line": line[0], "snippet": line[1]}]}],
                        "edges": []}
                path.write_text(json.dumps(view), encoding="utf-8")
                stage_views.stamp(project, path)
                state = rebuild()
                (target,) = intent.discover(state, project, ["decision:REQ-03"])
                preview, entry = reviewed_send({"verb": "change", "elements": ["decision:REQ-03"],
                    "target_id": target["target_id"], "replacement": "List expired items separately.",
                    "reason": "Disposable rehearsal of an explicitly reviewed intent edit."})
                self.assertTrue(intent.check_base(project, target["path"], entry["change"]["base_hash"])[0])
                # Apply only the reviewed fixture edit. This is not a simulated Claude gate decision.
                source.write_bytes(preview["change"]["after_text"].encode("utf-8"))
                refreshed = rebuild()
                self.assertEqual(intent.reconcile(refreshed, project, entry["change"])["target"]["status"], "applied")
                record = next(v for group in refreshed["design_views"] for v in group["views"] if v["view_id"] == "expired-items")
                self.assertFalse(record["valid"])
                self.assertNotIn("spec", record)
                new_line = source.read_text().splitlines()[line[0] - 1]
                view["elements"][0].update(label="List expired items separately",
                    evidence=[{"path": "specs/pantry-tracker/requirements.md", "line": line[0], "snippet": new_line}])
                path.write_text(json.dumps(view), encoding="utf-8")
                stage_views.stamp(project, path)
                record = next(v for group in rebuild()["design_views"] for v in group["views"] if v["view_id"] == "expired-items")
                self.assertTrue(record["valid"])
                self.assertEqual(record["spec"]["elements"][0]["label"], "List expired items separately")
            finally:
                server.shutdown()
                server.server_close()
                worker.join(timeout=3)
                serve.TARGETS, serve.INBOX_OVERRIDE, serve.TOKEN, serve.Handler._load_model_state = saved


if __name__ == "__main__":
    unittest.main()

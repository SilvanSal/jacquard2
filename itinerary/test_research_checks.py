"""Conservative research assessment projection and explicit offline Caramel export."""
import copy
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import research_checks as checks

HERE = Path(__file__).resolve().parent
CARAMEL = HERE.parents[1] / "caramel/project"


class ResearchChecksTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.view_file = "specs/research/views/topic.json"
        self.view = {"view_id": "topic", "notation": "research.network", "perspective": "research",
                     "elements": [{"id": "finding", "kind": "finding", "label": "Claim", "summary": "Exact claim."},
                                  {"id": "option", "kind": "option", "label": "Option"}]}
        self.write(self.view_file, self.view)
        self.inputs = []
        for name, role in (("claim.md", "claim"), ("binding.json", "binding"), ("policy.py", "policy")):
            path = "specs/.pipeline-state/research-inputs/" + name
            self.write(path, {"role": role})
            raw = checks.confined(self.root, path).read_bytes()
            self.inputs.append({"path": path, "role": role, "sha256": checks.hashlib.sha256(raw).hexdigest()})
        self.row = {"view_file": self.view_file, "view_id": "topic", "element_id": "finding",
                    "statement_sha256": checks.statement_sha256(self.view["elements"][0]),
                    "adapter_sha256": checks.adapter_sha256(),
                    "claim_id": "F-test", "claim_text": "Exact claim.", "eligible": True,
                    "failing_items": [], "validation_errors": [], "review_notes": ["Self-check"],
                    "checked_by": "author", "independent": False, "scope_exclusion": None,
                    "task": {}, "scope": {}, "conditions": "Free-text condition", "assumptions": [],
                    "checked_at": "2026-10-10T12:00:00Z", "provenance": {"provider": "caramel"},
                    "diagnostics": [], "inputs": self.inputs}
        self.save()

    def tearDown(self):
        self.temp.cleanup()

    def write(self, path, value):
        destination = checks.confined(self.root, path)
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_text(json.dumps(value), encoding="utf-8")

    def save(self, rows=None):
        self.write(checks.ASSESSMENTS, {"schema": 1, "results": rows if rows is not None else [self.row]})

    def load(self):
        return checks.load_assessments(self.root, self.view, self.view_file)

    def test_preferences_default_off_atomic_and_strict(self):
        self.assertEqual(checks.preferences(self.root), {})
        checks.set_enabled(self.root, "stage-research", True)
        self.assertEqual(checks.preferences(self.root), {"stage-research": True})
        checks.set_enabled(self.root, "stage-research", False)
        self.assertFalse(checks.preferences(self.root)["stage-research"])
        for invalid in ("../x", "stage-X", "research", "stage-a/../b", None):
            with self.assertRaises(ValueError):
                checks.set_enabled(self.root, invalid, True)
        with self.assertRaises(ValueError):
            checks.set_enabled(self.root, "stage-research", "true")

    def test_pass_keeps_self_review_and_applicability_unassessed(self):
        result = self.load()
        self.assertEqual(set(result), {"finding"})
        self.assertEqual(result["finding"]["status"], "pass")
        self.assertFalse(result["finding"]["independent"])
        self.assertEqual(result["finding"]["checked_by"], "author")
        self.assertEqual(result["finding"]["applicability"], "unassessed")
        self.assertEqual(result["finding"]["conditions"], ["Free-text condition"])

    def test_failures_override_stored_eligible(self):
        for key in ("failing_items", "validation_errors"):
            with self.subTest(key=key):
                self.row[key] = ["failure"]
                self.save()
                result = self.load()["finding"]
                self.assertEqual(result["status"], "review")
                self.assertFalse(result["eligible"])
                self.row[key] = []

    def test_scope_exclusion_keeps_separate_eligibility_axis(self):
        self.row["scope_exclusion"] = "Revision A differs from task B"
        self.save()
        result = self.load()["finding"]
        self.assertEqual(result["label"], "Outside selected scope")
        self.assertEqual(result["applicability"], "excluded")
        self.assertTrue(result["eligible"])

    def test_exact_statement_binding_and_finding_only(self):
        self.view["elements"][0]["summary"] += " "
        self.assertEqual(self.load()["finding"]["status"], "stale")
        self.row["element_id"] = "option"
        self.save()
        self.assertEqual(self.load(), {})
        self.view["perspective"] = "implemented"
        self.assertEqual(self.load(), {})

    def test_missing_unresolved_and_duplicate_bindings_never_pass(self):
        self.row["element_id"] = "missing"
        self.save()
        self.assertEqual(self.load(), {})
        self.row["element_id"] = "finding"
        self.save([self.row, self.row, self.row])
        self.assertEqual(self.load()["finding"]["status"], "unavailable")
        checks.confined(self.root, checks.ASSESSMENTS).unlink()
        self.assertEqual(self.load(), {})

    def test_changed_snapshot_and_external_provider_versions(self):
        self.write(self.inputs[0]["path"], {"changed": True})
        self.assertEqual(self.load()["finding"]["status"], "stale")

    def test_changed_adapter_requires_a_new_export(self):
        self.row["adapter_sha256"] = "0" * 64
        self.save()
        result = self.load()["finding"]
        self.assertEqual(result["status"], "stale")
        self.assertFalse(result["eligible"])

    def test_external_root_unavailable_and_source_changed(self):
        external = self.root / "provider"
        external.mkdir()
        (external / "corpus").mkdir()
        original = external / "corpus/claim.md"
        original.write_bytes(checks.confined(self.root, self.inputs[0]["path"]).read_bytes())
        self.row["inputs"][0]["provider_path"] = "corpus/claim.md"
        self.row["inventories"] = [{"path": "corpus", "glob": "*.md", "files": ["corpus/claim.md"]}]
        self.save()
        self.assertEqual(self.load()["finding"]["status"], "unavailable")
        self.write(checks.PROVIDER, {"schema": 1, "root": str(external)})
        self.assertEqual(self.load()["finding"]["status"], "pass")
        original.write_text("changed", encoding="utf-8")
        result = self.load()["finding"]
        self.assertEqual(result["status"], "stale")
        self.assertNotIn(str(external), json.dumps(result))

    def test_added_or_removed_provider_files_make_assessment_stale(self):
        external = self.root / "provider"
        for pattern, name, added in (("*.md", "F-claim.md", "F-duplicate.md"),
                                     ("S-*.md", "S-evidence.md", "S-duplicate.md"),
                                     ("*.py", "gate.py", "new_checker.py")):
            with self.subTest(pattern=pattern):
                directory = external / name.replace(".", "-")
                directory.mkdir(parents=True)
                relative = directory.relative_to(external).as_posix()
                original = directory / name
                original.write_bytes(checks.confined(self.root, self.inputs[0]["path"]).read_bytes())
                provider_path = relative + "/" + name
                self.row["inputs"][0]["provider_path"] = provider_path
                self.row["inventories"] = [{"path": relative, "glob": pattern, "files": [provider_path]}]
                self.write(checks.PROVIDER, {"schema": 1, "root": str(external)})
                self.save()
                self.assertEqual(self.load()["finding"]["status"], "pass")
                duplicate = directory / added
                duplicate.write_bytes(original.read_bytes())
                assessment = self.load()["finding"]
                self.assertEqual(assessment["status"], "stale")
                self.assertFalse(assessment["eligible"])
                duplicate.unlink()
                original.unlink()
                self.assertEqual(self.load()["finding"]["status"], "stale")

    def test_external_inventory_is_required_confined_and_bounded(self):
        external = self.root / "provider"
        (external / "corpus").mkdir(parents=True)
        (external / "corpus/claim.md").write_bytes(checks.confined(self.root, self.inputs[0]["path"]).read_bytes())
        self.row["inputs"][0]["provider_path"] = "corpus/claim.md"
        self.write(checks.PROVIDER, {"schema": 1, "root": str(external)})
        for inventories in (None, [{"path": "../escape", "glob": "*.md", "files": []}],
                            [{"path": "corpus", "glob": "**/*", "files": ["corpus/claim.md"]}],
                            [{"path": "corpus", "glob": "*.md", "files": ["../escape.md"]}],
                            [{"path": "corpus", "glob": "*.md", "files": ["corpus/claim.md"] * 257}]):
            self.row["inventories"] = inventories
            self.save()
            self.assertEqual(self.load()["finding"]["status"], "unavailable")

    def test_strict_json_bounds_and_path_confinement(self):
        for text in ('{"schema":1,"schema":1,"results":[]}', '{"schema":1,"results":NaN}',
                     '{"schema":true,"results":[]}'):
            checks.confined(self.root, checks.ASSESSMENTS).write_text(text)
            self.assertEqual(self.load()["finding"]["status"], "unavailable")
        self.row["inputs"][0]["path"] = "../escape"
        self.save()
        self.assertEqual(self.load()["finding"]["status"], "unavailable")
        for path in ("../escape", "C:/escape", "\\\\server/share", "/escape", "specs/../escape"):
            with self.assertRaises(ValueError):
                checks.confined(self.root, path)

    def test_normal_import_does_not_import_caramel(self):
        result = subprocess.run([sys.executable, "-c", "import sys; import research_checks; assert not any(k == 'caramel' or k.startswith('caramel.') for k in sys.modules)"], cwd=HERE, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)

    @unittest.skipUnless((CARAMEL / ".venv/Scripts/python.exe").is_file(), "Local Caramel interpreter unavailable")
    def test_real_claim_export_uses_actual_gate_and_detects_stored_verified_failure(self):
        self.view["elements"][0]["summary"] = "On affected MCAN silicon, set MCAN_CCCR.NISO to 1 because the default frame format does not match the device data sheet default."
        self.write(self.view_file, self.view)
        manifest = {"schema": 1, "bindings": [{"view_file": self.view_file, "view_id": "topic",
            "element_id": "finding", "claim_path": "demo/mcu_errata/knowledge/findings/F-same70-001.md",
            "task": {"device_family": "SAM E70/S70/V70/V71", "silicon_revision": "B"}}]}
        self.write("specs/bindings.json", manifest)
        result = subprocess.run([str(CARAMEL / ".venv/Scripts/python.exe"), "-B", str(HERE / "research_checks.py"), "export",
            "--project", str(self.root), "--caramel-root", str(CARAMEL), "--bindings", "specs/bindings.json",
            "--output", checks.ASSESSMENTS], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        assessment = self.load()["finding"]
        self.assertEqual(assessment["claim_id"], "F-same70-001")
        self.assertFalse(assessment["eligible"])
        self.assertIn("confidence_mismatch", assessment["failing_items"])
        self.assertEqual(assessment["applicability"], "excluded")
        self.assertEqual(assessment["status"], "review")
        self.assertIsNone(assessment["checked_by"])
        self.assertGreater(len(assessment["input_hashes"]), 30)


if __name__ == "__main__":
    unittest.main()

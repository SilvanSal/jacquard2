"""Pre-code views, source changes and plan/implementation comparisons through the shared model."""
import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import stage_views
from views import viewspec

HERE = Path(__file__).resolve().parent


class StageViewsTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / "project with spaces"
        self.root.mkdir()
        self.folder = self.root / "specs/architecture/views"
        self.folder.mkdir(parents=True)
        self.source = self.root / "specs/architecture/architecture.md"
        self.source.write_text("# Planned architecture\nAPI calls store.\nStore uses SQLite.\n", encoding="utf-8")
        self.catalogue = {"stages": [{"id": "architecture", "title": "Choose the architecture",
                                     "view_sources": [{"glob": "specs/architecture/views/*.json"}]}]}

    def tearDown(self):
        self.temp.cleanup()

    def citation(self, line=2):
        return {"path": "specs/architecture/architecture.md", "line": line,
                "snippet": self.source.read_text().splitlines()[line - 1]}

    def view(self, vid="plan", perspective="planned"):
        return {"view_id": vid, "title": vid, "question": "What connects to the store?",
                "perspective": perspective, "basis": [], "notation": "c4.component",
                "why_this_notation": "Boundaries and connections", "elements": [
                    {"id": "api", "kind": "component", "label": "API", "technology": "Python", "evidence": [self.citation()]},
                    {"id": "store", "kind": "component", "label": "Store", "technology": "SQLite", "evidence": [self.citation(3)]}],
                "edges": [{"id": "call", "kind": "relationship", "from": "api", "to": "store",
                           "label": "calls", "description": "calls", "evidence": [self.citation()]}]}

    def save(self, view, name=None):
        path = self.folder / ((name or view["view_id"]) + ".json")
        path.write_text(json.dumps(view), encoding="utf-8")
        return path

    def load(self):
        return stage_views.stage_collections(self.root, self.catalogue)[0]

    def stamp(self, view):
        path = self.save(view)
        stage_views.stamp(self.root, path)
        return json.loads(path.read_text(encoding="utf-8"))

    def test_planned_architecture_is_available_without_code_and_never_approves_a_gate(self):
        stamped = self.stamp(self.view())
        group = self.load()
        self.assertTrue(group["readonly"])
        self.assertEqual(group["elements"], ["stage:architecture"])
        self.assertEqual(group["views"][0]["spec"]["perspective"], "planned")
        self.assertTrue(group["views"][0]["valid"])
        self.assertFalse((self.root / "src").exists())
        self.assertEqual(stamped["basis"][0]["path"], "specs/architecture/architecture.md")

    def test_slice_research_is_discovered_and_keeps_source_freshness_checks(self):
        from views.test_research import view as research_view
        folder = self.root / "specs/example/slices/S02/views/research"
        folder.mkdir(parents=True)
        research = research_view()
        research["view_id"] = "s02-topic"
        for item in research["elements"] + research["edges"]:
            item["evidence"] = [self.citation()]
        path = folder / "s02-topic.json"
        path.write_text(json.dumps(research), encoding="utf-8")
        stage_views.stamp(self.root, path)
        profile = {"stages": [{"id": "research", "view_sources": [
            {"glob": "specs/{feature}/slices/*/views/research/*.json"}]}]}
        group = stage_views.stage_collections(self.root, profile, "example")[0]
        self.assertEqual(group["views"][0]["spec"]["perspective"], "research")
        self.source.write_text(self.source.read_text() + "New research constraint.\n")
        stale = stage_views.stage_collections(self.root, profile, "example")[0]["views"][0]
        self.assertFalse(stale["valid"])
        self.assertNotIn("spec", stale)

    def test_source_change_invalidates_saved_view_even_if_cited_lines_stay_identical(self):
        self.stamp(self.view())
        self.source.write_text(self.source.read_text() + "A new constraint.\n")
        view = self.load()["views"][0]
        self.assertFalse(view["valid"])
        self.assertNotIn("spec", view)
        self.assertIn("Source changed", " ".join(view["errors"]))

    def test_fabricated_citation_cannot_be_stamped_and_file_stays_unchanged(self):
        view = self.view()
        view["elements"][0]["evidence"][0]["snippet"] = "API sends email"
        path = self.save(view)
        before = path.read_bytes()
        with self.assertRaisesRegex(ValueError, "does not match source"):
            stage_views.stamp(self.root, path)
        self.assertEqual(path.read_bytes(), before)

    def test_comparison_accounts_for_every_planned_part_and_checks_references(self):
        self.stamp(self.view())
        current = self.view("observed", "implemented")
        current["comparison"] = {"baseline": "plan", "items": [
            {"planned_ref": "api", "actual_ref": "api", "status": "stubbed", "reason": "Only wiring is described", "evidence": [self.citation()]},
            {"planned_ref": "store", "actual_ref": "store", "status": "implemented", "reason": "A source observation only", "evidence": [self.citation(3)]}]}
        self.stamp(current)
        self.assertTrue(all(v["valid"] for v in self.load()["views"]))
        current["comparison"]["items"].pop()
        self.stamp(current)
        observed = next(v for v in self.load()["views"] if v["view_id"] == "observed")
        self.assertFalse(observed["valid"])
        self.assertIn("every baseline element", " ".join(observed["errors"]))
        current["comparison"]["items"][0]["actual_ref"] = "invented"
        self.stamp(current)
        self.assertIn("unknown implementation", " ".join(next(v for v in self.load()["views"] if v["view_id"] == "observed")["errors"]))

    def test_planned_is_not_inferred_and_metadata_is_validated(self):
        view = self.stamp(self.view())
        self.assertEqual(viewspec.validate_document(view), [])
        view["perspective"] = "verified"
        self.assertTrue(any("perspective" in e for e in viewspec.validate_document(view)))
        view["perspective"] = "planned"
        view["comparison"] = {"baseline": "plan", "items": []}
        self.assertTrue(any("only implementation" in e for e in viewspec.validate_document(view)))
        view.pop("comparison")
        view["basis"][0]["path"] = "../secret"
        self.assertTrue(any("SHA-256" in e for e in viewspec.validate_document(view)))

    def test_malformed_metadata_reports_errors_without_crashing(self):
        view = self.stamp(self.view())
        view["perspective"] = []
        self.assertTrue(any("perspective" in e for e in viewspec.validate_document(view)))
        self.assertTrue(stage_views.audit(self.root, view))
        view["perspective"] = "implemented"
        view["comparison"] = {"baseline": "plan", "items": [{"planned_ref": "api", "actual_ref": None,
                              "status": [], "reason": "not checked", "evidence": [self.citation()]}]}
        self.assertTrue(any("status" in e for e in viewspec.validate_document(view)))

    def test_collection_check_rejects_incomplete_comparison_and_stale_sources(self):
        self.stamp(self.view())
        observed = self.view("observed", "implemented")
        observed["comparison"] = {"baseline": "plan", "items": [{"planned_ref": "api", "actual_ref": "api",
                    "status": "implemented", "reason": "source only", "evidence": [self.citation()]}]}
        self.stamp(observed)
        command = [sys.executable, "-B", str(HERE / "stage_views.py"), "check", str(self.root),
                   "specs/architecture/views/*.json"]
        result = subprocess.run(command, capture_output=True, text=True)
        self.assertEqual(result.returncode, 1)
        self.assertIn("every baseline element", result.stderr)
        (self.folder / "observed.json").unlink()
        self.assertEqual(subprocess.run(command, capture_output=True).returncode, 0)
        self.source.write_text(self.source.read_text() + "New constraint.\n")
        result = subprocess.run(command, capture_output=True, text=True)
        self.assertEqual(result.returncode, 1)
        self.assertIn("Source changed", result.stderr)

    def test_duplicates_and_escaping_profile_rules_do_not_render(self):
        view = self.stamp(self.view())
        self.save(view, "duplicate")
        self.assertTrue(all(not v["valid"] for v in self.load()["views"]))
        self.catalogue["stages"][0]["view_sources"] = [{"glob": "../outside/*.json"}]
        group = self.load()
        self.assertTrue(group["errors"])
        self.assertEqual(group["views"], [])

    def test_cli_stamp_and_single_view_validation_handle_spaces_and_skip_catalog(self):
        path = self.save(self.view())
        (self.folder / "facts.json").write_text('{"facts": [], "errors": []}')
        result = subprocess.run([sys.executable, "-B", str(HERE / "stage_views.py"), "stamp", str(self.root),
                                 "specs/architecture/views/*.json"], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        result = subprocess.run([sys.executable, "-B", str(HERE / "views/viewspec.py"), str(self.folder / "*.json"),
                                 "--facts", str(self.folder / "facts.json")], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("plan.json: valid", result.stdout)
        self.assertNotIn("facts.json: valid", result.stdout)
        self.assertTrue(self.load()["views"][0]["valid"])

    def test_fact_references_include_catalog_and_code_versions(self):
        path = self.save(self.view())
        data = json.loads(path.read_text())
        fact = {"id": "fact-api", "kind": "call", **self.citation()}
        catalog = {"facts": [fact], "errors": []}
        (self.folder / "facts.json").write_text(json.dumps(catalog))
        data["elements"][0]["evidence"] = ["fact-api"]
        path.write_text(json.dumps(data))
        stage_views.stamp(self.root, path)
        self.assertTrue(self.load()["views"][0]["valid"])
        catalog["facts"][0]["kind"] = "function"
        (self.folder / "facts.json").write_text(json.dumps(catalog))
        rec = self.load()["views"][0]
        self.assertFalse(rec["valid"])
        self.assertIn("facts.json", " ".join(rec["errors"]))

    def test_source_symlink_and_output_escape_are_refused(self):
        with tempfile.TemporaryDirectory() as external:
            outside = Path(external) / "outside.md"
            outside.write_text(self.source.read_text())
            self.source.unlink()
            try:
                self.source.symlink_to(outside)
            except OSError:
                self.skipTest("symlink unavailable")
            with self.assertRaisesRegex(ValueError, "leaves project"):
                stage_views.stamp(self.root, self.save(self.view()))
            target = Path(external) / "outside.json"
            target.write_text(json.dumps(self.view()))
            with self.assertRaisesRegex(ValueError, "artifact leaves"):
                stage_views.stamp(self.root, target)

    def test_model_attaches_design_view_to_stage_without_completing_it(self):
        self.stamp(self.view())
        spec = importlib.util.spec_from_file_location("stage_view_builder", HERE / "build-state.py")
        builder = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(builder)
        state = builder.build(self.root, Path(self.temp.name) / "state.json")
        self.assertNotEqual(state["stages"]["architecture"]["status"], "done")
        by_id = {e["id"]: e for e in state["model"]["elements"]}
        self.assertEqual(by_id["view:stage-architecture/plan"]["parent"], "stage:architecture")
        self.assertTrue(state["design_views"][0]["views"][0]["valid"])
        self.assertFalse(any('/views/' in f['path'] for f in state['other_files']))
        self.assertFalse(any('/views/' in path for path in state['folders']))
        self.assertEqual(builder.validate_model(state['model'], ['code', 'links', 'sources', 'trace']), [])


if __name__ == "__main__":
    unittest.main()

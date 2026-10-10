"""Cross-extractor catalog and CLI contract checks."""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from itinerary.facts import python_facts
from itinerary.facts.extract import extract
from itinerary.views.viewspec import validate


class DispatchTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)

    def tearDown(self):
        self.temp.cleanup()

    def put(self, path, source):
        target = self.root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(source, encoding="utf-8")
        return target

    def test_mixed_catalog_preserves_python_ids_and_evidence(self):
        self.put("src/app.py", 'SCHEMA = "CREATE TABLE pets (name TEXT NOT NULL)"\ndef hello(): return 1\n')
        self.put("src/ui.ts", "export const send = () => client.post('/pets');\n")
        self.put("schema.sql", "CREATE TABLE owners (id INTEGER PRIMARY KEY);\n")
        self.put("ignored.json", '{"fake":"CREATE TABLE invented (id INT)"}')
        result = extract(self.root)
        self.assertFalse(result["errors"], result["errors"])
        self.assertEqual([f for f in result["facts"] if f["id"].startswith("py-")],
                         python_facts.extract(self.root)["facts"])
        self.assertTrue(any(f["path"] == "src/ui.ts" and f["kind"] == "function" for f in result["facts"]))
        self.assertTrue(any(f["path"] == "schema.sql" and f["kind"] == "table" for f in result["facts"]))
        self.assertTrue(any(f["path"] == "src/app.py" and f["kind"] == "table" for f in result["facts"]))
        for fact in result["facts"]:
            self.assertEqual(fact["snippet"], (self.root / fact["path"]).read_text(encoding="utf-8").splitlines()[fact["line"]-1].strip()[:240])
            self.assertNotIn("ignored.json", fact["path"])
        self.assertEqual(len(result["facts"]), len({f["id"] for f in result["facts"]}))
        self.assertEqual(result, extract(self.root))

    def test_overlapping_and_reversed_selections_merge_identically(self):
        self.put("src/a.py", "def a(): pass\n")
        self.put("src/b.js", "function b() {}\n")
        self.put("extra.sql", "CREATE TABLE t (id INT);\n")
        selected = extract(self.root, ["src", "src/a.py", "extra.sql", "src"])
        self.assertEqual(selected, extract(self.root, ["extra.sql", "src"]))
        self.assertEqual(selected, extract(self.root))
        self.assertEqual(extract(self.root, []), {"facts": [], "errors": []})

    def test_never_executes_source_and_keeps_partial_results(self):
        self.put("bad.py", "def broken(:\n")
        self.put("good.py", "from pathlib import Path\nPath(__file__).with_name('executed').touch()\n")
        self.put("good.sql", "CREATE TABLE valid (value TEXT);\n")
        result = extract(self.root)
        self.assertTrue(result["errors"])
        self.assertTrue(any(f["kind"] == "table" for f in result["facts"]))
        self.assertTrue(any(f["path"] == "good.py" for f in result["facts"]))
        self.assertFalse((self.root / "executed").exists())

    def test_outside_root_rejected(self):
        with tempfile.TemporaryDirectory() as outside:
            path = Path(outside) / "escape.sql"
            path.write_text("CREATE TABLE escape (id INT);", encoding="utf-8")
            with self.assertRaises(ValueError):
                extract(self.root, [path])

    def test_symlink_escape_rejected(self):
        with tempfile.TemporaryDirectory() as outside:
            path = Path(outside) / "escape.sql"
            path.write_text("CREATE TABLE escape (id INT);", encoding="utf-8")
            try:
                (self.root / "linked.sql").symlink_to(path)
            except OSError as exc:
                self.skipTest(f"symlink creation unavailable: {exc}")
            with self.assertRaises(ValueError):
                extract(self.root)

    def cli(self, *args):
        return subprocess.run([sys.executable, "-B", str(Path(__file__).with_name("extract.py")),
                               str(self.root), *map(str, args)], cwd=self.root,
                              capture_output=True, encoding="utf-8")

    def test_cli_stdout_and_atomic_utf8_output(self):
        self.put("hello.py", '"""héllo"""\ndef hello(): pass\n')
        expected = extract(self.root)
        stdout = self.cli()
        self.assertEqual(stdout.returncode, 0, stdout.stderr)
        self.assertEqual(json.loads(stdout.stdout), expected)
        out = self.root / "facts.json"
        out.write_text("old", encoding="utf-8")
        written = self.cli("--out", out)
        self.assertEqual(written.returncode, 0, written.stderr)
        self.assertEqual(written.stdout, "")
        self.assertEqual(json.loads(out.read_text(encoding="utf-8")), expected)
        self.assertFalse(out.read_bytes().startswith(b"\xef\xbb\xbf"))
        self.assertFalse(list(self.root.glob(".facts-*.tmp")))
        self.assertEqual(extract(self.root), expected)

    def test_cli_partial_catalog_and_failed_output_exit_codes(self):
        self.put("broken.py", "def broken(:")
        self.put("schema.sql", "CREATE TABLE t (id INT);\n")
        partial = self.cli()
        self.assertEqual(partial.returncode, 1)
        self.assertTrue(json.loads(partial.stdout)["errors"])
        self.assertTrue(json.loads(partial.stdout)["facts"])
        failed = self.cli("--out", self.root / "missing" / "facts.json")
        self.assertEqual(failed.returncode, 2)
        self.assertEqual(failed.stdout, "")
        self.assertIn("facts extraction:", failed.stderr)

    def test_embedded_js_ddl_uses_literals_not_regex_or_dynamic_templates(self):
        source = ('const schema = "CREATE TABLE js_items (id INT NOT NULL)";\n'
                  'const pattern = /"CREATE TABLE ghost (id INT)"/;\n'
                  'const dynamic = `CREATE TABLE ${name} (id INT)`;\n')
        self.put("embedded.mjs", source)
        result = extract(self.root)
        self.assertFalse(result["errors"], result["errors"])
        tables = [f for f in result["facts"] if f["kind"] == "table"]
        self.assertEqual([f["table"] for f in tables], ["js_items"])
        self.assertEqual(tables[0]["line"], 1)
        self.assertEqual(tables[0]["snippet"], source.splitlines()[0])

    def test_synthetic_er_view_can_cite_extracted_columns_and_keys(self):
        self.put("keys.sql", "CREATE TABLE users (id INT PRIMARY KEY);\nCREATE TABLE orders (user_id INT NOT NULL REFERENCES users(id));\n")
        catalog = extract(self.root)
        self.assertFalse(catalog["errors"])
        def fact(kind, table):
            return next(f for f in catalog["facts"] if f["kind"] == kind and f["table"] == table)
        fk = fact("foreign_key", "orders")
        pk = fact("primary_key", "users")
        view = {"view_id": "keys", "question": "Which declared key links orders to users?",
                "notation": "er.diagram", "why_this_notation": "Declared persistence tables and keys.",
                "elements": [], "edges": [{"id": "owner", "kind": "relationship", "from": "orders",
                    "to": "users", "label": "references", "cardinality": {"from": "zero_or_many", "to": "one"},
                    "fk_column": {"entity": "orders", "attribute": "user_id"}, "evidence": [fk["id"]],
                    "inferred": True, "reason": "Cardinalities interpret the synthetic fixture's declared NOT NULL foreign key.",
                    "confidence": "high"}], "highlight": [], "excluded": [], "uncertainties": []}
        for table in ("users", "orders"):
            column = fact("column", table)
            key = pk if table == "users" else fk
            view["elements"].append({"id": table, "kind": "entity", "label": table,
                "model_ref": "file:keys.sql", "evidence": [fact("table", table)["id"]],
                "attributes": [{"name": column["column_name"], "type": column["type"],
                    "pk": table == "users", "fk": table == "orders", "evidence": [column["id"], key["id"]]}]})
        spec = {"problem": "Synthetic fixture: examine declared orders ownership.",
                "hypotheses": ["The foreign key declares the ownership reference."], "views": [view],
                "brief_basket": ["file:keys.sql"], "likely_missing": []}
        self.assertEqual(validate(spec, catalog), [])
        missing = {"facts": [f for f in catalog["facts"] if f["id"] != fk["id"]], "errors": []}
        self.assertTrue(any("unknown fact id" in error for error in validate(spec, missing)))

    def test_demo_specs_still_validate_against_merged_catalog(self):
        here = Path(__file__).resolve().parents[1]
        result = extract(here / "demo", ["src", "tests"])
        self.assertFalse(result["errors"], result["errors"])
        self.assertTrue(any(f["kind"] == "table" and f["path"] == "src/pantry/store.py" for f in result["facts"]))
        self.assertFalse(any(f["kind"] in {"primary_key", "foreign_key"} for f in result["facts"]))
        for example in sorted((here / "views" / "examples").glob("*.json")):
            spec = json.loads(example.read_text(encoding="utf-8"))
            self.assertEqual(validate(spec, result), [], example.name)


if __name__ == "__main__":
    unittest.main()

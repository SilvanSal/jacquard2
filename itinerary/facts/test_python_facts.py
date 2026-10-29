import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import sys as _sys
from pathlib import Path as _Path
_sys.path.insert(0, str(_Path(__file__).resolve().parents[2]))  # repo root: works from any cwd
from itinerary.facts.python_facts import extract


class PythonFactsTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)

    def tearDown(self):
        self.temp.cleanup()

    def put(self, name, source):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(source, encoding="utf-8")
        return path

    def test_stable_ids_and_order(self):
        self.put("pkg/__init__.py", "")
        self.put("pkg/a.py", "def one():\n    return two()\n\ndef two():\n    pass\n")
        first = extract(self.root)
        second = extract(self.root)
        self.assertEqual(first, second)
        self.assertEqual(first["facts"], sorted(first["facts"], key=lambda f: (f["path"], f["line"], f["kind"], f["id"])))
        self.assertTrue(all(f["id"].startswith("py-") for f in first["facts"]))

    def test_class_members_include_fields_properties_and_methods_without_nested_leaks(self):
        self.put("model.py", """class Item:
    count: int
    category = 'item'
    def __init__(self, name: str):
        self.name: str = name
        self.cache = {}
        other.foreign = 1
        def helper():
            self.hidden = True
    @property
    def title(self) -> str:
        return self.name
    @title.setter
    def title(self, value):
        self.name = value
    @staticmethod
    def create(value: str) -> 'Item': pass
    def run(self, active: bool = True) -> bool: pass
""")
        item = next(f for f in extract(self.root)["facts"] if f["kind"] == "class")
        attributes = {a["name"]: a for a in item["attributes"]}
        self.assertEqual(set(attributes), {"count", "category", "name", "cache", "title"})
        self.assertEqual(attributes["count"]["type"], "int")
        self.assertEqual(attributes["title"]["type"], "str")
        self.assertNotIn("type", attributes["cache"])
        operations = {o["name"]: o for o in item["operations"]}
        self.assertEqual(set(operations), {"__init__", "create", "run"})
        self.assertEqual(operations["run"]["params"], "active: bool=True")
        self.assertTrue(all(m["evidence"][0]["path"] == "model.py" for m in item["attributes"]+item["operations"]))

    def test_nested_projects_resolve_package_imports_within_their_own_root(self):
        for project in ("first", "second"):
            self.put(f"{project}/pyproject.toml", "[project]\nname = 'example'\n")
            self.put(f"{project}/pkg/__init__.py", "")
            self.put(f"{project}/pkg/service.py", "def run(): pass\n")
            self.put(f"{project}/app.py", "from pkg.service import run\nrun()\n")
        self.put("outside.py", "from pkg.service import run\nrun()\n")
        facts = extract(self.root)["facts"]
        for project in ("first", "second"):
            imports = [f for f in facts if f["path"] == f"{project}/app.py" and f["kind"] == "import"]
            self.assertEqual(imports[0]["resolved_path"], f"{project}/pkg/service.py")
            call = next(f for f in facts if f["path"] == f"{project}/app.py" and f["kind"] == "call")
            self.assertEqual(call["target"], f"{project}.pkg.service.run")
        outside = [f for f in facts if f["path"] == "outside.py" and f["kind"] in ("import", "call")]
        self.assertTrue(all(f["unresolved"] for f in outside))

    def test_nested_package_without_project_marker_has_an_import_root(self):
        self.put("phase3/engine/__init__.py", "")
        self.put("phase3/engine/core.py", "def run(): pass\n")
        self.put("phase3/engine/api.py", "from engine.core import run\nrun()\n")
        facts = extract(self.root)["facts"]
        self.assertEqual(next(f for f in facts if f["kind"] == "import")["resolved_path"], "phase3/engine/core.py")
        self.assertEqual(next(f for f in facts if f["kind"] == "call")["target"], "phase3.engine.core.run")

    def test_local_call_resolves_and_unknown_dynamic_call_stays_unresolved(self):
        self.put("app.py", "def known():\n    pass\n\ndef run(obj):\n    known()\n    obj.execute()\n")
        facts = extract(self.root)["facts"]
        calls = [f for f in facts if f["kind"] == "call"]
        known = next(f for f in calls if f["callee"] == "known")
        dynamic = next(f for f in calls if f["callee"] == "obj.execute")
        self.assertFalse(known["unresolved"])
        self.assertEqual(known["target"], "app.known")
        self.assertTrue(dynamic["unresolved"])
        self.assertIsNone(dynamic["target"])

    def test_call_on_returned_object_stays_dynamic_even_with_matching_global_method_name(self):
        self.put("app.py", "def known(): pass\ndef run(obj): obj.factory().known()\n")
        calls = [f for f in extract(self.root)["facts"] if f["kind"] == "call"]
        chained = next(f for f in calls if f["callee"] == "<dynamic>")
        self.assertTrue(chained["unresolved"])
        self.assertIsNone(chained["target"])

    def test_same_line_calls_have_distinct_stable_ids(self):
        self.put("app.py", "def known(): pass\ndef run(): known(); known()\n")
        calls = [f for f in extract(self.root)["facts"] if f["kind"] == "call"]
        self.assertEqual(len(calls), 2)
        self.assertEqual(len({f["id"] for f in calls}), 2)
        self.assertEqual({f["column"] for f in calls}, {11, 20})

    def test_import_alias_and_relative_import_resolve_inside_root(self):
        self.put("pkg/__init__.py", "")
        self.put("pkg/helper.py", "def work():\n    pass\n")
        self.put("pkg/use.py", "from .helper import work as run\n\ndef use():\n    run()\n")
        facts = extract(self.root)
        imp = next(f for f in facts["facts"] if f["kind"] == "import")
        call = next(f for f in facts["facts"] if f["kind"] == "call")
        self.assertEqual((imp["name"], imp["module"], imp["resolved_path"], imp["unresolved"]),
                         ("run", "pkg.helper", "pkg/helper.py", False))
        self.assertEqual(call["target"], "pkg.helper.work")
        self.assertFalse(call["unresolved"])

    def test_src_layout_uses_import_names_and_resolves_absolute_imports(self):
        self.put("src/pantry/__init__.py", "")
        self.put("src/pantry/models.py", "class PantryItem: pass\n")
        self.put("src/pantry/store.py", "from pantry.models import PantryItem as Item\ndef add(item): return Item()\n")
        self.put("tests/test_store.py", "from pantry.store import add\ndef test(): return add(None)\n")
        result = extract(self.root)
        modules = {f["name"] for f in result["facts"] if f["kind"] == "module"}
        self.assertIn("pantry.models", modules)
        self.assertIn("pantry.store", modules)
        imported = [f for f in result["facts"] if f["kind"] == "import"]
        self.assertTrue(all(not f["unresolved"] for f in imported))
        add_call = next(f for f in result["facts"] if f["kind"] == "call" and f["callee"] == "add")
        self.assertEqual(add_call["target"], "pantry.store.add")

    def test_module_alias_resolves_only_exact_indexed_attributes(self):
        self.put("pkg/__init__.py", "")
        self.put("pkg/helper.py", "def work(): pass\n")
        self.put("use.py", "import pkg.helper as h\ndef use():\n    h.work()\n    h.missing()\n")
        calls = [f for f in extract(self.root)["facts"] if f["kind"] == "call"]
        work = next(f for f in calls if f["callee"] == "h.work")
        missing = next(f for f in calls if f["callee"] == "h.missing")
        self.assertEqual(work["target"], "pkg.helper.work")
        self.assertFalse(work["unresolved"])
        self.assertIsNone(missing["target"])
        self.assertTrue(missing["unresolved"])

    def test_shadowed_imports_and_non_global_methods_stay_unresolved(self):
        self.put("pkg/helper.py", "def work(): pass\n")
        self.put("use.py", "from pkg.helper import work as run\nclass Service:\n    def run(self): pass\ndef shadow(run): run()\ndef reassigned():\n    run = object()\n    run()\ndef method(): run()\n")
        calls = [f for f in extract(self.root)["facts"] if f["kind"] == "call"]
        shadowed_calls = [f for f in calls if f["callee"] == "run" and f["caller"] in {"use.shadow", "use.reassigned"}]
        self.assertEqual(len(shadowed_calls), 2)
        self.assertTrue(all(f["unresolved"] and f["target"] is None for f in shadowed_calls))

    def test_class_method_name_is_not_a_bare_module_function(self):
        self.put("app.py", "class Service:\n    def run(self): pass\ndef caller(): run()\n")
        call = next(f for f in extract(self.root)["facts"] if f["kind"] == "call")
        self.assertEqual(call["callee"], "run")
        self.assertTrue(call["unresolved"])
        self.assertIsNone(call["target"])

    def test_module_reassignment_invalidates_static_call_target(self):
        self.put("app.py", "def known(): pass\nknown = object()\ndef caller(): known()\n")
        call = next(f for f in extract(self.root)["facts"] if f["kind"] == "call")
        self.assertIsNone(call["target"])
        self.assertTrue(call["unresolved"])

    def test_nested_def_is_resolved_only_in_its_lexical_scope(self):
        self.put("app.py", "def outer():\n    def inner(): pass\n    inner()\ndef outside(): inner()\n")
        calls = [f for f in extract(self.root)["facts"] if f["kind"] == "call"]
        inside = next(f for f in calls if f["caller"] == "app.outer")
        outside = next(f for f in calls if f["caller"] == "app.outside")
        self.assertEqual(inside["target"], "app.outer.inner")
        self.assertFalse(inside["unresolved"])
        self.assertIsNone(outside["target"])
        self.assertTrue(outside["unresolved"])

    def test_nested_definition_reassignment_makes_call_ambiguous(self):
        self.put("app.py", "def outer():\n    def work(): pass\n    work = object()\n    work()\n")
        call = next(f for f in extract(self.root)["facts"] if f["kind"] == "call")
        self.assertTrue(call["unresolved"])
        self.assertIsNone(call["target"])

    def test_routes_enum_members_and_state_fields(self):
        self.put("web.py", "from enum import Enum, auto\n\nclass Status(Enum):\n    PENDING = 'pending'\n    DONE = 2\n    OTHER = auto()\n\nstatus = 'pending'\n\n@app.get('/items')\ndef list_items():\n    self.status = 'open'\n    pass\n\n@app.route('/bulk', methods=['GET', 'POST'])\ndef bulk(): pass\n")
        facts = extract(self.root)["facts"]
        route = next(f for f in facts if f["kind"] == "route")
        self.assertEqual((route["method"], route["route"], route["handler"]), ("GET", "/items", "web.list_items"))
        members = [f for f in facts if f["kind"] == "enum_member"]
        self.assertEqual({f["value"] for f in members}, {"pending", 2, None})
        auto_member = next(f for f in members if f["name"] == "OTHER")
        self.assertEqual(auto_member["expression"], "auto()")
        state = next(f for f in facts if f["kind"] == "state_field")
        self.assertEqual((state["name"], state["value"]), ("status", "pending"))
        attribute_state = next(f for f in facts if f["kind"] == "state_field" and f.get("target") == "self.status")
        self.assertEqual(attribute_state["value"], "open")
        bulk = next(f for f in facts if f["kind"] == "route" and f["handler"] == "web.bulk")
        self.assertEqual(bulk["methods"], ["GET", "POST"])
        self.assertEqual(bulk["registration"], "candidate")

    def test_nonfinite_enum_literal_is_json_safe_and_marked_unresolved(self):
        self.put("values.py", "from enum import Enum\nclass Values(Enum):\n    HUGE = 1e400\n")
        result = extract(self.root)
        member = next(f for f in result["facts"] if f["kind"] == "enum_member")
        self.assertIsNone(member["value"])
        self.assertTrue(member["literal_unresolved"])
        self.assertEqual(json.loads(json.dumps(result, allow_nan=False)), result)

    def test_condition_raise_and_return_facts_include_source_lines(self):
        self.put("model.py", "def make(name):\n    if not name.strip():\n        raise ValueError('name is required')\n    return name\n")
        facts = extract(self.root)["facts"]
        condition = next(f for f in facts if f["kind"] == "condition")
        raised = next(f for f in facts if f["kind"] == "raise")
        returned = next(f for f in facts if f["kind"] == "return")
        self.assertEqual((condition["line"], condition["expression"]), (2, "not name.strip()"))
        self.assertEqual((raised["line"], raised["exception"]), (3, "ValueError('name is required')"))
        self.assertEqual((returned["line"], returned["expression"]), (4, "name"))

    def test_syntax_error_is_reported_without_losing_other_facts(self):
        self.put("good.py", "def ok(): pass\n")
        self.put("broken.py", "def nope(:\n")
        result = extract(self.root)
        self.assertTrue(any(f["kind"] == "function" and f["name"] == "ok" for f in result["facts"]))
        self.assertEqual(result["errors"][0]["path"], "broken.py")
        self.assertEqual(result["errors"][0]["line"], 1)

    def test_paths_cannot_escape_root(self):
        with self.assertRaises(ValueError):
            extract(self.root, [self.root.parent])

    def test_decode_errors_are_reported_as_file_errors(self):
        path = self.root / "bad.py"
        path.write_bytes(b"# coding: no_such_codec\n")
        result = extract(self.root)
        self.assertEqual(result["errors"][0]["path"], "bad.py")
        self.assertIn("encoding", result["errors"][0]["message"].lower())

    def test_external_symlink_is_rejected_when_supported(self):
        outside = Path(tempfile.mkdtemp()) / "outside.py"
        outside.write_text("def secret(): pass\n", encoding="utf-8")
        link = self.root / "linked.py"
        try:
            link.symlink_to(outside)
        except OSError:
            self.skipTest("symlink creation is unavailable")
        with self.assertRaises(ValueError):
            extract(self.root)

    def test_cli_emits_json_returns_error_and_never_executes_source(self):
        marker = self.root / "executed.txt"
        self.put("safe.py", f"from pathlib import Path\nPath({str(marker)!r}).write_text('ran')\n")
        self.put("broken.py", "def broken(:\n")
        script = Path(__file__).with_name("python_facts.py")
        result = subprocess.run(
            [sys.executable, "-B", str(script), str(self.root), "safe.py", "broken.py"],
            check=False, capture_output=True, text=True, encoding="utf-8",
        )
        payload = json.loads(result.stdout)
        self.assertEqual(result.returncode, 1)
        self.assertEqual(payload["errors"][0]["path"], "broken.py")
        self.assertTrue(any(f["kind"] == "call" and f["callee"] == "<dynamic>" for f in payload["facts"]))
        self.assertFalse(marker.exists())


if __name__ == "__main__":
    unittest.main()

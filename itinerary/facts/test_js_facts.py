import hashlib
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from itinerary.facts.js_facts import extract, tokenize


class JsFactsTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)

    def tearDown(self):
        self.temp.cleanup()

    def put(self, name, text, *, bom=False):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(("\ufeff" if bom else "").encode() + text.encode())
        return path

    def test_tokenizer_skips_comments_strings_regex_and_template_quasis_but_scans_interpolation(self):
        source = '''// phantom()
const s = "alsoFake()";
const t = `quasiFake() ${realCall()}`;
const r = /fake\\(\\)\\/call/gi;
/* hidden() */ actual();
'''
        tokens, error = tokenize(source)
        self.assertIsNone(error)
        calls = [tokens[i - 1].value for i, t in enumerate(tokens) if t.value == "("]
        self.assertNotIn("phantom", calls)
        self.assertNotIn("alsoFake", calls)
        self.assertNotIn("quasiFake", calls)
        self.assertNotIn("hidden", calls)
        self.assertIn("realCall", calls)
        self.assertIn("actual", calls)
        regex = next(t for t in tokens if t.kind == "regex")
        self.assertEqual((regex.line, regex.column), (4, 10))

    def test_surrogate_escape_is_unresolved_and_json_safe(self):
        self.put("surrogate.ts", 'const values = { BAD: "\\uD800" } as const;\n')
        result = extract(self.root)
        member = next(f for f in result["facts"] if f["kind"] == "enum_member")
        self.assertTrue(member["unresolved"])
        self.assertIsNone(member["value"])
        import json
        json.dumps(result, ensure_ascii=False, allow_nan=False)

    def test_regex_after_control_condition_hides_parentheses_and_calls(self):
        tokens, error = tokenize("if (ready) /fake(call\\(\\))/.test(value);\n")
        self.assertIsNone(error)
        self.assertEqual(sum(t.kind == "regex" for t in tokens), 1)
        self.assertNotIn("call", [t.value for t in tokens])

    def test_static_template_token_is_available_without_exposing_dynamic_quasis(self):
        tokens, error = tokenize('const ddl = `CREATE TABLE x (id INT)`; const x = `hidden() ${actual()}`;')
        self.assertIsNone(error)
        templates = [t.value for t in tokens if t.kind == "template"]
        self.assertEqual(templates, ["CREATE TABLE x (id INT)"])
        self.assertIn("actual", [t.value for t in tokens])
        self.assertNotIn("hidden", [t.value for t in tokens])

    def test_js_string_decoder_handles_escaped_template_delimiters(self):
        tokens, error = tokenize(r'const value = "escaped \` and \$";')
        self.assertIsNone(error)
        value = next(t.value for t in tokens if t.kind == "string")
        self.assertEqual(value, "escaped ` and $")

    def test_literal_operator_and_keyword_values_never_become_syntax(self):
        self.put("literal.js", '''const marker = "(";
const word = "export";
const label = "function";
function real() {}
real();
''')
        facts = extract(self.root)["facts"]
        self.assertEqual([f["name"] for f in facts if f["kind"] == "function"], ["real"])
        self.assertFalse(any(f["kind"] in {"import", "export"} for f in facts))
        calls = [f for f in facts if f["kind"] == "call"]
        self.assertEqual([f["callee"] for f in calls], ["real"])

    def test_jsx_text_and_attributes_do_not_create_phantom_calls(self):
        self.put("view.tsx", '''export const View = () => <div onClick={() => save()} title="nope()">
          fakeCall() <span>anotherPhantom()</span><b>{render()}</b>
        </div>;
''')
        calls = [f["callee"] for f in extract(self.root)["facts"] if f["kind"] == "call"]
        self.assertIn("save", calls)
        self.assertIn("render", calls)
        self.assertNotIn("fakeCall", calls)
        self.assertNotIn("anotherPhantom", calls)
        self.assertNotIn("nope", calls)

    def test_import_call_resolution_is_exact_and_unknown_external_stays_unresolved(self):
        self.put("src/lib.ts", "export function work() { return 1 }\nexport function other() {}\n")
        self.put("src/react.ts", "export function render() {}\n")
        self.put("src/main.ts", '''import { work as run } from "./lib";
import missing from "pkg";
import React from "react";
function caller() { run(); missing(); absent(); React(); }
''')
        result = extract(self.root)
        imports = [f for f in result["facts"] if f["kind"] == "import"]
        self.assertEqual([(f["name"], f["resolved_path"], f["unresolved"]) for f in imports],
                         [("run", "src/lib.ts", False), ("missing", None, True), ("React", None, True)])
        calls = {f["callee"]: f for f in result["facts"] if f["kind"] == "call"}
        self.assertEqual(calls["run"]["target"], "src/lib.work")
        self.assertFalse(calls["run"]["unresolved"])
        self.assertTrue(calls["missing"]["unresolved"])
        self.assertIsNone(calls["absent"]["target"])
        self.assertTrue(calls["React"]["unresolved"])

    def test_export_alias_maps_to_callable_and_default_object_stays_unresolved(self):
        self.put("src/lib.ts", '''function privateWork() {}
export { privateWork as publicWork };
export default { run: privateWork };
''')
        self.put("src/use.ts", '''import { publicWork } from "./lib";
import value from "./lib";
publicWork();
value();
''')
        calls = {f["callee"]: f for f in extract(self.root)["facts"] if f["kind"] == "call"}
        self.assertEqual(calls["publicWork"]["target"], "src/lib.privateWork")
        self.assertFalse(calls["publicWork"]["unresolved"])
        self.assertIsNone(calls["value"]["target"])
        self.assertTrue(calls["value"]["unresolved"])

    def test_multiline_import_require_and_export_facts(self):
        self.put("src/lib.ts", 'export function work() {}\n')
        self.put("src/use.ts", '''import {
  work as run
} from "./lib";
const legacy = require("./lib");
export { run };
''')
        facts = extract(self.root)["facts"]
        imports = [f for f in facts if f["kind"] == "import"]
        self.assertTrue(any(f["name"] == "run" and f["resolved_path"] == "src/lib.ts" for f in imports))
        self.assertTrue(any(f["name"] == "<require>" and f["resolved_path"] == "src/lib.ts" for f in imports))
        exports = [f for f in facts if f["kind"] == "export" and f["path"] == "src/use.ts"]
        self.assertEqual([f["name"] for f in exports], ["run"])

    def test_fastify_route_object_is_a_candidate(self):
        self.put("server.ts", 'fastify.route({ method: "POST", url: "/items", handler: createItem });\nnew Map().get("/items/1");\n')
        route = next(f for f in extract(self.root)["facts"] if f["kind"] == "route")
        self.assertEqual((route["method"], route["route"], route["handler"], route["registration"]),
                         ("POST", "/items", "createItem", "candidate"))

    def test_only_direct_arrow_initializers_become_named_functions(self):
        self.put("callbacks.js", '''const handler = (req) => process(req);
const mapped = values.map(item => item.name);
const config = { onClick: () => save() };
''')
        names = {f["name"] for f in extract(self.root)["facts"] if f["kind"] == "function"}
        self.assertIn("handler", names)
        self.assertNotIn("mapped", names)
        self.assertNotIn("config", names)

    def test_methods_chained_calls_and_shadowed_calls_are_unresolved(self):
        self.put("app.js", '''function known() {}
function outer(known) { known(); }
function invoke(obj) { obj.factory().known(); }
class Service { run() { return known(); } }
''')
        calls = [f for f in extract(self.root)["facts"] if f["kind"] == "call"]
        shadowed = next(f for f in calls if f["callee"] == "known" and f["caller"].endswith("outer"))
        chained = next(f for f in calls if f["callee"] == "<dynamic>")
        self.assertTrue(shadowed["unresolved"])
        self.assertIsNone(shadowed["target"])
        self.assertTrue(chained["unresolved"])
        self.assertIsNone(chained["target"])
        method_call = next(f for f in calls if f["callee"] == "known" and f["caller"].endswith("Service.run"))
        self.assertEqual(method_call["target"], "app.known")

    def test_anonymous_arrow_closures_and_nested_classes_do_not_leak_bindings(self):
        self.put("scope.js", '''function known() {}
items.map(known => known());
function outer() { class Inner {} }
function outside() { Inner(); }
function parent(known) { return items.map(() => known()); }
''')
        calls = [f for f in extract(self.root)["facts"] if f["kind"] == "call"]
        outside = next(f for f in calls if f["caller"].endswith("outside") and f["callee"] == "Inner")
        callbacks = [f for f in calls if "<anonymous:" in f["caller"] and f["callee"] == "known"]
        self.assertEqual(len(callbacks), 2)
        self.assertTrue(all(f["unresolved"] for f in callbacks))
        self.assertTrue(outside["unresolved"])

    def test_arrow_class_route_next_enum_state_and_stable_id_shape(self):
        self.put("src/pages/api/orders.ts", '''export enum Status { Pending = "pending", Failed = "failed" }
const choices = { OPEN: "open", CLOSED: "closed" } as const;
const handler = (req: any) => req.status === "pending";
app.get("/orders", handler);
const item = { status: "pending" };
''', bom=True)
        self.put("src/router.js", 'router.post("/items", createItem);\n')
        self.put("src/pages/api/index.ts", "export default function handler() {}\n")
        self.put("src/pages/api/indexMore.ts", "export default function handler() {}\n")
        self.put("src/pages/api/item/[id].ts", "export default function handler() {}\n")
        result = extract(self.root)
        facts = result["facts"]
        route = next(f for f in facts if f["kind"] == "route" and f["route"] == "/orders")
        self.assertEqual((route["method"], route["registration"], route["handler"]), ("GET", "candidate", "handler"))
        next_route = next(f for f in facts if f["kind"] == "route" and f["receiver"] == "Next.js pages/api" and f["path"].endswith("orders.ts"))
        self.assertEqual(next_route["route"], "/api/orders")
        page_routes = [f["route"] for f in facts if f["kind"] == "route" and f["receiver"] == "Next.js pages/api"]
        self.assertIn("/api", page_routes)
        self.assertIn("/api/indexMore", page_routes)
        self.assertIn("/api/item/[id]", page_routes)
        enum_values = {f["value"] for f in facts if f["kind"] == "enum_member"}
        self.assertEqual(enum_values, {"pending", "failed", "open", "closed"})
        self.assertEqual([f["value"] for f in facts if f["kind"] == "state_field"], ["pending"])
        fact = next(f for f in facts if f["kind"] == "function" and f["name"] == "handler")
        key = f"function\0{fact['path']}\0{fact['line']}\0{fact['column']}\0handler".encode()
        self.assertEqual(fact["id"], "js-function-" + hashlib.sha256(key).hexdigest()[:12])
        self.assertTrue(all(f["snippet"] for f in facts))

    def test_enum_expression_member_is_unresolved_without_phantom_members(self):
        self.put("values.ts", 'enum Status { Pending = "pending", Later = Status.Pending, Done = 2, Huge = 1e400, Implicit }\n')
        members = [f for f in extract(self.root)["facts"] if f["kind"] == "enum_member"]
        self.assertEqual({f["name"] for f in members}, {"Pending", "Later", "Done", "Huge", "Implicit"})
        later = next(f for f in members if f["name"] == "Later")
        self.assertTrue(later["unresolved"])
        self.assertIsNone(later["value"])
        self.assertEqual(next(f for f in members if f["name"] == "Done")["value"], 2)
        huge = next(f for f in members if f["name"] == "Huge")
        self.assertTrue(huge["unresolved"])
        self.assertIsNone(huge["value"])
        implicit = next(f for f in members if f["name"] == "Implicit")
        self.assertTrue(implicit["unresolved"])

    def test_computed_string_prefixes_are_not_asserted_as_status_or_enum_values(self):
        self.put("values.ts", '''const choices = { PENDING: "pending" + suffix } as const;
const item = { status: "pending" + suffix };
''')
        facts = extract(self.root)["facts"]
        member = next(f for f in facts if f["kind"] == "enum_member")
        state = next(f for f in facts if f["kind"] == "state_field")
        self.assertTrue(member["unresolved"])
        self.assertIsNone(member["value"])
        self.assertTrue(state["unresolved"])
        self.assertIsNone(state["value"])

    def test_literal_type_unions_and_as_const_arrays_are_choices(self):
        self.put("states.ts", '''type Status = "pending" | "done";
const choices = ["open", "closed"] as const;
''')
        choices = [f for f in extract(self.root)["facts"] if f["kind"] == "enum_member"]
        self.assertEqual({f["value"] for f in choices}, {"pending", "done", "open", "closed"})

    def test_computed_module_specifiers_do_not_resolve_literal_prefixes(self):
        self.put("lib.ts", 'export function work() {}')
        self.put("use.ts", "require('./lib' + suffix); import('./lib' + suffix); require(dynamic); import('./lib');")
        imports = [f for f in extract(self.root)["facts"] if f["path"] == "use.ts" and f["kind"] == "import"]
        self.assertEqual(len(imports), 4)
        for fact in imports:
            if fact["module"] is None:
                self.assertTrue(fact["unresolved"])
                self.assertIsNone(fact["resolved_path"])
        self.assertEqual(sum(f["module"] is None for f in imports), 3)
        self.assertEqual(next(f for f in imports if f["module"] is not None)["resolved_path"], "lib.ts")

    def test_multiline_reexports_do_not_resolve_to_matching_local_functions(self):
        self.put("other.ts", "export function work() {}")
        self.put("lib.ts", """function work() {}
export {
 work as forwarded
} from './other';
""")
        self.put("use.ts", "import {forwarded} from './lib'; forwarded();")
        facts = extract(self.root)["facts"]
        exported = next(f for f in facts if f["kind"] == "export" and f["path"] == "lib.ts")
        self.assertEqual((exported["source"], exported["resolved_path"]), ("./other", "other.ts"))
        call = next(f for f in facts if f["kind"] == "call" and f["callee"] == "forwarded")
        self.assertIsNone(call["target"])
        self.assertTrue(call["unresolved"])

    def test_errors_are_per_file_and_partial_facts_survive(self):
        self.put("good.ts", "function good() {}\n")
        self.put("bad.ts", "function before() {}\nconst x = `broken ${call()\n")
        result = extract(self.root)
        self.assertTrue(any(f["kind"] == "function" and f["name"] == "good" for f in result["facts"]))
        self.assertTrue(any(f["kind"] == "function" and f["name"] == "before" for f in result["facts"]))
        self.assertEqual(result["errors"][0]["path"], "bad.ts")
        self.assertEqual(result["errors"][0]["line"], 2)

    def test_confines_selected_paths_and_detects_external_symlink(self):
        self.put("safe.ts", "function safe() {}\n")
        with self.assertRaises(ValueError):
            extract(self.root, [self.root.parent])
        with tempfile.TemporaryDirectory() as external:
            outside = Path(external) / "outside.ts"
            outside.write_text("function secret() {}\n", encoding="utf-8")
            link = self.root / "linked.ts"
            try:
                link.symlink_to(outside)
            except OSError:
                self.skipTest("symlink creation unavailable")
            with self.assertRaises(ValueError):
                extract(self.root)


    def test_computed_route_properties_are_unresolved_and_nested_config_is_ignored(self):
        self.put("routes.ts", """app.get('/prefix' + suffix, handler);
fastify.route({url: '/x' + suffix, method: 'GET' + suffix, handler: handlers + suffix});
fastify.route({url: '/real', method: 'POST', handler, config: {url: '/fake', method: 'DELETE', handler: fake}});
fastify.route({'url': '/quoted', 'method': 'GET', handler: req => serve(req)});
""")
        routes = [f for f in extract(self.root)["facts"] if f["kind"] == "route"]
        self.assertEqual(len(routes), 4)
        by_line = {f["line"]: f for f in routes}
        for line in (1, 2):
            self.assertIsNone(by_line[line]["route"])
            self.assertTrue(by_line[line]["unresolved"])
        self.assertIsNone(by_line[2]["method"])
        self.assertIsNone(by_line[2]["handler"])
        # Shorthand handler isn't supported; no nested handler is substituted.
        self.assertEqual((by_line[3]["route"], by_line[3]["method"], by_line[3]["handler"]), ("/real", "POST", None))
        self.assertEqual((by_line[4]["route"], by_line[4]["method"], by_line[4]["handler"]), ("/quoted", "GET", "<inline>"))

    def test_as_const_computed_and_nested_values_are_not_literal_prefixes(self):
        self.put("choices.ts", """const choices = ['open' + suffix, ['nested', 'fake'], 'closed', dynamic] as const;
const object = {OPEN: 'open', GROUP: {FAKE: 'fake'}, CHOICE: choose('prefix', extra)} as const;
""")
        members = [f for f in extract(self.root)["facts"] if f["kind"] == "enum_member"]
        self.assertEqual(len(members), 7)
        self.assertEqual({f["value"] for f in members if not f["unresolved"]}, {"open", "closed"})
        self.assertTrue(all(f["value"] is None for f in members if f["unresolved"]))
        self.assertNotIn("FAKE", {f["name"] for f in members})

    def test_array_choice_ids_depend_on_source_anchor_not_token_count(self):
        self.put("choices.ts", "/*a*/const x = ['open'] as const;")
        first = next(f for f in extract(self.root)["facts"] if f["kind"] == "enum_member")
        self.put("choices.ts", "a(); const x = ['open'] as const;")
        second = next(f for f in extract(self.root)["facts"] if f["kind"] == "enum_member")
        self.assertEqual(first["column"], second["column"])
        self.assertEqual(first["id"], second["id"])

if __name__ == "__main__":
    unittest.main()

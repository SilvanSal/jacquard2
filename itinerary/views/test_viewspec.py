import copy
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

try:
    from .viewspec import validate
except ImportError:
    from viewspec import validate


def citation(path="src/example.py", line=1, snippet="pass"):
    return [{"path": path, "line": line, "snippet": snippet}]


def base(view):
    evidence_path = next((citation["path"] for element in view.get("elements", []) if isinstance(element, dict)
                          for citation in element.get("evidence", []) if isinstance(citation, dict) and isinstance(citation.get("path"), str)), "src/example.py")
    basket_ref = next((element["model_ref"] for element in view.get("elements", []) if isinstance(element, dict) and isinstance(element.get("model_ref"), str)), evidence_path)
    return {
        "problem": "A user asks how an item is added.",
        "hypotheses": ["The handler validates the item before storing it."],
        "views": [view],
        "brief_basket": [basket_ref],
        "likely_missing": [{"what": "Retry behavior", "why": "No retry evidence is linked.", "evidence": citation("tests/test_example.py", 4, "def test_add_item():")}],
    }


def sequence_view():
    return {
        "view_id": "add-sequence",
        "question": "What happens when an item is added?",
        "notation": "uml.sequence",
        "why_this_notation": "The order of calls matters.",
        "elements": [
            {"id": "ui", "kind": "lifeline", "label": "UI : AddForm", "model_ref": "file:src/example.py", "evidence": citation()},
            {"id": "store", "kind": "lifeline", "label": "store : PantryStore", "evidence": citation("src/store.py", 2, "class PantryStore:")},
            {"id": "alt", "kind": "fragment", "operator": "alt", "label": "Alternative", "operands": [
                {"guard": "[valid]", "from_order": 1, "to_order": 1},
                {"guard": "[invalid]", "from_order": 2, "to_order": 2},
            ], "evidence": citation("src/example.py", 8, "if item:")},
        ],
        "edges": [
            {"id": "m1", "kind": "message", "sort": "synch", "order": 1, "from": "ui", "to": "store", "label": "1: add(item)", "evidence": citation("src/example.py", 5, "store.add(item)")},
            {"id": "m2", "kind": "message", "sort": "reply", "order": 2, "from": "store", "to": "ui", "label": "2: validation error", "evidence": citation("src/store.py", 9, "raise ValueError")},
        ],
    }


def state_view():
    return {
        "view_id": "item-states",
        "question": "Which states can an item be in?",
        "notation": "uml.state_machine",
        "why_this_notation": "The item's lifecycle is the question.",
        "elements": [
            {"id": "i", "kind": "initial", "label": "Initial", "evidence": citation()},
            {"id": "pending", "kind": "state", "label": "pending", "model_ref": "file:src/model.py", "evidence": citation("src/model.py", 4, "status = 'pending'")},
            {"id": "done", "kind": "final", "label": "Done", "evidence": citation("src/model.py", 5, "return item")},
        ],
        "edges": [
            {"id": "t1", "kind": "transition", "from": "i", "to": "pending", "trigger": "", "evidence": citation()},
            {"id": "t2", "kind": "transition", "from": "pending", "to": "done", "label": "save [valid] / persist", "trigger": "save", "guard": "valid", "effect": "persist", "evidence": citation("src/store.py", 14, "save(item)")},
        ],
    }



def bpmn_view():
    evidence = citation("process.bpmn", 1, "process definition")
    return {
        "view_id": "dispute-process",
        "question": "How does a charge dispute move between parties?",
        "notation": "bpmn.process",
        "why_this_notation": "The process crosses two participant pools.",
        "elements": [
            {"id": "customer-pool", "kind": "pool", "label": "Customer", "evidence": evidence},
            {"id": "customer-lane", "kind": "lane", "label": "Customer", "parent": "customer-pool", "evidence": evidence},
            {"id": "s1", "kind": "start_event", "label": "Dispute opened", "trigger": "message", "parent": "customer-lane", "evidence": evidence},
            {"id": "t1", "kind": "task", "type": "user", "label": "Submit dispute", "parent": "customer-lane", "evidence": evidence},
            {"id": "e1", "kind": "end_event", "trigger": "none", "label": "Request sent", "parent": "customer-lane", "evidence": evidence},
            {"id": "bank-pool", "kind": "pool", "label": "Bank", "evidence": evidence},
            {"id": "bank-lane", "kind": "lane", "label": "Support", "parent": "bank-pool", "evidence": evidence},
            {"id": "s2", "kind": "start_event", "trigger": "message", "label": "Dispute received", "parent": "bank-lane", "evidence": evidence},
            {"id": "t2", "kind": "task", "type": "service", "label": "Review dispute", "parent": "bank-lane", "evidence": evidence},
            {"id": "e2", "kind": "end_event", "trigger": "none", "label": "Decision sent", "parent": "bank-lane", "evidence": evidence},
        ],
        "edges": [
            {"id": "f1", "kind": "sequence_flow", "from": "s1", "to": "t1", "evidence": evidence},
            {"id": "f2", "kind": "sequence_flow", "from": "t1", "to": "e1", "evidence": evidence},
            {"id": "f3", "kind": "sequence_flow", "from": "s2", "to": "t2", "evidence": evidence},
            {"id": "f4", "kind": "sequence_flow", "from": "t2", "to": "e2", "evidence": evidence},
            {"id": "m1", "kind": "message_flow", "from": "t1", "to": "t2", "evidence": evidence},
        ],
    }


def er_view():
    return {
        "view_id": "tables",
        "question": "How are orders linked to users in storage?",
        "notation": "er.diagram",
        "why_this_notation": "This asks about persisted tables and their foreign key.",
        "elements": [
            {"id": "users", "kind": "entity", "label": "users", "model_ref": "file:src/schema.sql", "attributes": [
                {"name": "id", "type": "INTEGER", "pk": True, "evidence": citation("src/schema.sql", 1, "id INTEGER PRIMARY KEY")},
            ], "evidence": citation("src/schema.sql", 1, "CREATE TABLE users")},
            {"id": "orders", "kind": "entity", "label": "orders", "attributes": [
                {"name": "id", "type": "INTEGER", "pk": True, "evidence": citation("src/schema.sql", 5, "id INTEGER PRIMARY KEY")},
                {"name": "user_id", "type": "INTEGER", "fk": True, "evidence": citation("src/schema.sql", 6, "user_id INTEGER REFERENCES users(id)")},
            ], "evidence": citation("src/schema.sql", 5, "CREATE TABLE orders")},
        ],
        "edges": [
            {"id": "orders-user", "kind": "relationship", "from": "orders", "to": "users", "label": "belongs to", "cardinality": {"from": "many", "to": "one"}, "fk_column": {"entity": "orders", "attribute": "user_id"}, "identifying": False, "evidence": citation("src/schema.sql", 6, "user_id REFERENCES users(id)")},
        ],
    }


def deployment_view(notation="c4.deployment"):
    evidence = citation("deploy.yaml", 1, "kind: Deployment")
    if notation == "c4.deployment":
        edge = {"id": "link", "kind": "relationship", "from": "app", "to": "db", "description": "queries", "protocol": "PostgreSQL", "evidence": evidence}
    else:
        edge = {"id": "link", "kind": "communication_path", "from": "app", "to": "db", "label": "PostgreSQL", "protocol": "PostgreSQL", "evidence": evidence}
    return {
        "view_id": notation.replace(".", "-"),
        "question": "Where does the application connect to storage?",
        "notation": notation,
        "why_this_notation": "The view shows deployed runtime nodes and their link.",
        "elements": [
            {"id": "host", "kind": "deployment_node", "label": "Production cluster", "technology": "Kubernetes", "environment": "production", "evidence": evidence},
            {"id": "app", "kind": "container_instance", "label": "Pantry API instance", "parent": "host", "evidence": evidence},
            {"id": "db-host", "kind": "deployment_node", "label": "Database host", "technology": "PostgreSQL", "environment": "production", "evidence": citation("deploy.yaml", 8, "kind: Database")},
            {"id": "db", "kind": "container_instance", "label": "Pantry database", "parent": "db-host", "evidence": citation("deploy.yaml", 9, "image: postgres")},
        ],
        "edges": [edge],
    }


def screen_flow_view():
    return {
        "view_id": "screen-flow",
        "question": "How does a user move from the home screen to an item?",
        "notation": "uml.state_machine",
        "why_this_notation": "Screens are states and user actions are transition triggers.",
        "elements": [
            {"id": "initial", "kind": "initial", "label": "Initial", "evidence": citation("src/app.js", 1, "renderHome()")},
            {"id": "home", "kind": "state", "label": "Home screen", "evidence": citation("src/app.js", 2, "function renderHome")},
            {"id": "item", "kind": "state", "label": "Item screen", "evidence": citation("src/app.js", 10, "function renderItem")},
        ],
        "edges": [
            {"id": "start-home", "kind": "transition", "from": "initial", "to": "home", "evidence": citation("src/app.js", 1, "renderHome()")},
            {"id": "home-item", "kind": "transition", "from": "home", "to": "item", "trigger": "tap item card", "evidence": citation("src/app.js", 14, "onClick: openItem")},
        ],
    }


class ViewSpecTests(unittest.TestCase):
    def test_valid_sequence_and_state_machine(self):
        spec = base(sequence_view())
        self.assertEqual(validate(spec), [])
        state = base(state_view())
        state["brief_basket"] = ["file:src/model.py"]
        self.assertEqual(validate(state), [])

    def test_valid_activity_c4_class_and_lineage(self):
        cases = [
            ({"view_id": "activity", "question": "How is it checked?", "notation": "uml.activity", "why_this_notation": "The branches explain the control flow.", "elements": [
                {"id": "start", "kind": "initial", "label": "Initial", "evidence": citation()},
                {"id": "check", "kind": "decision", "label": "Valid?", "evidence": citation("src/check.py", 2, "if valid:" )},
                {"id": "yes", "kind": "action", "label": "Save", "evidence": citation("src/check.py", 3, "save()")},
                {"id": "no", "kind": "action", "label": "Reject", "evidence": citation("src/check.py", 4, "reject()")},
            ], "edges": [
                {"id": "a", "kind": "control_flow", "from": "start", "to": "check", "evidence": citation()},
                {"id": "b", "kind": "control_flow", "from": "check", "to": "yes", "guard": "valid", "evidence": citation("src/check.py", 3, "if valid")},
                {"id": "c", "kind": "control_flow", "from": "check", "to": "no", "label": "[else]", "evidence": citation("src/check.py", 4, "else:")},
            ]}, "src/check.py"),
            ({"view_id": "c4", "question": "Where does the item live?", "notation": "c4.container", "why_this_notation": "This shows the system boundary.", "elements": [
                {"id": "sys", "kind": "software_system", "label": "Pantry", "evidence": citation()},
                {"id": "api", "kind": "container", "label": "API", "technology": "Flask", "parent": "sys", "evidence": citation("src/api.py", 1, "app = Flask(__name__)")},
            ], "edges": [{"id": "rel", "kind": "relationship", "from": "api", "to": "sys", "description": "stores items", "evidence": citation("src/api.py", 2, "store(item)")} ]}, "src/api.py"),
            ({"view_id": "class", "question": "What types define an item?", "notation": "uml.class", "why_this_notation": "This question concerns the data model.", "elements": [
                {"id": "item", "kind": "class", "label": "Item", "evidence": citation()},
            ], "edges": []}, "src/example.py"),
            ({"view_id": "lineage", "question": "Where does status go?", "notation": "lineage", "why_this_notation": "This traces one value through the system.", "elements": [
                {"id": "s", "kind": "source", "label": "status input", "evidence": citation()},
                {"id": "t", "kind": "transform", "label": "normalize_status", "evidence": citation("src/model.py", 2, "normalize_status(value)")},
                {"id": "out", "kind": "sink", "label": "stored status", "evidence": citation("src/store.py", 7, "item.status = status")},
            ], "edges": [{"id": "f", "kind": "flows_to", "from": "s", "to": "t", "label": "status", "evidence": citation("src/model.py", 2, "normalize_status(value)")}]}, "src/model.py"),
        ]
        for view, basket_ref in cases:
            with self.subTest(notation=view["notation"]):
                spec = base(view)
                spec["brief_basket"] = [basket_ref]
                self.assertEqual(validate(spec), [])

    def test_class_members_multiplicities_and_relationship_rules(self):
        def view(**edge):
            return {"view_id": "c", "question": "What types are there?", "notation": "uml.class", "why_this_notation": "Domain model.", "elements": [
                {"id": "a", "kind": "class", "label": "A", "evidence": citation(), "attributes": [{"name": "x", "type": "int", "visibility": "private", "evidence": citation("src/example.py", 2, "x: int")}, "y: str"],
                 "operations": [{"name": "run", "params": "", "returns": "None"}]},
                {"id": "i", "kind": "interface", "label": "I", "evidence": citation()},
                {"id": "e", "kind": "enumeration", "label": "E", "literals": ["on", {"name": "off"}], "evidence": citation()},
                {"id": "b", "kind": "class", "label": "B", "evidence": citation()},
            ], "edges": [{"id": "r", "kind": "association", "from": "a", "to": "b", "evidence": citation(), **edge}]}
        self.assertEqual(validate(base(view(multiplicity={"from": "1", "to": "0..*"}, roles={"to": "items"}, navigable="to"))), [])
        for bad in ({"multiplicity": {"middle": "1"}}, {"multiplicity": {"to": ""}}, {"roles": []}, {"navigable": "up"}):
            with self.subTest(bad=bad):
                self.assertTrue(validate(base(view(**bad))))
        self.assertTrue(any("interface it realizes" in e for e in validate(base(view(kind="realization", to="b")))))
        self.assertEqual(validate(base(view(kind="realization", to="i"))), [])
        self.assertTrue(any("generalization" in e for e in validate(base(view(kind="generalization", to="i")))))
        self.assertTrue(any("enumeration" in e for e in validate(base(view(kind="composition", to="e")))))
        broken = view()
        broken["elements"][0]["operations"] = [{"params": ""}]
        broken["elements"][2]["operations"] = ["x()"]
        broken["elements"][0]["literals"] = ["x"]
        errors = validate(base(broken))
        self.assertTrue(any("operations[0]" in e for e in errors) and any("literals, not operations" in e for e in errors) and any("only enumerations" in e for e in errors))

    def test_activity_and_lineage_flow_rules(self):
        def activity(*edges):
            return {"view_id": "a", "question": "How?", "notation": "uml.activity", "why_this_notation": "Flow.", "elements": [
                {"id": "s", "kind": "initial", "label": "start", "evidence": citation()}, {"id": "a", "kind": "action", "label": "Act", "evidence": citation()},
                {"id": "o", "kind": "object", "label": "Item", "evidence": citation()}, {"id": "f", "kind": "activity_final", "label": "end", "evidence": citation()},
                {"id": "p", "kind": "partition", "label": "Lane", "evidence": citation()}],
                "edges": [{"id": f"e{i}", "evidence": citation(), **edge} for i, edge in enumerate(edges)]}
        ok = activity({"kind": "control_flow", "from": "s", "to": "a"}, {"kind": "object_flow", "from": "a", "to": "o"}, {"kind": "control_flow", "from": "a", "to": "f"})
        self.assertEqual(validate(base(ok)), [])
        for edge, message in (({"kind": "control_flow", "from": "a", "to": "o"}, "object_flow"), ({"kind": "control_flow", "from": "f", "to": "a"}, "final node"),
                              ({"kind": "control_flow", "from": "a", "to": "s"}, "initial node"), ({"kind": "control_flow", "from": "a", "to": "p"}, "partitions")):
            with self.subTest(message=message):
                self.assertTrue(any(message in e for e in validate(base(activity(edge)))))
        layout = copy.deepcopy(ok)
        layout["layout"] = "diagonal"
        self.assertTrue(any("layout" in e for e in validate(base(layout))))
        lineage = {"view_id": "l", "question": "Where?", "notation": "lineage", "why_this_notation": "A value.", "elements": [
            {"id": "s", "kind": "source", "label": "in", "evidence": citation()}, {"id": "t", "kind": "transform", "label": "f", "evidence": citation()},
            {"id": "k", "kind": "sink", "label": "out", "evidence": citation()}],
            "edges": [{"id": "x", "kind": "flows_to", "from": "k", "to": "t", "label": "v", "evidence": citation()}, {"id": "y", "kind": "flows_to", "from": "t", "to": "s", "label": "v", "evidence": citation()}]}
        errors = validate(base(lineage))
        self.assertTrue(any("sink has no outgoing" in e for e in errors) and any("source has no incoming" in e for e in errors))
        backwards = copy.deepcopy(lineage)
        backwards["edges"] = [{"id": "x", "kind": "flows_to", "from": "t", "to": "s", "label": "v", "evidence": citation()}]
        self.assertTrue(any("lineage must flow from source" in e for e in validate(base(backwards))))

    def test_er_nullable_must_be_boolean(self):
        view = er_view()
        view["elements"][0]["attributes"][0]["nullable"] = "no"
        self.assertTrue(any("nullable" in e for e in validate(base(view))))
        view["elements"][0]["attributes"][0]["nullable"] = False
        self.assertEqual(validate(base(view)), [])

    def test_missing_evidence_is_rejected_even_when_uncertain(self):
        spec = base(sequence_view())
        spec["views"][0]["elements"][0].pop("evidence")
        spec["views"][0]["uncertainties"] = [{"what": "Maybe a queue exists", "why": "No file evidence found."}]
        errors = validate(spec)
        self.assertTrue(any("elements[0].evidence" in error for error in errors))

    def test_fact_ids_must_exist_when_catalog_provided(self):
        spec = base(sequence_view())
        spec["views"][0]["elements"][0]["evidence"] = ["fact:missing"]
        self.assertTrue(any("require a readable facts catalog" in error for error in validate(spec)))
        facts = {"facts": [{"id": "fact:known", "kind": "function", "path": "src/example.py", "line": 1}]}
        self.assertTrue(any("unknown fact id" in error for error in validate(spec, facts)))
        spec["views"][0]["elements"][0]["evidence"] = ["fact:known"]
        self.assertEqual(validate(spec, facts), [])

    def test_inferred_items_require_reason_and_confidence(self):
        spec = base(sequence_view())
        spec["views"][0]["edges"][0]["inferred"] = True
        self.assertTrue(any("inferred edges require" in error for error in validate(spec)))
        spec["views"][0]["edges"][0].update(reason="Resolved by following the call.", confidence="high")
        self.assertEqual(validate(spec), [])

    def test_transition_label_grammar_rejects_malformed_labels(self):
        spec = base(state_view())
        spec["views"][0]["edges"][1]["label"] = "save [valid / persist"
        self.assertTrue(any("malformed guard brackets" in error for error in validate(spec)))
        spec["views"][0]["edges"][1]["label"] = "save [valid] / persist / again"
        self.assertTrue(any("effect separator" in error for error in validate(spec)))

    def test_sequence_order_and_fragment_ranges_are_strict(self):
        spec = base(sequence_view())
        spec["views"][0]["edges"][0]["order"] = 2
        spec["views"][0]["edges"][1]["order"] = 1
        errs = validate(spec)
        self.assertTrue(any("ascending order" in error for error in errs))
        spec = base(sequence_view())
        spec["views"][0]["elements"][2]["operands"][0]["to_order"] = 3
        self.assertTrue(any("exceeds the sequence" in error for error in validate(spec)))

    def test_region_initials_parent_cycles_and_endpoints(self):
        spec = base(state_view())
        spec["views"][0]["elements"].append({"id": "orphan", "kind": "state", "label": "Nested", "parent": "pending", "evidence": citation()})
        errs = validate(spec)
        self.assertTrue(any("parent 'pending' requires exactly one initial" in error for error in errs))
        spec["views"][0]["elements"][0]["parent"] = "pending"
        spec["views"][0]["elements"][1]["parent"] = "i"
        self.assertTrue(any("cycle" in error for error in validate(spec)))

    def test_branches_and_basket_need_evidenced_references(self):
        spec = base(sequence_view())
        spec["brief_basket"] = ["file:src/unrelated.py"]
        self.assertTrue(any("does not match" in error for error in validate(spec)))
        view = {"view_id": "activity", "question": "Which route is taken?", "notation": "uml.activity", "elements": [
            {"id": "d", "kind": "decision", "label": "Ready?", "evidence": citation()},
            {"id": "a", "kind": "action", "label": "Go", "evidence": citation()},
            {"id": "b", "kind": "action", "label": "Stop", "evidence": citation()},
        ], "edges": [
            {"id": "x", "kind": "control_flow", "from": "d", "to": "a", "evidence": citation()},
            {"id": "y", "kind": "control_flow", "from": "d", "to": "b", "evidence": citation()},
        ]}
        self.assertTrue(any("needs a guard" in error for error in validate(base(view))))

    def test_malformed_json_shapes_return_errors_without_raising(self):
        for bad in [None, [], {"views": [None], "problem": [], "hypotheses": {}, "brief_basket": {}, "likely_missing": [1]},
                    {"problem": "x", "hypotheses": ["x"], "views": [{"view_id": [], "notation": [], "elements": [None], "edges": [{"from": []}]}], "brief_basket": ["x"], "likely_missing": [None]}]:
            with self.subTest(bad=bad):
                self.assertTrue(validate(bad))

    def test_completion_and_initial_transition_rules(self):
        spec = base(state_view())
        transitions = spec["views"][0]["edges"]
        transitions[0]["effect"] = "initialize"
        transitions[1].pop("label")
        transitions[1].pop("trigger")
        transitions[1].pop("guard")
        transitions[1].pop("effect")
        self.assertEqual(validate(spec), [])
        transitions[0]["trigger"] = "invented"
        self.assertTrue(any("initial transition cannot have a trigger" in error for error in validate(spec)))

    def test_cli_rejects_duplicate_json_keys_and_nonstandard_numbers(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "bad.json"
            script = Path(__file__).with_name("viewspec.py")
            for contents in ['{"problem":"x","problem":"y"}', '{"x":NaN}']:
                path.write_text(contents, encoding="utf-8")
                result = subprocess.run([sys.executable, str(script), str(path)], capture_output=True, text=True)
                self.assertEqual(result.returncode, 1)
                self.assertTrue(result.stderr.strip())

    def test_screen_flow_uses_states_and_user_action_triggers(self):
        self.assertEqual(validate(base(screen_flow_view())), [])

    def test_bpmn_process_pools_flows_and_reachability(self):
        spec = base(bpmn_view())
        self.assertEqual(validate(spec), [])
        bad = copy.deepcopy(spec)
        bad["views"][0]["edges"][0]["to"] = "t2"
        errors = validate(bad)
        self.assertTrue(any("sequence_flow endpoints must be in the same pool" in error for error in errors))
        bad = copy.deepcopy(spec)
        bad["views"][0]["edges"][4]["to"] = "t1"
        self.assertTrue(any("message_flow endpoints must be in different pools" in error for error in validate(bad)))

    def test_bpmn_black_box_pool_needs_no_start_event(self):
        spec = base(bpmn_view())
        view = spec["views"][0]
        view["elements"] = view["elements"][:5] + [{"id": "bank-pool", "kind": "pool", "label": "Black box bank", "evidence": citation()}]
        view["edges"] = [
            {"id": "f1", "kind": "sequence_flow", "from": "s1", "to": "t1", "evidence": citation()},
            {"id": "f2", "kind": "sequence_flow", "from": "t1", "to": "e1", "evidence": citation()},
            {"id": "m1", "kind": "message_flow", "from": "t1", "to": "bank-pool", "evidence": citation()},
        ]
        spec["brief_basket"] = ["process.bpmn"]
        self.assertEqual(validate(spec), [])

    def test_bpmn_exclusive_gateway_has_conditions_and_one_default(self):
        spec = base(bpmn_view())
        view = spec["views"][0]
        view["elements"] = [
            {"id": "p", "kind": "pool", "label": "Process", "evidence": citation()},
            {"id": "s", "kind": "start_event", "label": "Start", "trigger": "none", "parent": "p", "evidence": citation()},
            {"id": "g", "kind": "exclusive_gateway", "label": "Approved?", "parent": "p", "evidence": citation()},
            {"id": "a", "kind": "task", "type": "service", "label": "Approve", "parent": "p", "evidence": citation()},
            {"id": "b", "kind": "task", "type": "service", "label": "Reject", "parent": "p", "evidence": citation()},
            {"id": "e", "kind": "end_event", "trigger": "none", "label": "Done", "parent": "p", "evidence": citation()},
        ]
        view["edges"] = [
            {"id": "1", "kind": "sequence_flow", "from": "s", "to": "g", "evidence": citation()},
            {"id": "2", "kind": "sequence_flow", "from": "g", "to": "a", "guard": "approved", "evidence": citation()},
            {"id": "3", "kind": "sequence_flow", "from": "g", "to": "b", "default": True, "evidence": citation()},
            {"id": "4", "kind": "sequence_flow", "from": "a", "to": "e", "evidence": citation()},
            {"id": "5", "kind": "sequence_flow", "from": "b", "to": "e", "evidence": citation()},
        ]
        spec["brief_basket"] = ["src/example.py"]
        self.assertEqual(validate(spec), [])
        view["edges"][2].pop("default")
        self.assertTrue(any("exactly one default" in error for error in validate(spec)))

    def test_bpmn_event_gateway_targets_catch_event_or_receive_task(self):
        spec = base(bpmn_view())
        view = spec["views"][0]
        e = citation("process.bpmn", 1, "process definition")
        view["elements"] = [
            {"id": "p", "kind": "pool", "label": "Process", "evidence": e},
            {"id": "s", "kind": "start_event", "label": "Start", "trigger": "none", "parent": "p", "evidence": e},
            {"id": "g", "kind": "event_based_gateway", "label": "Wait for event", "parent": "p", "evidence": e},
            {"id": "timer", "kind": "intermediate_event", "label": "Timer", "trigger": "timer", "parent": "p", "evidence": e},
            {"id": "message", "kind": "intermediate_event", "label": "Message", "trigger": "message", "parent": "p", "evidence": e},
            {"id": "a", "kind": "task", "type": "user", "label": "Review", "parent": "p", "evidence": e},
            {"id": "b", "kind": "task", "type": "receive", "label": "Receive response", "parent": "p", "evidence": e},
            {"id": "end-a", "kind": "end_event", "label": "Timer handled", "trigger": "none", "parent": "p", "evidence": e},
            {"id": "end-b", "kind": "end_event", "label": "Message handled", "trigger": "none", "parent": "p", "evidence": e},
        ]
        view["edges"] = [
            {"id": "1", "kind": "sequence_flow", "from": "s", "to": "g", "evidence": e},
            {"id": "2", "kind": "sequence_flow", "from": "g", "to": "timer", "evidence": e},
            {"id": "3", "kind": "sequence_flow", "from": "g", "to": "message", "evidence": e},
            {"id": "4", "kind": "sequence_flow", "from": "timer", "to": "a", "evidence": e},
            {"id": "5", "kind": "sequence_flow", "from": "message", "to": "b", "evidence": e},
            {"id": "6", "kind": "sequence_flow", "from": "a", "to": "end-a", "evidence": e},
            {"id": "7", "kind": "sequence_flow", "from": "b", "to": "end-b", "evidence": e},
        ]
        spec["brief_basket"] = ["process.bpmn"]
        self.assertEqual(validate(spec), [])
        view["edges"][1]["to"] = "a"
        self.assertTrue(any("event_based_gateway branches must lead" in error for error in validate(spec)))

    def test_bpmn_rejects_unsupported_event_contexts_and_message_endpoints(self):
        spec = base(bpmn_view())
        spec["views"][0]["elements"][2]["trigger"] = "error"
        self.assertTrue(any("error is supported only on end events" in error for error in validate(spec)))
        spec = base(bpmn_view())
        spec["views"][0]["elements"][4]["trigger"] = "timer"
        self.assertTrue(any("timer is not supported on end events" in error for error in validate(spec)))
        spec = base(bpmn_view())
        spec["views"][0]["edges"][4]["to"] = "bank-lane"
        self.assertTrue(any("message_flow endpoints must be pools, tasks, subprocesses or events" in error for error in validate(spec)))

    def test_bpmn_alternative_starts_need_explicit_triggers(self):
        spec = base(bpmn_view())
        view = spec["views"][0]
        view["elements"] = [e for e in view["elements"] if e["id"] in {"customer-pool", "customer-lane", "s1", "t1", "e1"}]
        view["elements"].append({"id": "s0", "kind": "start_event", "label": "Timer start", "trigger": "timer", "parent": "customer-lane", "evidence": citation()})
        view["edges"] = [
            {"id": "f1", "kind": "sequence_flow", "from": "s1", "to": "t1", "evidence": citation()},
            {"id": "f2", "kind": "sequence_flow", "from": "s0", "to": "t1", "evidence": citation()},
            {"id": "f3", "kind": "sequence_flow", "from": "t1", "to": "e1", "evidence": citation()},
        ]
        # The existing message-triggered start and explicit timer start form an evidenced alternative.
        self.assertEqual(validate(spec), [])
        view["elements"][2]["trigger"] = "none"
        self.assertTrue(any("multiple starts" in error for error in validate(spec)))

    def test_bpmn_subprocess_has_an_independent_start_and_end(self):
        spec = base(bpmn_view())
        view = spec["views"][0]
        e = citation("process.bpmn", 1, "process definition")
        view["elements"] = [
            {"id": "p", "kind": "pool", "label": "Process", "evidence": e},
            {"id": "s", "kind": "start_event", "label": "Start", "trigger": "none", "parent": "p", "evidence": e},
            {"id": "sub", "kind": "subprocess", "label": "Review", "parent": "p", "evidence": e},
            {"id": "done", "kind": "end_event", "label": "Done", "trigger": "none", "parent": "p", "evidence": e},
            {"id": "sub-start", "kind": "start_event", "label": "Review starts", "trigger": "none", "parent": "sub", "evidence": e},
            {"id": "task", "kind": "task", "type": "user", "label": "Check details", "parent": "sub", "evidence": e},
            {"id": "sub-end", "kind": "end_event", "label": "Review ends", "trigger": "none", "parent": "sub", "evidence": e},
        ]
        view["edges"] = [
            {"id": "a", "kind": "sequence_flow", "from": "s", "to": "sub", "evidence": e},
            {"id": "b", "kind": "sequence_flow", "from": "sub", "to": "done", "evidence": e},
            {"id": "c", "kind": "sequence_flow", "from": "sub-start", "to": "task", "evidence": e},
            {"id": "d", "kind": "sequence_flow", "from": "task", "to": "sub-end", "evidence": e},
        ]
        self.assertEqual(validate(spec), [])
        view["edges"].pop()
        self.assertTrue(any("has no path to an end event" in error for error in validate(spec)))

    def test_er_attributes_and_relationship_metadata_require_evidence(self):
        spec = base(er_view())
        self.assertEqual(validate(spec), [])
        bad = copy.deepcopy(spec)
        bad["views"][0]["edges"][0]["cardinality"]["to"] = "several"
        self.assertTrue(any("cardinality.to" in error for error in validate(bad)))
        bad = copy.deepcopy(spec)
        bad["views"][0]["elements"][1]["attributes"][1].pop("evidence")
        self.assertTrue(any("attributes[1].evidence" in error for error in validate(bad)))
        bad = copy.deepcopy(spec)
        bad["views"][0]["elements"][1]["attributes"][1]["fk"] = False
        self.assertTrue(any("must be marked fk=true" in error for error in validate(bad)))

    def test_c4_and_uml_deployment_kinds_and_parenting(self):
        for notation in ("c4.deployment", "uml.deployment"):
            with self.subTest(notation=notation):
                spec = base(deployment_view(notation))
                self.assertEqual(validate(spec), [])
                bad = copy.deepcopy(spec)
                bad["views"][0]["elements"][0].pop("environment")
                self.assertTrue(any("deployment nodes require environment" in error for error in validate(bad)))
        bad = base(deployment_view("uml.deployment"))
        bad["views"][0]["edges"][0]["kind"] = "relationship"
        self.assertTrue(any("not allowed for uml.deployment" in error for error in validate(bad)))

    def test_sequence_order_can_come_from_canonical_numbered_labels(self):
        spec = base(sequence_view())
        for edge in spec["views"][0]["edges"]:
            edge.pop("order")
        self.assertEqual(validate(spec), [])
        self.assertTrue(all("order" not in edge for edge in spec["views"][0]["edges"]))
        spec["views"][0]["edges"][0]["label"] = "2: add(item)"
        spec["views"][0]["edges"][1]["label"] = "1: validation error"
        self.assertTrue(any("listed in ascending order" in error for error in validate(spec)))

    def test_sequence_creation_and_deletion_lifetimes(self):
        spec = base(sequence_view())
        spec["views"][0]["edges"][1]["sort"] = "create"
        spec["views"][0]["edges"][1]["from"] = "ui"
        spec["views"][0]["edges"][1]["to"] = "store"
        self.assertTrue(any("participate in earlier messages" in error for error in validate(spec)))
        spec = base(sequence_view())
        spec["views"][0]["edges"][0]["sort"] = "delete"
        self.assertTrue(any("after it is deleted" in error for error in validate(spec)))

    def test_empty_likely_missing_list_is_allowed(self):
        spec = base(sequence_view())
        spec["likely_missing"] = []
        self.assertEqual(validate(spec), [])

    def test_invalid_fact_catalog_is_rejected(self):
        spec = base(sequence_view())
        errors = validate(spec, {"facts": [{"id": "broken", "kind": "function", "path": "../escape.py", "line": 0}]})
        self.assertTrue(any("facts[0].path" in error for error in errors))
        self.assertTrue(any("facts[0].line" in error for error in errors))

    def test_inline_source_citations_must_be_relative_and_confined(self):
        spec = base(sequence_view())
        for path in ("../outside.py", "src/../../outside.py", "/etc/passwd", "C:/outside.py", "\\\\server\\share\\x.py"):
            with self.subTest(path=path):
                spec["views"][0]["elements"][0]["evidence"] = citation(path)
                errors = validate(spec)
                self.assertTrue(any("path must be project-relative" in e for e in errors), errors)

    def test_cli_accepts_multiple_specs_and_globs(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            first = root / "one.json"
            second = root / "two.json"
            first.write_text(json.dumps(base(sequence_view())), encoding="utf-8")
            second.write_text(json.dumps(base(state_view())), encoding="utf-8")
            script = Path(__file__).with_name("viewspec.py")
            result = subprocess.run([sys.executable, str(script), str(root / "*.json")], capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(result.stdout.count(": valid"), 2)

    def test_basket_accepts_allowed_model_ids_but_nothing_invented(self):
        spec = base(sequence_view())
        spec["brief_basket"] = ["file:src/example.py", "decision:REQ-03"]
        self.assertTrue(any("'decision:REQ-03'" in error for error in validate(spec)))
        self.assertEqual(validate(spec, None, ["decision:REQ-03", "criterion:E-03.1"]), [])
        self.assertEqual(validate(spec, allowed_ids={"decision:REQ-03"}), [])
        spec["brief_basket"] = ["decision:REQ-03", "decision:INVENTED"]
        errors = validate(spec, None, ["decision:REQ-03"])
        self.assertEqual(len(errors), 1)
        self.assertIn("'decision:INVENTED'", errors[0])
        for junk in (None, [], [None, 3, ""], "decision:REQ-03", {"x": 1}):
            self.assertTrue(isinstance(validate(spec, None, junk), list))

    def test_basket_accepts_file_ids_of_cited_paths(self):
        spec = base(sequence_view())
        spec["brief_basket"] = ["file:src/store.py", "src/store.py"]
        self.assertEqual(validate(spec), [])
        spec["brief_basket"] = ["file:src/never_cited.py"]
        self.assertTrue(validate(spec))

    def test_likely_missing_needs_evidence_like_any_element(self):
        spec = base(sequence_view())
        spec["likely_missing"] = [{"what": "config/rounding.yaml", "why": "defines rounding mode; no file links to it"}]
        self.assertTrue(any(error.startswith("likely_missing[0].evidence") for error in validate(spec)))
        spec["likely_missing"][0]["evidence"] = []
        self.assertTrue(any(error.startswith("likely_missing[0].evidence") for error in validate(spec)))
        spec["likely_missing"][0]["evidence"] = citation("src/billing/service.py", 88, "ROUNDING = load('rounding.yaml')")
        self.assertEqual(validate(spec), [])
        facts = {"facts": [{"id": "py-call-1", "kind": "call", "path": "src/billing/service.py", "line": 88}]}
        for form in ("py-call-1", {"fact_id": "py-call-1"}):
            spec["likely_missing"][0]["evidence"] = [form]
            self.assertEqual(validate(spec, facts), [], form)
        spec["likely_missing"][0]["evidence"] = ["py-call-unknown"]
        self.assertTrue(any("unknown fact id" in error for error in validate(spec, facts)))

    def test_cli_allow_ids_and_forward_slash_paths(self):
        script = Path(__file__).with_name("viewspec.py")
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            spec = base(sequence_view())
            spec["brief_basket"] = ["file:src/example.py", "decision:REQ-03"]
            good, bad = root / "views" / "good.json", root / "views" / "bad.json"
            good.parent.mkdir()
            good.write_text(json.dumps(spec), encoding="utf-8")
            spec["brief_basket"] = ["decision:NOPE"]
            bad.write_text(json.dumps(spec), encoding="utf-8")
            pattern = str(root / "views" / "*.json")          # native separators: backslashes on Windows
            run = lambda *extra: subprocess.run([sys.executable, str(script), pattern, *extra], capture_output=True, text=True)
            plain = run()
            self.assertEqual(plain.returncode, 1)
            self.assertNotIn("\\", plain.stdout + plain.stderr)
            self.assertIn(f"{root.as_posix()}/views/good.json: brief_basket[1]", plain.stderr)
            listed = run("--allow-ids", "decision:REQ-03, criterion:E-03.1")
            self.assertEqual(listed.returncode, 1, "bad.json still names an id that is not allowed")
            self.assertIn(f"{root.as_posix()}/views/good.json: valid", listed.stdout)
            self.assertNotIn("good.json: brief_basket", listed.stderr)
            self.assertIn("bad.json: brief_basket[0]", listed.stderr)
            self.assertNotIn("\\", listed.stdout + listed.stderr)
            bad.unlink()
            ids_file = root / "ids.json"
            ids_file.write_text(json.dumps(["decision:REQ-03"]), encoding="utf-8")
            from_file = run("--allow-ids", f"@{ids_file}")
            self.assertEqual(from_file.returncode, 0, from_file.stderr)
            ids_file.write_text("decision:REQ-03" + chr(10) + "criterion:E-03.1" + chr(10), encoding="utf-8")
            self.assertEqual(run("--allow-ids", f"@{ids_file}").returncode, 0)
            missing = run("--allow-ids", f"@{root / 'nope.txt'}")
            self.assertEqual(missing.returncode, 1)
            self.assertIn("--allow-ids", missing.stderr)


if __name__ == "__main__":
    unittest.main()

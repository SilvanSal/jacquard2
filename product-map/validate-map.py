#!/usr/bin/env python3
"""validate-map.py — the executable backstop for the UX Intelligence Map.

The schemas, approval status, and release gate used to be *declarative* — they
described the rules in prose/YAML but nothing enforced them; correctness depended
on agents following instructions honestly. This turns the load-bearing rules into
code that fails loudly:

  1. SCHEMA VALIDATION  — every record validates against its formal JSON Schema
     (schemas/*.schema.yaml). Uses `jsonschema` if installed; otherwise a built-in
     minimal validator covering the subset the schemas use (so it still runs on a
     bare machine, the same rule as validate-state.py).
  2. RELEASE GATE       — `--gate FILE [FILE...]` evaluates a qa_run and/or ergonomic_diff
     and prints Release Ready / Needs Human Review / Blocked (exit 0/1/2). Only
     DETERMINISTIC, evidence-backed results (assertion pass/fail, axe violations,
     visual-snapshot diffs, console/network errors, required workflows executed) can
     produce Blocked or Release Ready. LLM-judged findings (ergonomic-diff judgments,
     anything without `source: deterministic` + `evidence`) are advisory: they can
     only raise Needs Human Review. The gate checks the *logic*; it cannot prove the
     recorded results are truthful.
  3. APPROVAL           — a pattern/object is approved ONLY if its id is in the human
     approval ledger (`approvals.yaml`, written by the orchestrator after the operator
     approves in chat; subagent writes are denied by a hook). A record whose own
     `status` claims approved/human_reviewed without a ledger entry is an ERROR in
     --check-approval and a WARN in plain validation.
  4. REFERENTIAL CLOSURE — best-effort report of id references with no defining
     record. WARN by default (the shipped examples are an illustrative, admittedly
     incomplete slice); promote to errors with --strict-refs on a real record set.

Usage:
  python3 validate-map.py                    # self-test: validate schemas + examples/
  python3 validate-map.py --records DIR      # validate a real product's records
  python3 validate-map.py --gate qa-run.yaml [ergonomic-diff.yaml]
  python3 validate-map.py --check-approval packet.yaml [--records DIR] [--approvals FILE]
  python3 validate-map.py --strict-refs      # unresolved references become errors

Records: *.yaml and *.yml under --records. Exit codes: 0 = ok (warnings allowed);
1 = validation/approval errors or Needs-Human gate; 2 = Blocked gate or a usage error.
"""
from __future__ import annotations
import argparse
import re
import sys
from pathlib import Path

try:
    import yaml
except ImportError:
    sys.stderr.write(
        "validate-map: PyYAML is required (pip install pyyaml). "
        "The schemas and records are YAML.\n")
    sys.exit(2)

try:
    import jsonschema  # optional; richer errors when present
    _HAVE_JSONSCHEMA = True
except ImportError:
    _HAVE_JSONSCHEMA = False

HERE = Path(__file__).resolve().parent


# --------------------------------------------------------------------------- #
# YAML loading
# --------------------------------------------------------------------------- #
def load_docs(path: Path) -> list:
    """Return the non-empty YAML documents in a file (handles --- streams)."""
    with path.open(encoding="utf-8") as fh:
        return [d for d in yaml.safe_load_all(fh) if d is not None]


# --------------------------------------------------------------------------- #
# Built-in minimal JSON Schema validator (fallback when jsonschema is absent).
# Covers exactly the constructs the product-map schemas use.
# --------------------------------------------------------------------------- #
def _type_ok(t: str, data) -> bool:
    if t == "object":  return isinstance(data, dict)
    if t == "array":   return isinstance(data, list)
    if t == "string":  return isinstance(data, str)
    if t == "integer": return isinstance(data, int) and not isinstance(data, bool)
    if t == "number":  return isinstance(data, (int, float)) and not isinstance(data, bool)
    if t == "boolean": return isinstance(data, bool)
    if t == "null":    return data is None
    return True


def _resolve(schema, root):
    if isinstance(schema, dict) and "$ref" in schema:
        parts = schema["$ref"].lstrip("#/").split("/")
        node = root
        for p in parts:
            node = node[p]
        return node
    return schema


def _builtin_validate(schema, data, root, path, errors):
    schema = _resolve(schema, root)
    if "type" in schema:
        t = schema["type"]
        types = t if isinstance(t, list) else [t]
        if not any(_type_ok(x, data) for x in types):
            errors.append(f"{path}: expected type {t}, got {type(data).__name__}")
            return
    if "const" in schema and data != schema["const"]:
        errors.append(f"{path}: expected const {schema['const']!r}, got {data!r}")
    if "enum" in schema and data not in schema["enum"]:
        errors.append(f"{path}: {data!r} not in enum {schema['enum']}")
    if "minLength" in schema and isinstance(data, str) and len(data) < schema["minLength"]:
        errors.append(f"{path}: string shorter than minLength {schema['minLength']}")
    if "minimum" in schema and _type_ok("number", data) and data < schema["minimum"]:
        errors.append(f"{path}: {data} < minimum {schema['minimum']}")
    if isinstance(data, dict):
        props = schema.get("properties", {})
        for req in schema.get("required", []):
            if req not in data:
                errors.append(f"{path}: missing required property '{req}'")
        ap = schema.get("additionalProperties", True)
        for k, v in data.items():
            if k in props:
                _builtin_validate(props[k], v, root, f"{path}.{k}", errors)
            elif ap is False:
                errors.append(f"{path}: additional property '{k}' not allowed")
            elif isinstance(ap, dict):
                _builtin_validate(ap, v, root, f"{path}.{k}", errors)
        if "minProperties" in schema and len(data) < schema["minProperties"]:
            errors.append(f"{path}: fewer than minProperties {schema['minProperties']}")
    if isinstance(data, list):
        if "minItems" in schema and len(data) < schema["minItems"]:
            errors.append(f"{path}: fewer than minItems {schema['minItems']}")
        if "maxItems" in schema and len(data) > schema["maxItems"]:
            errors.append(f"{path}: more than maxItems {schema['maxItems']}")
        if "items" in schema:
            for i, item in enumerate(data):
                _builtin_validate(schema["items"], item, root, f"{path}[{i}]", errors)


def validate_against(schema: dict, data, label: str) -> list[str]:
    if _HAVE_JSONSCHEMA:
        errs = []
        validator = jsonschema.Draft202012Validator(schema)
        for e in sorted(validator.iter_errors(data), key=lambda e: list(e.path)):
            loc = "/".join(str(p) for p in e.path) or "(root)"
            errs.append(f"{label}: {loc}: {e.message}")
        return errs
    errs: list[str] = []
    _builtin_validate(schema, data, schema, label, errs)
    return errs


# --------------------------------------------------------------------------- #
# Schema registry
# --------------------------------------------------------------------------- #
def load_schemas(schema_dir: Path) -> dict[str, dict]:
    """Map schema_type -> schema dict, keyed by each schema's `title`."""
    registry: dict[str, dict] = {}
    for p in sorted(schema_dir.glob("*.schema.yaml")):
        docs = load_docs(p)
        if not docs:
            continue
        schema = docs[0]
        if "$schema" not in schema or "title" not in schema:
            continue  # not a per-record JSON Schema (e.g. the 00 registry)
        registry[schema["title"]] = schema
    return registry


# --------------------------------------------------------------------------- #
# Primary-id extraction + reference scan (for referential closure)
# --------------------------------------------------------------------------- #
PRIMARY_ID_PATH = {
    "product_ontology": ["product", "id"],
    "capture_profile": ["capture_profile", "id"],
    "mapping_job": ["mapping_job", "id"],
    "doc_source": ["doc_source", "id"],
    "page_map": ["page", "id"],
    "layout_map": ["layout", "id"],
    "screenshot_map": ["screenshot", "id"],
    "dom_css_component_map": ["map", "id"],
    "ui_element": ["element", "id"],
    "ui_action": ["action", "id"],
    "page_state": ["state", "id"],
    "workflow_map": ["workflow", "id"],
    "pattern_rule": ["pattern", "id"],
    "docs_app_code_alignment": ["alignment", "id"],
    "verification_assertion": ["assertion", "id"],
    "test_environment_profile": ["test_environment", "id"],
    "qa_run": ["qa_run", "id"],
    "generation_context_packet": ["generation_context", "id"],
    "ergonomic_diff": ["ergonomic_diff", "id"],
    "governance_record": ["governance", "object_id"],
}

# Keys whose string values are references to another record/id.
REF_KEYS = {
    "page_id", "state_id", "workflow_id", "action_id", "element_id", "region_id",
    "primary_action_id", "capture_profile_id", "layout_id", "screenshot_id",
    "on_activate", "page_ids", "doc_ids", "linked_pages", "linked_states",
    "linked_patterns", "impacted_pages", "impacted_workflows", "impacted_patterns",
    "source_docs", "verification_assertions", "required_assertions", "layout_refs",
    "screenshot_refs", "layout_maps", "screenshot_maps", "workflows", "patterns",
    "pages", "assertions",
}
ID_PREFIX = re.compile(
    r"^(page|workflow|pattern|element|action|state|shot|layout|doc|component|"
    r"region|domcss|alignment|assert|profile|env_profile|seed|genctx|ergodiff|"
    r"qa|job|form|field|entry|step|group|check|failure)\.")


def get_path(d: dict, path: list[str]):
    node = d
    for k in path:
        if not isinstance(node, dict) or k not in node:
            return None
        node = node[k]
    return node


def collect_defined_ids(doc: dict) -> set[str]:
    """Every id this document DEFINES: its primary id plus inline-declared ids."""
    ids: set[str] = set()
    st = doc.get("schema_type")
    if st in PRIMARY_ID_PATH:
        pid = get_path(doc, PRIMARY_ID_PATH[st])
        if isinstance(pid, str):
            ids.add(pid)
    if st == "global_ux_contract":
        for r in doc.get("global_ux_contract", []) or []:
            if isinstance(r, dict) and isinstance(r.get("id"), str):
                ids.add(r["id"])

    # Inline definitions: any key literally naming a thing this record introduces.
    define_keys = {"id", "region_id", "field_id", "step_id", "group_id", "node_id",
                   "form_id", "object_id"}

    def walk(node):
        if isinstance(node, dict):
            for k, v in node.items():
                if k in define_keys and isinstance(v, str) and ID_PREFIX.match(v):
                    ids.add(v)
                walk(v)
        elif isinstance(node, list):
            for it in node:
                walk(it)
    walk(doc)
    return ids


def collect_references(doc: dict) -> set[str]:
    refs: set[str] = set()

    def add(v):
        if isinstance(v, str) and ID_PREFIX.match(v):
            refs.add(v)
        elif isinstance(v, list):
            for it in v:
                add(it)

    def walk(node):
        if isinstance(node, dict):
            for k, v in node.items():
                if k in REF_KEYS:
                    add(v)
                walk(v)
        elif isinstance(node, list):
            for it in node:
                walk(it)
    walk(doc)
    return refs


# --------------------------------------------------------------------------- #
# Release gate — deterministic evaluation (rules documented in qa/release_gate.yaml)
# --------------------------------------------------------------------------- #
GATE_VERSION = 2


class Gate:
    """Accumulates gate signals. `blocked` only from deterministic, evidenced
    results; everything judged by an LLM can only set `needs_human`."""

    def __init__(self, kind: str):
        self.kind = kind
        self.blocked = self.needs_human = False
        self.det_pass = 0          # evidenced deterministic passes (basis for Ready)
        self.reasons: list[str] = []
        self.stated = None

    def block(self, msg):
        self.blocked = True
        self.reasons.append(msg)

    def human(self, msg):
        self.needs_human = True
        self.reasons.append(msg)


def _has_evidence(ev) -> bool:
    if isinstance(ev, str):
        return bool(ev.strip())
    return isinstance(ev, list) and any(isinstance(x, str) and x.strip() for x in ev)


def _deterministic(entry) -> bool:
    """A finding counts as deterministic only if self-declared AND it cites a tool
    artifact (trace, axe report, test output). Unmarked/unevidenced = advisory."""
    return (isinstance(entry, dict) and entry.get("source") == "deterministic"
            and _has_evidence(entry.get("evidence")))


def _fail_signal(g: Gate, label: str, entry: dict, severity_error: bool = True):
    """A failing finding: Blocked if deterministic+evidenced+error severity, else advisory."""
    if _deterministic(entry) and severity_error:
        g.block(f"{label} failed (deterministic)")
    elif _deterministic(entry):
        g.human(f"{label} failed (deterministic, warning severity)")
    else:
        g.human(f"{label} failed - advisory only (not deterministic/evidenced), needs a human")


def _count_signal(g: Gate, label: str, count, evidence):
    if isinstance(count, int) and count > 0:
        if _has_evidence(evidence):
            g.block(f"{label}: {count} (deterministic)")
        else:
            g.human(f"{label}: {count} reported without evidence - advisory, needs a human")


def evaluate_gate(doc: dict):
    st = doc.get("schema_type")
    if st == "qa_run":
        return _gate_qa_run(doc)
    if st == "ergonomic_diff":
        return _gate_ergonomic_diff(doc)
    return None


def _gate_qa_run(doc: dict) -> Gate:
    g = Gate("qa_run")
    results = doc.get("results") or {}
    rg = doc.get("release_gate") or {}
    plan = doc.get("test_plan") or {}
    required = [x for x in (plan.get("required_assertions") or []) if isinstance(x, str)]
    impacted_wf = [x for x in ((doc.get("change_analysis") or {}).get("impacted_workflows") or [])
                   if isinstance(x, str)]

    # 1. assertion results (verification_assertion pass/fail)
    executed_ids: set[str] = set()
    executed_wf: set[str] = set()
    for a in results.get("assertions") or []:
        if not isinstance(a, dict):
            continue
        aid, status = a.get("assertion_id", "?"), a.get("status")
        sev_err = a.get("severity", "error") == "error"
        if status == "fail":
            _fail_signal(g, f"assertion '{aid}'", a, sev_err)
        elif status == "skipped":
            g.human(f"assertion '{aid}' skipped")
        elif status == "pass" and _deterministic(a):
            g.det_pass += 1
        if _deterministic(a) and status in ("pass", "fail"):
            executed_ids.add(aid)
            if isinstance(a.get("workflow_id"), str):
                executed_wf.add(a["workflow_id"])
    for aid in required:
        if aid not in executed_ids:
            g.human(f"required assertion '{aid}' has no deterministic result (untested scope)")
    for wf in impacted_wf:
        if wf not in executed_wf:
            g.human(f"impacted workflow '{wf}' not executed "
                    f"(no deterministic assertion result carrying workflow_id)")

    # 2. console / network
    cn = results.get("console_network")
    if not isinstance(cn, dict):
        g.human("console/network results not recorded")
    else:
        _count_signal(g, "console errors", cn.get("console_errors_count", 0), cn.get("evidence"))
        _count_signal(g, "failed network requests", cn.get("failed_network_requests_count", 0),
                      cn.get("evidence"))

    # 3. accessibility (axe) - must be recorded to be Ready
    ax = results.get("accessibility")
    if not isinstance(ax, dict):
        g.human("accessibility (axe) results not recorded")
    else:
        _count_signal(g, "critical accessibility violations", ax.get("critical_violations", 0),
                      ax.get("evidence"))
        if ax.get("serious_violations", 0) > 0:
            g.human(f"serious accessibility violations: {ax['serious_violations']}")

    # 4. visual snapshot diffs - only if configured
    vs = results.get("visual_snapshots")
    if isinstance(vs, dict) and vs.get("configured"):
        _count_signal(g, "visual snapshot diffs", vs.get("diffs_count", 0), vs.get("evidence"))

    # 5. advisory inputs: bugs, stated verdict, policy triggers (can only raise Needs Human)
    for b in results.get("bugs_found") or []:
        if isinstance(b, dict) and (b.get("id") or b.get("title")):
            g.human(f"bug reported: {b.get('title') or b.get('id')}")
    verdict = results.get("verdict")
    if verdict == "needs_human":
        g.human("results.verdict == needs_human")
    elif verdict == "fail" and not g.blocked:
        g.human("results.verdict == fail is a stated judgment with no deterministic failure "
                "behind it - advisory")
    for r in rg.get("human_required_reasons") or []:
        g.human(f"human-required: {r}")
    if rg.get("auto_promote_allowed") is False:
        g.human("auto_promote_allowed == false")
    g.stated = rg.get("recommended_status")
    return g


def _gate_ergonomic_diff(doc: dict) -> Gate:
    """Ergonomic diffs are LLM judgments: advisory by default. An entry can only
    block if it is marked `source: deterministic` and cites `evidence`."""
    g = Gate("ergonomic_diff")
    for section in ("global_rule_results", "workflow_impact", "layout_impact"):
        for name, val in (doc.get(section) or {}).items():
            if isinstance(val, dict) and val.get("status") == "fail":
                _fail_signal(g, f"{section} '{name}'", val)
    for reg in doc.get("changed_regions") or []:
        if not isinstance(reg, dict):
            continue
        if reg.get("status") == "disallowed":
            _fail_signal(g, f"region '{reg.get('region_id')}' change (disallowed)", reg)
        elif reg.get("status") == "needs_review":
            g.human(f"region '{reg.get('region_id')}' needs review")
    if doc.get("human_review_questions"):
        g.human("human_review_questions present")
    return g


def combine_gates(gates: list) -> tuple:
    reasons: list[str] = []
    multi = len(gates) > 1
    for g in gates:
        reasons += [f"[{g.kind}] {r}" if multi else r for r in g.reasons]
    if any(g.blocked for g in gates):
        return "Blocked", reasons
    if any(g.needs_human for g in gates):
        return "Needs Human Review", reasons
    if not any(g.det_pass > 0 for g in gates):
        reasons.append("no evidenced deterministic pass recorded - ergonomic/LLM judgments alone "
                       "can never make a change Release Ready (pass the qa_run too)")
        return "Needs Human Review", reasons
    return "Release Ready", reasons


# --------------------------------------------------------------------------- #
# Approval — the human approval ledger is the ONLY source of approval
# --------------------------------------------------------------------------- #
LEDGER_NAME = "approvals.yaml"
CLAIMED = ("approved", "human_reviewed")


def load_ledger(path: Path, schemas: dict) -> tuple:
    """Return ({object_id: entry}, errors). A missing file is an empty ledger."""
    if not path.is_file():
        return {}, []
    docs = load_docs(path)
    if not docs or not isinstance(docs[0], dict):
        return {}, [f"approval ledger {path.name} is empty or not a mapping"]
    doc = docs[0]
    errs: list[str] = []
    if doc.get("schema_type") != "approval_ledger":
        errs.append(f"approval ledger {path.name}: schema_type must be 'approval_ledger'")
    elif "approval_ledger" in schemas:
        errs += validate_against(schemas["approval_ledger"], doc, path.name)
    entries = {e["object_id"]: e for e in doc.get("approvals") or []
               if isinstance(e, dict) and isinstance(e.get("object_id"), str)}
    return entries, errs


def self_claimed(records: list) -> dict:
    """ids whose OWN record says approved/human_reviewed (a string any agent can write)."""
    claimed: dict[str, str] = {}
    for doc in records:
        st = doc.get("schema_type")
        if st == "pattern_rule":
            pat = doc.get("pattern") or {}
            if pat.get("status") in CLAIMED and isinstance(pat.get("id"), str):
                claimed[pat["id"]] = f"pattern_rule status={pat['status']}"
        elif st == "governance_record":
            oid = (doc.get("governance") or {}).get("object_id")
            status = (doc.get("review") or {}).get("status")
            if status in CLAIMED and isinstance(oid, str):
                claimed[oid] = f"governance_record review.status={status}"
    return claimed


def deprecated_ids(records: list) -> set:
    out: set[str] = set()
    for doc in records:
        st = doc.get("schema_type")
        if st == "pattern_rule" and (doc.get("pattern") or {}).get("status") == "deprecated":
            out.add(doc["pattern"]["id"])
        elif st == "governance_record" and (doc.get("review") or {}).get("status") == "deprecated":
            out.add((doc.get("governance") or {}).get("object_id"))
    return out


def approved_pattern_ids(records: list, ledger: dict) -> set:
    """Approved = present in the ledger and not deprecated. A record's own `status` is ignored."""
    return set(ledger) - deprecated_ids(records)


# --------------------------------------------------------------------------- #
# Record loading
# --------------------------------------------------------------------------- #
def load_records(src_dir: Path) -> list:
    out = []
    files = sorted(q for q in src_dir.rglob("*") if q.is_file() and q.suffix in (".yaml", ".yml"))
    for p in files:
        for doc in load_docs(p):
            if isinstance(doc, dict):
                out.append((p, doc))
    return out


# --------------------------------------------------------------------------- #
# main
# --------------------------------------------------------------------------- #
def main() -> int:
    ap = argparse.ArgumentParser(description="Validate the UX Intelligence Map.")
    ap.add_argument("--root", default=str(HERE), help="product-map root (default: script dir)")
    ap.add_argument("--records", default=None, help="dir of records to validate (default: <root>/examples)")
    ap.add_argument("--gate", nargs="+", default=None, metavar="FILE",
                    help="evaluate the release gate for qa_run and/or ergonomic_diff file(s); worst result wins")
    ap.add_argument("--check-approval", default=None, help="check a generation_context_packet's cited patterns are approved")
    ap.add_argument("--approvals", default=None,
                    help=f"human approval ledger (default: <records>/{LEDGER_NAME}; absent = nothing approved)")
    ap.add_argument("--strict-refs", action="store_true", help="treat unresolved id references as errors")
    args = ap.parse_args()

    root = Path(args.root).resolve()
    schema_dir = root / "schemas"
    records_dir = Path(args.records).resolve() if args.records else root / "examples"

    schemas = load_schemas(schema_dir)
    if not schemas:
        sys.stderr.write(f"validate-map: no *.schema.yaml found in {schema_dir}\n")
        return 2
    engine = "jsonschema" if _HAVE_JSONSCHEMA else "built-in"

    ledger_path = Path(args.approvals).resolve() if args.approvals else records_dir / LEDGER_NAME

    # ---- gate mode ----
    if args.gate:
        gates = []
        for f in args.gate:
            docs = load_docs(Path(f))
            if not docs:
                sys.stderr.write(f"validate-map: gate file {f} has no document.\n")
                return 2
            g = evaluate_gate(docs[0])
            if g is None:
                sys.stderr.write(f"validate-map: --gate expects a qa_run or ergonomic_diff, "
                                 f"got '{docs[0].get('schema_type')}' ({f})\n")
                return 2
            for e in validate_against(schemas[g.kind], docs[0], Path(f).name):
                g.human(f"record fails its schema (cannot be trusted): {e}")
            gates.append(g)
        status, reasons = combine_gates(gates)
        print(f"Release gate: {status}")
        for r in reasons:
            print(f"  - {r}")
        for g in gates:
            if g.stated and g.stated != status:
                print(f"  ! the {g.kind}'s stated recommended_status is '{g.stated}' but the "
                      f"deterministic evaluation says '{status}'.")
        return {"Release Ready": 0, "Needs Human Review": 1, "Blocked": 2}[status]

    # ---- approval mode ----
    if args.check_approval:
        records = [d for _, d in load_records(records_dir)]
        ledger, lerrs = load_ledger(ledger_path, schemas)
        approved = approved_pattern_ids(records, ledger)
        docs = load_docs(Path(args.check_approval))
        packet = docs[0] if docs else {}
        cited = ((packet.get("included_context") or {}).get("patterns")) or []
        bad = [p for p in cited if p not in approved]
        claims = {k: v for k, v in self_claimed(records).items() if k not in ledger}
        note = "" if ledger_path.is_file() else " - NOT FOUND, nothing is approved"
        print(f"Approval check ({len(approved)} approved id(s) in ledger {ledger_path.name}{note}):")
        for p in cited:
            print(f"  {'OK  ' if p in approved else 'FAIL'} {p}")
        for e in lerrs:
            print(f"ERROR {e}")
        for k, why in sorted(claims.items()):
            print(f"ERROR '{k}' claims approval in its own record ({why}) but has no ledger entry - "
                  f"agent-written status is not approval")
        if bad:
            print(f"\n{len(bad)} cited pattern(s) have no entry in the approval ledger. "
                  f"A coding agent must not use them.")
        if bad or claims or lerrs:
            return 1
        print("All cited patterns are ledger-approved.")
        return 0

    # ---- default: validate schemas self-consistency + all records ----
    print(f"validate-map: engine={engine}, schemas={len(schemas)}, records from {records_dir}/")
    errors: list[str] = []
    warns: list[str] = []

    # Schemas themselves are well-formed JSON Schema?
    if _HAVE_JSONSCHEMA:
        for name, sch in schemas.items():
            try:
                jsonschema.Draft202012Validator.check_schema(sch)
            except jsonschema.SchemaError as e:
                errors.append(f"schema '{name}' is not valid JSON Schema: {e.message}")

    records = load_records(records_dir)
    validated = skipped = 0
    defined_ids: set[str] = set()
    all_refs: set[str] = set()
    for path, doc in records:
        st = doc.get("schema_type")
        if not st:
            skipped += 1
            continue  # manifests/indexes (e.g. task_create_full_example.yaml)
        try:
            rel = path.relative_to(root)
        except ValueError:  # --records outside the product-map dir (the normal real-project case)
            rel = path.relative_to(records_dir)
        if st not in schemas:
            errors.append(f"{rel}: unknown schema_type '{st}' (no matching schema)")
            continue
        errs = validate_against(schemas[st], doc, str(rel))
        errors.extend(errs)
        validated += 1
        if st != "approval_ledger":
            defined_ids |= collect_defined_ids(doc)
            all_refs |= collect_references(doc)

    # Approval ledger (an explicit --approvals file outside the records dir is validated too).
    ledger, lerrs = load_ledger(ledger_path, schemas)
    if args.approvals and ledger_path.parent != records_dir:
        errors.extend(lerrs)
    for k, why in sorted(self_claimed([d for _, d in records]).items()):
        if k not in ledger:
            warns.append(f"'{k}' claims approval in its own record ({why}) but has no entry in "
                         f"{LEDGER_NAME} - not approved (--check-approval will ERROR)")

    # Gate spec in sync with the code?
    gate_yaml = root / "qa" / "release_gate.yaml"
    if gate_yaml.is_file():
        gv = (load_docs(gate_yaml) or [{}])[0].get("gate_version")
        if gv != GATE_VERSION:
            warns.append(f"qa/release_gate.yaml gate_version={gv} but validate-map.py implements {GATE_VERSION}")

    # Referential closure (best-effort).
    unresolved = sorted(r for r in all_refs if r not in defined_ids)
    for r in unresolved:
        msg = f"referential closure: '{r}' is referenced but no record defines it"
        (errors if args.strict_refs else warns).append(msg)

    for w in warns:
        print(f"WARN  {w}")
    for e in errors:
        print(f"ERROR {e}")
    print(f"\nvalidate-map: {validated} record(s) validated, {skipped} non-record file(s) "
          f"skipped, {len(errors)} error(s), {len(warns)} warning(s).")
    if not args.strict_refs and unresolved:
        print("      (referential-closure gaps are WARN by default - the shipped examples are an "
              "illustrative slice. Use --strict-refs on a real product's record set.)")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())

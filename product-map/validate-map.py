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
  2. RELEASE GATE       — `--gate FILE` deterministically evaluates a qa_run or
     ergonomic_diff and prints Release Ready / Needs Human Review / Blocked, with
     an exit code (0/1/2). No agent judgement in the loop.
  3. APPROVAL           — `--check-approval FILE` verifies every pattern a
     generation_context_packet cites is backed by an APPROVED pattern_rule (or an
     approved governance_record). An unapproved/unknown pattern is an error.
  4. REFERENTIAL CLOSURE — best-effort report of id references with no defining
     record. WARN by default (the shipped examples are an illustrative, admittedly
     incomplete slice); promote to errors with --strict-refs on a real record set.

Usage:
  python3 validate-map.py                    # self-test: validate schemas + examples/
  python3 validate-map.py --records DIR      # validate a real product's records
  python3 validate-map.py --gate qa_run.yaml
  python3 validate-map.py --check-approval packet.yaml [--records DIR]
  python3 validate-map.py --strict-refs      # unresolved references become errors

Exit codes: 0 = ok (warnings allowed); 1 = validation/approval errors or
Needs-Human gate; 2 = Blocked gate or a usage error.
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
# Release gate — deterministic evaluation
# --------------------------------------------------------------------------- #
def evaluate_gate(doc: dict):
    """Return (status, reasons, stated_status_or_None). status is one of
    'Release Ready' | 'Needs Human Review' | 'Blocked'."""
    st = doc.get("schema_type")
    reasons: list[str] = []
    blocked = needs_human = False

    if st == "qa_run":
        results = doc.get("results", {}) or {}
        cn = results.get("console_network", {}) or {}
        rg = doc.get("release_gate", {}) or {}
        verdict = results.get("verdict")
        if verdict == "fail":
            blocked = True; reasons.append("results.verdict == fail")
        if cn.get("console_errors_count", 0) > 0:
            blocked = True; reasons.append("console errors present")
        if cn.get("failed_network_requests_count", 0) > 0:
            blocked = True; reasons.append("failed network requests present")
        for r in rg.get("human_required_reasons", []) or []:
            needs_human = True; reasons.append(f"human-required: {r}")
        if verdict == "needs_human":
            needs_human = True; reasons.append("results.verdict == needs_human")
        if rg.get("auto_promote_allowed") is False and not blocked:
            needs_human = True; reasons.append("auto_promote_allowed == false")
        stated = rg.get("recommended_status")
    elif st == "ergonomic_diff":
        for name, val in (doc.get("global_rule_results", {}) or {}).items():
            if isinstance(val, dict) and val.get("status") == "fail":
                blocked = True; reasons.append(f"global rule '{name}' failed")
        for name, val in (doc.get("workflow_impact", {}) or {}).items():
            if isinstance(val, dict) and val.get("status") == "fail":
                blocked = True; reasons.append(f"workflow '{name}' failed")
        for reg in doc.get("changed_regions", []) or []:
            if reg.get("status") == "disallowed":
                blocked = True; reasons.append(f"region '{reg.get('region_id')}' change disallowed")
            elif reg.get("status") == "needs_review":
                needs_human = True; reasons.append(f"region '{reg.get('region_id')}' needs review")
        if doc.get("human_review_questions"):
            needs_human = True; reasons.append("human_review_questions present")
        stated = None
    else:
        return None, [f"--gate expects a qa_run or ergonomic_diff, got '{st}'"], None

    status = "Blocked" if blocked else ("Needs Human Review" if needs_human else "Release Ready")
    return status, reasons, stated


# --------------------------------------------------------------------------- #
# Approval
# --------------------------------------------------------------------------- #
def approved_pattern_ids(records: list[dict]) -> set[str]:
    approved: set[str] = set()
    for doc in records:
        st = doc.get("schema_type")
        if st == "pattern_rule":
            pat = doc.get("pattern", {}) or {}
            if pat.get("status") in ("approved", "human_reviewed") and isinstance(pat.get("id"), str):
                approved.add(pat["id"])
        elif st == "governance_record":
            gov = doc.get("governance", {}) or {}
            review = doc.get("review", {}) or {}
            if review.get("status") in ("approved", "human_reviewed") and isinstance(gov.get("object_id"), str):
                approved.add(gov["object_id"])
    return approved


# --------------------------------------------------------------------------- #
# Record loading
# --------------------------------------------------------------------------- #
def load_records(src_dir: Path) -> list[tuple[Path, dict]]:
    out = []
    for p in sorted(src_dir.rglob("*.yaml")):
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
    ap.add_argument("--gate", default=None, help="evaluate the release gate for a qa_run / ergonomic_diff file")
    ap.add_argument("--check-approval", default=None, help="check a generation_context_packet's cited patterns are approved")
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

    # ---- gate mode ----
    if args.gate:
        docs = load_docs(Path(args.gate))
        if not docs:
            sys.stderr.write("validate-map: gate file has no document.\n"); return 2
        status, reasons, stated = evaluate_gate(docs[0])
        if status is None:
            sys.stderr.write("validate-map: " + "; ".join(reasons) + "\n"); return 2
        print(f"Release gate: {status}")
        for r in reasons:
            print(f"  - {r}")
        if stated and stated != status:
            print(f"  ! record's stated recommended_status is '{stated}' but the "
                  f"deterministic evaluation says '{status}'.")
        return {"Release Ready": 0, "Needs Human Review": 1, "Blocked": 2}[status]

    # ---- approval mode ----
    if args.check_approval:
        records = [d for _, d in load_records(records_dir)]
        approved = approved_pattern_ids(records)
        docs = load_docs(Path(args.check_approval))
        packet = docs[0] if docs else {}
        cited = ((packet.get("included_context") or {}).get("patterns")) or []
        bad = [p for p in cited if p not in approved]
        print(f"Approval check ({len(approved)} approved pattern(s) in {records_dir.name}/):")
        for p in cited:
            print(f"  {'OK  ' if p in approved else 'FAIL'} {p}")
        if bad:
            print(f"\n{len(bad)} cited pattern(s) are not backed by an approved "
                  f"pattern_rule/governance_record. A coding agent must not use them.")
            return 1
        print("All cited patterns are approved.")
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
        rel = path.relative_to(root)
        if st not in schemas:
            errors.append(f"{rel}: unknown schema_type '{st}' (no matching schema)")
            continue
        errs = validate_against(schemas[st], doc, str(rel))
        errors.extend(errs)
        validated += 1
        defined_ids |= collect_defined_ids(doc)
        all_refs |= collect_references(doc)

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

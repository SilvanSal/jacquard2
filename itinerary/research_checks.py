"""Optional, research-only Caramel projection; normal imports use the standard library.

Explicit export runs this file in Caramel's interpreter. It never invokes a model,
provider, subprocess or network client. Browser reads only inspect bounded files.
Binding manifest: {"schema": 1, "bindings": [{"view_file": "specs/...json",
"view_id": "...", "element_id": "...", "claim_path": ".../F-...md",
"task": {"device_family": "...", "silicon_revision": "A", "as_of": "2026-10-10"}}]}.
Claim/corpus/source paths are relative to the explicitly supplied Caramel root.
"""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path, PureWindowsPath
import re
import sys
import tempfile
import threading

STATE = "specs/.pipeline-state/"
PREFERENCES = STATE + "itinerary-research-checks.json"
ASSESSMENTS = STATE + "itinerary-research-assessments.json"
PROVIDER = STATE + "itinerary-research-provider.json"
MAX_JSON = 2 * 1024 * 1024
MAX_INPUT = 8 * 1024 * 1024
MAX_FILES = 256
MAX_RESULTS = 128
MAX_TOTAL = 32 * 1024 * 1024
DIGEST = re.compile(r"[0-9a-f]{64}\Z")
COLLECTION = re.compile(r"stage-[a-z0-9-]+\Z")
_PREFERENCE_LOCK = threading.RLock()


def confined(root, relative):
    root = Path(root).resolve()
    if (not isinstance(relative, str) or not relative or "\x00" in relative
            or PureWindowsPath(relative).drive or relative.startswith(("/", "\\"))
            or any(p in ("", ".", "..") for p in relative.replace("\\", "/").split("/"))):
        raise ValueError("expected a confined relative input path")
    path = (root / relative.replace("\\", "/")).resolve()
    if not path.is_relative_to(root):
        raise ValueError("input leaves project root")
    return path


def _bytes(path, limit=MAX_INPUT):
    with Path(path).open("rb") as handle:
        raw = handle.read(limit + 1)
    if len(raw) > limit:
        raise ValueError("input exceeds size limit")
    return raw


def _pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate JSON key")
        result[key] = value
    return result


def _json(path):
    def invalid(value):
        raise ValueError("non-finite JSON number")
    try:
        value = json.loads(_bytes(path, MAX_JSON).decode("utf-8-sig"),
                           object_pairs_hook=_pairs, parse_constant=invalid)
    except RecursionError as exc:
        raise ValueError("JSON nesting exceeds limit") from exc
    if not isinstance(value, dict) or type(value.get("schema")) is not int or value["schema"] != 1:
        raise ValueError("expected schema 1 JSON object")
    return value


def _atomic(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    data = (json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n").encode("utf-8")
    if len(data) > MAX_JSON:
        raise ValueError("result exceeds size limit")
    fd, name = tempfile.mkstemp(prefix=".research-", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(name, path)
    finally:
        if os.path.exists(name):
            os.unlink(name)


def preferences(project) -> dict:
    """Return collection -> bool; malformed preferences fail closed."""
    try:
        enabled = _json(confined(project, PREFERENCES)).get("enabled")
        if (not isinstance(enabled, dict) or len(enabled) > MAX_RESULTS
                or any(not COLLECTION.fullmatch(k) or type(v) is not bool for k, v in enabled.items())):
            return {}
        return enabled
    except (OSError, ValueError, UnicodeError, TypeError):
        return {}


def set_enabled(project, collection_id, enabled):
    if not isinstance(collection_id, str) or not COLLECTION.fullmatch(collection_id):
        raise ValueError("invalid research collection id")
    if type(enabled) is not bool:
        raise ValueError("enabled must be a boolean")
    with _PREFERENCE_LOCK:
        values = preferences(project)
        values[collection_id] = enabled
        _atomic(confined(project, PREFERENCES), {"schema": 1, "enabled": values})
    return values


def statement(element):
    """Exact summary when present, otherwise exact label; never normalize prose."""
    value = element.get("summary") if "summary" in element else element.get("label")
    if not isinstance(value, str) or not value:
        raise ValueError("finding needs an exact summary or label")
    return value


def statement_sha256(element):
    return hashlib.sha256(statement(element).encode("utf-8")).hexdigest()


def adapter_sha256():
    return hashlib.sha256(_bytes(Path(__file__))).hexdigest()


def _strings(value, name, maximum=128):
    if not isinstance(value, list) or len(value) > maximum or any(not isinstance(x, str) or len(x) > 16000 for x in value):
        raise ValueError("invalid " + name)
    return list(value)


def _task(value):
    if not isinstance(value, dict) or set(value) - {"device_family", "silicon_revision", "as_of"}:
        raise ValueError("invalid task scope")
    for key, item in value.items():
        if item is not None and (not isinstance(item, str) or len(item) > 500):
            raise ValueError("invalid task dimension")
        if key == "as_of" and item is not None:
            from datetime import date
            date.fromisoformat(item)
    return value


def _fallback(status, diagnostic):
    return {"status": status, "label": "Assessment out of date" if status == "stale" else "Assessment unavailable",
            "eligible": False, "failing_items": [], "review_notes": [], "checked_by": None,
            "independent": False, "applicability": "unassessed", "scope_exclusion": None,
            "task": {}, "scope": {}, "conditions": [], "assumptions": [], "checked_at": None,
            "claim_id": None, "claim_text": None, "validation_errors": [], "evidence": [], "diagnostics": [diagnostic], "provenance": {}, "input_hashes": []}


def _normalize(row):
    required = {"claim_id", "claim_text", "eligible", "independent", "checked_by", "scope_exclusion",
                "failing_items", "review_notes", "task", "scope", "conditions", "assumptions", "checked_at",
                "provenance", "inputs", "validation_errors", "diagnostics"}
    if not required <= row.keys():
        raise ValueError("assessment fields missing")
    for key in ("claim_id", "claim_text", "checked_at"):
        if not isinstance(row[key], str) or not row[key] or len(row[key]) > 16000:
            raise ValueError("invalid assessment text")
    datetime.fromisoformat(row["checked_at"].replace("Z", "+00:00"))
    for key in ("eligible", "independent"):
        if type(row[key]) is not bool:
            raise ValueError("invalid assessment boolean")
    for key in ("checked_by", "scope_exclusion"):
        if row[key] is not None and (not isinstance(row[key], str) or len(row[key]) > 16000):
            raise ValueError("invalid review metadata")
    for key in ("failing_items", "review_notes", "assumptions", "validation_errors", "diagnostics"):
        _strings(row[key], key)
    conditions = row["conditions"]
    if isinstance(conditions, str):
        conditions = [conditions]
    _strings(conditions, "conditions")
    _task(row["task"])
    scope = row["scope"]
    if not isinstance(scope, dict) or set(scope) - {"device_family", "silicon_revisions", "condition", "valid_from", "valid_to"}:
        raise ValueError("invalid scope")
    for key, value in scope.items():
        if key == "silicon_revisions":
            _strings(value, key)
        elif value is not None and (not isinstance(value, str) or len(value) > 16000):
            raise ValueError("invalid scope text")
    provenance = row["provenance"]
    if not isinstance(provenance, dict) or set(provenance) - {"provider", "corpus", "finding", "policy"}:
        raise ValueError("invalid provenance")
    if provenance.get("provider") != "caramel" or any(not isinstance(v, str) or len(v) > 1000 for v in provenance.values()):
        raise ValueError("invalid provider provenance")
    for key in ("corpus", "finding"):
        if key in provenance:
            # Provenance is browser-visible and may carry only relative provider identifiers.
            confined(Path.cwd(), provenance[key])
    # Saved statuses never establish positivity; failures and freshness are checked independently.
    eligible = row["eligible"] and not row["failing_items"] and not row["validation_errors"]
    result = {k: row[k] for k in required - {"inputs"}}
    result["eligible"] = eligible
    result["conditions"] = conditions
    result["diagnostics"] = row["diagnostics"] + row["validation_errors"]
    result["status"] = "pass" if eligible else "review"
    result["label"] = "Caramel checks pass" if eligible else "Needs review"
    result["applicability"] = "excluded" if row["scope_exclusion"] else "unassessed"
    if row["scope_exclusion"]:
        result["label"] = "Outside selected scope"
    result["input_hashes"] = []
    evidence = row.get("evidence", [])
    if not isinstance(evidence, list) or len(evidence) > 128:
        raise ValueError("invalid assessment evidence")
    result["evidence"] = []
    for item in evidence:
        if not isinstance(item, dict) or set(item) - {"source_id", "locator", "excerpt_sha256", "passage", "entailment"}:
            raise ValueError("invalid evidence entry")
        for key in ("source_id", "locator", "excerpt_sha256", "passage"):
            if item.get(key) is not None and (not isinstance(item[key], str) or len(item[key]) > 16000):
                raise ValueError("invalid evidence text")
        entailment = item.get("entailment")
        if entailment is not None and (not isinstance(entailment, dict) or set(entailment) - {"verdict", "method", "model", "checked_at"}
                or any(v is not None and (not isinstance(v, str) or len(v) > 1000) for v in entailment.values())):
            raise ValueError("invalid recorded entailment")
        result["evidence"].append(item)
    return result


def _inventory(root, relative, pattern):
    """Bounded, confined directory membership; arbitrary globs are never accepted."""
    if pattern not in {"*.md", "S-*.md", "*.py"}:
        raise ValueError("invalid inventory pattern")
    directory = confined(root, relative)
    if not directory.is_dir():
        raise FileNotFoundError("provider inventory directory is unavailable")
    names = []
    for path in directory.glob(pattern):
        name = path.relative_to(Path(root).resolve()).as_posix()
        confined(root, name)
        names.append(name)
        if len(names) > MAX_FILES:
            raise ValueError("provider inventory exceeds file count limit")
    return sorted(names)


def _freshness(project, row, provider):
    inputs = row.get("inputs")
    if not isinstance(inputs, list) or not inputs or len(inputs) > MAX_FILES:
        raise ValueError("missing assessment fingerprints")
    roles, seen, total, hashes = set(), set(), 0, []
    external_root = None
    external_paths = [item.get("provider_path") for item in inputs if isinstance(item, dict) and "provider_path" in item]
    if external_paths:
        if not provider or not isinstance(provider.get("root"), str):
            return "unavailable", "Caramel provider root is unavailable", []
        external_root = Path(provider["root"]).resolve()
        if not external_root.is_dir():
            return "unavailable", "Caramel provider root is unavailable", []
        inventories = row.get("inventories")
        if not isinstance(inventories, list) or not inventories or len(inventories) > 3:
            raise ValueError("missing provider directory inventories")
        inventory_names, directories, inventory_total = set(), set(), 0
        for inventory in inventories:
            if not isinstance(inventory, dict) or set(inventory) != {"path", "glob", "files"}:
                raise ValueError("invalid provider inventory")
            relative, pattern, files = inventory["path"], inventory["glob"], inventory["files"]
            _strings(files, "inventory files", MAX_FILES)
            directory = confined(external_root, relative)
            key = (relative, pattern)
            if key in directories:
                raise ValueError("duplicate provider inventory")
            directories.add(key)
            inventory_total += len(files)
            if inventory_total > MAX_FILES or files != sorted(set(files)):
                raise ValueError("invalid inventory membership")
            for name in files:
                if confined(external_root, name).parent != directory:
                    raise ValueError("inventory file leaves selected directory")
            if _inventory(external_root, relative, pattern) != files:
                return "stale", "Caramel corpus, sources or checker file inventory changed", []
            inventory_names.update(files)
        if any(not isinstance(name, str) for name in external_paths) or set(external_paths) != inventory_names:
            raise ValueError("provider fingerprints do not cover directory inventories")
    for item in inputs:
        if not isinstance(item, dict) or set(item) - {"path", "sha256", "role", "provider_path"}:
            raise ValueError("invalid fingerprint")
        if not isinstance(item.get("sha256"), str) or not DIGEST.fullmatch(item["sha256"]):
            raise ValueError("invalid input hash")
        path = confined(project, item.get("path"))
        if item["path"] in seen:
            raise ValueError("duplicate input fingerprint")
        seen.add(item["path"])
        roles.add(item.get("role"))
        raw = _bytes(path)
        total += len(raw)
        if total > MAX_TOTAL:
            raise ValueError("assessment inputs exceed total limit")
        if hashlib.sha256(raw).hexdigest() != item["sha256"]:
            return "stale", "Assessment input changed", []
        if "provider_path" in item:
            original = _bytes(confined(external_root, item["provider_path"]))
            if hashlib.sha256(original).hexdigest() != item["sha256"]:
                return "stale", "Caramel input or checker policy changed", []
        hashes.append({"path": item["path"], "sha256": item["sha256"], "role": item.get("role")})
    if not {"claim", "binding", "policy"} <= roles:
        raise ValueError("claim, binding and policy fingerprints required")
    return None, None, hashes


def load_assessments(project, view: dict, view_file: str) -> dict:
    """Return bound finding IDs only, with conservative render-ready assessment data."""
    if view.get("perspective") != "research" or view.get("notation") != "research.network":
        return {}
    findings = {e.get("id"): e for e in view.get("elements", []) if isinstance(e, dict) and e.get("kind") == "finding"}
    try:
        confined(project, view_file)
        artifact = _json(confined(project, ASSESSMENTS))
        rows = artifact.get("results")
        if not isinstance(rows, list) or len(rows) > MAX_RESULTS:
            raise ValueError("invalid assessment results")
    except FileNotFoundError:
        return {}
    except (OSError, ValueError, TypeError, UnicodeError):
        return {eid: _fallback("unavailable", "Assessment artifact is invalid") for eid in findings}
    try:
        provider = _json(confined(project, PROVIDER))
    except (OSError, ValueError, TypeError, UnicodeError):
        provider = None
    output = {}
    for row in rows:
        if not isinstance(row, dict) or row.get("view_file") != view_file or row.get("view_id") != view.get("view_id"):
            continue
        eid = row.get("element_id")
        if not isinstance(eid, str) or eid not in findings:
            continue
        if eid in output:
            output[eid] = _fallback("unavailable", "Duplicate statement binding")
            continue
        try:
            normalized = _normalize(row)
            if row.get("adapter_sha256") != adapter_sha256():
                normalized.update(status="stale", label="Assessment out of date", eligible=False)
                normalized["diagnostics"].append("Research assessment adapter changed; export checks again")
            elif (row.get("statement_sha256") != statement_sha256(findings[eid])
                    or row.get("claim_text") != statement(findings[eid])):
                normalized.update(status="stale", label="Assessment out of date", eligible=False)
                normalized["diagnostics"].append("Research statement changed")
            else:
                status, diagnostic, hashes = _freshness(project, row, provider)
                if status:
                    normalized.update(status=status, label="Assessment out of date" if status == "stale" else "Assessment unavailable", eligible=False)
                    normalized["diagnostics"].append(diagnostic)
                normalized["input_hashes"] = hashes
            output[eid] = normalized
        except FileNotFoundError:
            output[eid] = _fallback("unavailable", "Assessment input or provider is unavailable")
        except (OSError, ValueError, UnicodeError, TypeError, KeyError):
            output[eid] = _fallback("unavailable", "Assessment or fingerprint is invalid")
    return output


def export(project, caramel_root, bindings_file):
    """Export the full manifest (replaces result artifact); imports Caramel only here."""
    project, caramel_root = Path(project).resolve(), Path(caramel_root).resolve()
    manifest_path = confined(project, bindings_file)
    manifest = _json(manifest_path)
    bindings = manifest.get("bindings")
    if not isinstance(bindings, list) or not bindings or len(bindings) > MAX_RESULTS:
        raise ValueError("expected bounded bindings list")
    # Explicit export must not create bytecode caches in the read-only provider.
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(confined(caramel_root, "src")))
    import frontmatter
    from caramel.gate import verify_eligibility
    from caramel.excerpt import extract_passage
    from caramel.model import Finding
    from caramel.propagate import compute_dirty, load_sources, detect_cycles, check_synthesis_floor
    from caramel.route import load_corpus, build_corpus_graph
    from caramel.scope import TaskScope, scope_exclusion_reason
    from caramel.validate import validate

    results, seen_bindings, snapshot_cache = [], set(), {}
    policy_files = sorted(confined(caramel_root, "src/caramel").glob("*.py"))
    total = 0

    def fingerprint(path, role, external=False):
        nonlocal total
        raw = _bytes(path)
        digest = hashlib.sha256(raw).hexdigest()
        if external:
            relative = path.resolve().relative_to(caramel_root).as_posix()
            key = (relative, digest)
            # Include input identity as well as content: equal-content provider files
            # still need separate original-version checks and separate provenance roles.
            identity_hash = hashlib.sha256(relative.encode("utf-8")).hexdigest()
            snapshot = STATE + "research-inputs/" + identity_hash + "-" + digest + ".input"
            if key not in snapshot_cache:
                total += len(raw)
                if total > MAX_TOTAL:
                    raise ValueError("export inputs exceed total limit")
                destination = confined(project, snapshot)
                destination.parent.mkdir(parents=True, exist_ok=True)
                # Content-addressed files are never accepted without re-hashing on read.
                if not destination.exists():
                    destination.write_bytes(raw)
                snapshot_cache[key] = True
            return {"path": snapshot, "sha256": digest, "role": role, "provider_path": relative}
        return {"path": path.resolve().relative_to(project).as_posix(), "sha256": digest, "role": role}

    for binding in bindings:
        if not isinstance(binding, dict):
            raise ValueError("invalid binding")
        view_path = confined(project, binding.get("view_file"))
        document = json.loads(_bytes(view_path, MAX_JSON).decode("utf-8-sig"), object_pairs_hook=_pairs)
        views = document.get("views", [document])
        matching = [v for v in views if isinstance(v, dict) and v.get("view_id") == binding.get("view_id")]
        if len(matching) != 1 or matching[0].get("perspective") != "research" or matching[0].get("notation") != "research.network":
            raise ValueError("binding must resolve one research view")
        elements = [e for e in matching[0].get("elements", []) if e.get("id") == binding.get("element_id") and e.get("kind") == "finding"]
        if len(elements) != 1:
            raise ValueError("binding must resolve one research finding")
        identity = (binding["view_file"], binding["view_id"], binding["element_id"])
        if identity in seen_bindings:
            raise ValueError("duplicate binding")
        seen_bindings.add(identity)
        claim_path = confined(caramel_root, binding.get("claim_path"))
        corpus_dir = confined(caramel_root, binding.get("corpus_dir", claim_path.parent.relative_to(caramel_root).as_posix()))
        sources_dir = confined(caramel_root, binding.get("sources_dir", (claim_path.parent.parent / "sources").relative_to(caramel_root).as_posix()))
        corpus_files = sorted(corpus_dir.glob("*.md"))
        source_files = sorted(sources_dir.glob("S-*.md"))
        all_files = corpus_files + source_files + policy_files
        inventories = [{"path": directory.relative_to(caramel_root).as_posix(), "glob": pattern,
                        "files": _inventory(caramel_root, directory.relative_to(caramel_root).as_posix(), pattern)}
                       for directory, pattern in ((corpus_dir, "*.md"), (sources_dir, "S-*.md"),
                                                  (confined(caramel_root, "src/caramel"), "*.py"))]
        if len(all_files) > MAX_FILES - 2:
            raise ValueError("corpus exceeds file count limit")
        # Confinement/size checks precede Caramel's own filesystem loaders.
        for path in all_files + [claim_path]:
            confined(caramel_root, path.relative_to(caramel_root).as_posix())
            _bytes(path)
        finding = Finding(**dict(frontmatter.loads(_bytes(claim_path).decode("utf-8-sig")).metadata))
        if statement(elements[0]) != finding.claim:
            raise ValueError("research statement must exactly equal the bound Caramel claim")
        ids = []
        for path in corpus_files:
            metadata = dict(frontmatter.loads(_bytes(path).decode("utf-8-sig")).metadata)
            if metadata:
                ids.append(metadata.get("id"))
        if len(ids) != len(set(ids)):
            raise ValueError("duplicate finding IDs in corpus")
        findings = load_corpus(corpus_dir)
        if finding.id not in findings or findings[finding.id] != finding:
            raise ValueError("claim does not resolve exactly in corpus")
        source_ids = [dict(frontmatter.loads(_bytes(p).decode("utf-8-sig")).metadata).get("id") for p in source_files]
        if len(source_ids) != len(set(source_ids)):
            raise ValueError("duplicate source IDs in corpus")
        sources = load_sources(sources_dir)
        # Assess the actual dependency closure rather than borrowing unrelated corpus errors.
        closure, pending = {}, [finding.id]
        unresolved = []
        while pending:
            fid = pending.pop()
            if fid in closure:
                continue
            if fid not in findings:
                unresolved.append("Unresolved dependency: " + fid)
                continue
            closure[fid] = findings[fid]
            pending.extend(findings[fid].derived_from)
        for node in closure.values():
            unresolved.extend("Unresolved source: " + sb.id for sb in node.supported_by if sb.id not in sources)
        validation = validate(build_corpus_graph(closure), sources_dir)
        gate = verify_eligibility(finding, sources_dir)
        dirty = compute_dirty(closure, sources, sources_dir)
        failures = list(gate.failing_items)
        errors = list(validation.errors) + unresolved + detect_cycles(closure) + check_synthesis_floor(closure)
        for fid, dependency in closure.items():
            if fid != finding.id:
                dependency_gate = verify_eligibility(dependency, sources_dir)
                if not dependency_gate.eligible:
                    errors.append("Dependency gate failed for " + fid + ": " + ", ".join(dependency_gate.failing_items))
        if finding.id in dirty:
            failures.append("dirty_justification")
        if errors:
            failures.append("validation_failed")
        task = _task(binding.get("task", {}))
        exclusion = scope_exclusion_reason(finding, TaskScope(**task))
        scope = finding.scope.model_dump(mode="json") if finding.scope else {}
        scope.update(valid_from=finding.valid_from, valid_to=finding.valid_to)
        verification = finding.verification
        inputs = [fingerprint(manifest_path, "binding"), fingerprint(view_path, "view")]
        for path in all_files:
            role = "policy" if path in policy_files else "claim" if path == claim_path else "source" if path in source_files else "corpus"
            inputs.append(fingerprint(path, role, True))
        # Deduplicate identical snapshots without losing the load-bearing claim/policy role.
        dedup = {}
        for item in inputs:
            existing = dedup.get(item["path"])
            if existing is None or item["role"] in {"claim", "policy"}:
                dedup[item["path"]] = item
        conditions = [finding.scope.condition] if finding.scope and finding.scope.condition else []
        assumptions = [f.claim for f in closure.values() if f.assumption_risk]
        evidence = []
        for support in finding.supported_by:
            source_file = confined(caramel_root, (sources_dir / (support.id + ".md")).relative_to(caramel_root).as_posix())
            passage = None
            if source_file.is_file():
                passage = extract_passage(frontmatter.loads(_bytes(source_file).decode("utf-8-sig")).content, support.locator)
                if passage is not None:
                    passage = passage.strip()
                    if len(passage) > 16000:
                        raise ValueError("evidence passage exceeds render limit")
            evidence.append({"source_id": support.id, "locator": support.locator,
                "excerpt_sha256": support.excerpt_sha256, "passage": passage,
                "entailment": support.entailment.model_dump(mode="json") if support.entailment else None})
        results.append({"view_file": identity[0], "view_id": identity[1], "element_id": identity[2],
            "statement_sha256": statement_sha256(elements[0]), "adapter_sha256": adapter_sha256(),
            "claim_id": finding.id, "claim_text": finding.claim,
            "eligible": gate.eligible and not errors and finding.id not in dirty,
            "failing_items": failures, "validation_errors": errors, "review_notes": gate.review_notes + validation.warnings,
            "checked_by": verification.checked_by if verification else None,
            "independent": verification.independent if verification else False,
            "scope_exclusion": exclusion, "task": task, "scope": scope, "conditions": conditions,
            "assumptions": assumptions, "checked_at": datetime.now(timezone.utc).isoformat(),
            "provenance": {"provider": "caramel", "corpus": corpus_dir.relative_to(caramel_root).as_posix(),
                           "finding": claim_path.relative_to(caramel_root).as_posix(), "policy": "validate+verify_eligibility+compute_dirty+scope_exclusion_reason"},
            "diagnostics": ["Applicability conditions remain unassessed"], "evidence": evidence,
            "inputs": list(dedup.values()), "inventories": inventories})
    _atomic(confined(project, PROVIDER), {"schema": 1, "root": str(caramel_root)})
    return {"schema": 1, "results": results}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=["export", "configure"])
    parser.add_argument("--project", required=True, type=Path)
    parser.add_argument("--caramel-root", type=Path)
    parser.add_argument("--bindings", help="project-relative binding manifest")
    parser.add_argument("--output", help="project-relative assessment artifact; omitted prints JSON")
    parser.add_argument("--collection", help="research stage collection id")
    parser.add_argument("--enabled", choices=["true", "false"])
    args = parser.parse_args(argv)
    try:
        if args.operation == "configure":
            if args.collection is None or args.enabled is None:
                raise ValueError("configure requires --collection and --enabled true|false")
            print(json.dumps({"schema": 1, "enabled": set_enabled(args.project, args.collection, args.enabled == "true")}))
            return 0
        if args.caramel_root is None or args.bindings is None:
            raise ValueError("export requires --caramel-root and --bindings")
        if args.output is not None and args.output != ASSESSMENTS:
            raise ValueError("output must be the research assessment artifact")
        result = export(args.project, args.caramel_root, args.bindings)
        if args.output:
            _atomic(confined(args.project, args.output), result)
        else:
            print(json.dumps(result, ensure_ascii=False, allow_nan=False))
        return 0
    except (OSError, ValueError, UnicodeError, TypeError, ImportError, KeyError) as exc:
        print("Research assessment unavailable: " + str(exc), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())

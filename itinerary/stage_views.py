"""Read profile-declared design views, with explicit perspective and source snapshots.

No project code or provider is executed. ``stamp`` records current source versions
after checking the cited physical lines; it does not approve a design or a test.
"""
from __future__ import annotations

import argparse
import glob
import hashlib
import json
import re
import sys
import tokenize
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))
import problems
import research_checks
from views import viewspec

MAX_SOURCE_BYTES = 8 * 1024 * 1024
PERSPECTIVES = {"planned", "implemented", "research"}
COMPARISON_STATUSES = {"implemented", "stubbed", "changed", "missing", "not_checked"}


def confined(root: Path, relative: str) -> Path:
    if not viewspec._relative_path(relative):
        raise ValueError(f"expected a project-relative source path: {relative!r}")
    path = (root / relative.replace("\\", "/")).resolve()
    if not path.is_relative_to(root.resolve()):
        raise ValueError(f"source leaves project root: {relative}")
    return path


def evidence_entries(value):
    """Include member, highlight and comparison evidence, not only top-level nodes."""
    if isinstance(value, dict):
        for key, child in value.items():
            if key == "evidence" and isinstance(child, list):
                yield from child
            else:
                yield from evidence_entries(child)
    elif isinstance(value, list):
        for child in value:
            yield from evidence_entries(child)


def _sources(root: Path, view: dict, facts: dict | None, cache: dict) -> dict[str, str]:
    _, index = viewspec._facts_index(facts)
    snapshots = {}
    for citation in evidence_entries(view):
        ref = citation if isinstance(citation, str) else citation.get("fact_id", citation.get("fact")) if isinstance(citation, dict) else None
        source = index.get(ref) if ref is not None else citation
        if not isinstance(source, dict):
            raise ValueError(f"evidence has no readable fact: {ref!r}")
        relative, line, snippet = source.get("path"), source.get("line"), source.get("snippet")
        path = confined(root, relative)
        if relative not in cache:
            if path.stat().st_size > MAX_SOURCE_BYTES:
                raise ValueError(f"source exceeds snapshot limit: {relative}")
            raw = path.read_bytes()
            if path.suffix.lower() == ".py":
                with tokenize.open(path) as handle:
                    text = handle.read()
            else:
                text = raw.decode("utf-8-sig")
            cache[relative] = (hashlib.sha256(raw).hexdigest(), text.splitlines())
        digest, lines = cache[relative]
        if not isinstance(line, int) or isinstance(line, bool) or not 1 <= line <= len(lines):
            raise ValueError(f"citation line no longer exists: {relative}:{line}")
        if not isinstance(snippet, str) or not snippet.strip() or snippet.strip() not in lines[line - 1].strip():
            raise ValueError(f"citation does not match source: {relative}:{line}")
        snapshots[relative.replace("\\", "/")] = digest
    if not snapshots:
        raise ValueError("a stage view needs actual source citations")
    return snapshots


def audit(root: Path, view: dict, facts=None, cache=None) -> list[str]:
    """Source freshness is separate from notation validation and semantic judgment."""
    errors = []
    if not isinstance(view.get("perspective"), str) or view["perspective"] not in PERSPECTIVES:
        return ["Stage views require perspective: planned, implemented or research"]
    try:
        current = _sources(root.resolve(), view, facts, cache if cache is not None else {})
        basis = view.get("basis")
        if not isinstance(basis, list) or not basis:
            return ["Stage view has no source snapshot; compose and stamp it before displaying"]
        recorded = {}
        for item in basis:
            if not isinstance(item, dict) or not viewspec._relative_path(item.get("path")) or not re.fullmatch(r"[0-9a-f]{64}", str(item.get("sha256", ""))):
                errors.append("Invalid source snapshot")
                continue
            relative = item["path"].replace("\\", "/")
            if relative in recorded:
                errors.append(f"Duplicate source snapshot: {relative}")
            recorded[relative] = item["sha256"]
        for relative, digest in current.items():
            if relative not in recorded:
                errors.append(f"Source missing from snapshot: {relative}")
            elif recorded[relative] != digest:
                errors.append(f"Source changed since this view was composed: {relative}. Regenerate and review the view.")
        for relative in recorded.keys() - current.keys():
            path = confined(root, relative)
            if path.stat().st_size > MAX_SOURCE_BYTES or hashlib.sha256(path.read_bytes()).hexdigest() != recorded[relative]:
                errors.append(f"Source changed since this view was composed: {relative}. Regenerate and review the view.")
    except (OSError, UnicodeError, ValueError, TypeError) as exc:
        errors.append(str(exc))
    return errors


def _comparison_errors(view: dict, by_id: dict) -> list[str]:
    comparison = view.get("comparison")
    if comparison is None:
        return []
    baseline = by_id.get(comparison.get("baseline")) if isinstance(comparison, dict) else None
    if not baseline or baseline.get("perspective") != "planned":
        return ["Comparison baseline must name a planned view in this stage collection"]
    planned = {e["id"] for e in baseline.get("elements", [])}
    actual = {e["id"] for e in view.get("elements", [])}
    errors, seen = [], set()
    for item in comparison.get("items", []):
        if not isinstance(item, dict):
            continue  # Notation validator reports malformed comparison items.
        ref = item.get("planned_ref")
        if ref not in planned:
            errors.append(f"Comparison refers to an unknown planned element: {ref}")
        elif ref in seen:
            errors.append(f"Comparison repeats a planned element: {ref}")
        seen.add(ref)
        if item.get("actual_ref") is not None and item["actual_ref"] not in actual:
            errors.append(f"Comparison refers to an unknown implementation element: {item['actual_ref']}")
    if planned - seen:
        errors.append("Comparison must account for every baseline element, using not_checked where necessary")
    return errors


def stage_collections(project_root: Path, catalogue: dict, feature: str | None = None) -> list[dict]:
    """Profile rules, rather than Jacquard names in the engine, choose artifact folders."""
    root = Path(project_root).resolve()
    check_preferences = research_checks.preferences(root)
    collections = []
    for stage in catalogue.get("stages", []):
        rules = stage.get("view_sources") or []
        if not rules:
            continue
        sid = stage.get("id", "")
        if not isinstance(sid, str) or not re.fullmatch(r"[a-z0-9-]{1,50}", sid):
            continue
        namespace = "stage-" + sid
        record = {"id": namespace, "kind": "stage", "stage": sid, "title": stage.get("title", sid),
                  "description": "Views of the design and its implementation. Source versions are checked on refresh.",
                  "status": "design", "readonly": True, "elements": ["stage:" + sid],
                  "views": [], "facts": {}, "composer": [], "errors": []}
        folders = set()
        for rule in rules:
            pattern = rule.get("glob") if isinstance(rule, dict) else None
            if not isinstance(pattern, str):
                record["errors"].append("Stage view source needs a relative glob")
                continue
            pattern = pattern.replace("{feature}", feature or "*")
            try:
                confined(root, pattern)
                for name in sorted(glob.glob(str(root / pattern))):
                    path = Path(name)
                    confined(root, path.relative_to(root).as_posix())
                    if path.is_file():
                        folders.add(path.parent)
            except (ValueError, OSError) as exc:
                record["errors"].append(str(exc))
        cache, raw_by_id = {}, {}
        for folder in sorted(folders):
            try:
                loaded = problems.load_view_folder(root, folder, namespace, view_dir=folder)
                catalog = problems._load_json_strict(folder / "facts.json", problems.MAX_FACTS_BYTES) if loaded["facts_file"] else None
                record["errors"].extend(loaded["errors"])
                for rec in loaded["views"]:
                    rec = dict(rec)
                    if rec.get("valid"):
                        view = rec["spec"]
                        # Assessments are a separate, checked projection, never composer-authored verdicts.
                        for element in view.get("elements", []):
                            element.pop("assessment", None)
                        rec["errors"] = audit(root, view, catalog, cache)
                        if view.get("perspective") == "research" and view.get("notation") == "research.network":
                            record["research_checks"] = {"available": True,
                                                         "enabled": check_preferences.get(namespace, False)}
                            if record["research_checks"]["enabled"] and not rec["errors"]:
                                assessments = research_checks.load_assessments(root, view, rec["file"])
                                for element in view.get("elements", []):
                                    if element.get("kind") == "finding" and element.get("id") in assessments:
                                        element["assessment"] = assessments[element["id"]]
                        if view.get("view_id") in raw_by_id:
                            rec["errors"].append("Duplicate view_id in stage collection")
                        raw_by_id[view["view_id"]] = view
                        rec["valid"] = not rec["errors"]
                        if not rec["valid"]:
                            rec.pop("spec", None)
                    record["views"].append(rec)
                record["facts"].update(loaded["facts"])
                record["composer"].extend(loaded["composer"])
            except (OSError, ValueError) as exc:
                record["errors"].append(f"{folder.relative_to(root).as_posix()}: {exc}")
        counts = {}
        for rec in record["views"]:
            counts[rec["view_id"]] = counts.get(rec["view_id"], 0) + 1
        for rec in record["views"]:
            extra = []
            if counts.get(rec["view_id"], 0) > 1:
                extra.append("Duplicate view_id in stage collection")
            elif rec.get("valid"):
                extra.extend(_comparison_errors(rec["spec"], raw_by_id))
                baseline = (rec["spec"].get("comparison") or {}).get("baseline")
                if baseline and not any(v.get("valid") and v["view_id"] == baseline for v in record["views"]):
                    extra.append("Comparison baseline is invalid or stale; regenerate both views")
            if extra:
                rec["errors"].extend(extra)
                rec["valid"] = False
                rec.pop("spec", None)
            rec["error_count"] = len(rec["errors"])
        if folders or record["errors"]:
            collections.append(record)
    return collections


def stamp(root: Path, path: Path, facts_path: Path | None = None) -> None:
    root = root.resolve()
    path = path.resolve()
    if not path.is_relative_to(root):
        raise ValueError("view artifact leaves project root")
    spec = problems._load_json_strict(path, problems.MAX_VIEW_BYTES)
    facts_path = facts_path or path.parent / "facts.json"
    facts = None
    if facts_path.is_file():
        if not facts_path.resolve().is_relative_to(root):
            raise ValueError("facts catalog leaves project root")
        facts = problems._load_json_strict(facts_path, problems.MAX_FACTS_BYTES)
    views = spec.get("views") if isinstance(spec, dict) and "views" in spec else [spec]
    if not isinstance(views, list) or not views:
        raise ValueError("expected view specifications")
    cache = {}
    for view in views:
        if not isinstance(view, dict) or not isinstance(view.get("perspective"), str) or view["perspective"] not in PERSPECTIVES:
            raise ValueError("stage views need an explicit planned, implemented or research perspective")
        snapshots = _sources(root, view, facts, cache)
        if any(isinstance(e, str) or isinstance(e, dict) and ("fact_id" in e or "fact" in e) for e in evidence_entries(view)):
            snapshots[facts_path.resolve().relative_to(root).as_posix()] = hashlib.sha256(facts_path.read_bytes()).hexdigest()
        view["basis"] = [{"path": key, "sha256": snapshots[key]} for key in sorted(snapshots)]
    errors = viewspec.validate_document(spec, facts)
    if errors:
        raise ValueError("; ".join(errors))
    # Stamping only ever replaces the selected artifact, using the shared atomic writer.
    problems._write(path, spec)


def main(argv=None):
    parser = argparse.ArgumentParser(description="Check and snapshot stage-view source citations")
    parser.add_argument("operation", choices=["stamp", "check"])
    parser.add_argument("root", type=Path)
    parser.add_argument("paths", nargs="+", help="view JSON paths or quoted globs relative to the project root")
    parser.add_argument("--facts", type=Path, help="optional project-confined facts catalog")
    args = parser.parse_args(argv)
    root = args.root.resolve()
    if not root.is_dir():
        parser.error("project root must be a directory")
    if args.operation == "check":
        if args.facts:
            parser.error("check reads each collection's colocated facts.json; --facts is for stamp")
        rules = []
        for pattern in args.paths:
            candidate = Path(pattern)
            if candidate.is_absolute():
                try:
                    pattern = candidate.relative_to(root).as_posix()
                except ValueError:
                    print(f"{pattern}: view artifact leaves project root", file=sys.stderr)
                    return 1
            rules.append({"glob": pattern})
        groups = stage_collections(root, {"stages": [{"id": "check", "view_sources": rules}]})
        if not groups or not any(group["views"] for group in groups):
            print("No stage views found", file=sys.stderr)
            return 1
        failed = False
        for group in groups:
            for error in group["errors"]:
                print(error, file=sys.stderr)
                failed = True
            for view in group["views"]:
                if view["valid"]:
                    print(f"{view['file']}: valid and current")
                else:
                    failed = True
                    for error in view["errors"]:
                        print(f"{view['file']} ({view['view_id']}): {error}", file=sys.stderr)
        return int(failed)
    status = 0
    for pattern in args.paths:
        candidate = Path(pattern)
        candidate = candidate if candidate.is_absolute() else root / candidate
        if not candidate.resolve().is_relative_to(root):
            print(f"{pattern}: view artifact leaves project root", file=sys.stderr)
            status = 1
            continue
        matches = sorted(glob.glob(str(candidate))) or [str(candidate)]
        if glob.has_magic(pattern):
            matches = [name for name in matches if Path(name).name != "facts.json"]
        for name in matches:
            try:
                facts_path = args.facts if args.facts is None or args.facts.is_absolute() else root / args.facts
                stamp(root, Path(name), facts_path)
                print(f"{Path(name).as_posix()}: sources recorded")
            except (OSError, UnicodeError, ValueError, TypeError) as exc:
                print(f"{Path(name).as_posix()}: {exc}", file=sys.stderr)
                status = 1
    return status


if __name__ == "__main__":
    raise SystemExit(main())

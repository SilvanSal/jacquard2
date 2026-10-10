"""Dispatch deterministic source and schema extraction without executing project code."""
from __future__ import annotations

import argparse
import json
import os
import sys
import tempfile
from pathlib import Path
from typing import Iterable

if __package__:
    from . import python_facts, schema_facts, js_facts
else:
    # Direct script use works from any current directory, matching python_facts.py.
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
    from itinerary.facts import python_facts, schema_facts, js_facts

_EXTENSIONS = {".py", ".sql", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".mts", ".cts"}
_JS = _EXTENSIONS - {".py", ".sql"}


def _files(base: Path, paths: Iterable[str | Path] | None) -> list[Path]:
    selected = [base] if paths is None else [Path(p) if Path(p).is_absolute() else base / p for p in paths]
    files: set[Path] = set()
    for path in selected:
        target = path.resolve()
        if not target.is_relative_to(base):
            raise ValueError(f"path is outside extraction root: {path}")
        candidates = target.rglob("*") if target.is_dir() else [target]
        for candidate in candidates:
            if candidate.suffix.lower() not in _EXTENSIONS or not candidate.is_file():
                continue
            resolved = candidate.resolve()
            if not resolved.is_relative_to(base):
                raise ValueError(f"source file resolves outside extraction root: {candidate}")
            files.add(resolved)
    return sorted(files, key=lambda path: path.relative_to(base).as_posix())


def extract(root: str | Path, paths: Iterable[str | Path] | None = None) -> dict[str, list[dict]]:
    """Merge Python, JS/TS and schema facts, preserving existing Python IDs.

    Optional selections are root-confined files/directories. No dependencies are
    installed or imported from the inspected project. Facts and per-file errors
    share the existing Python catalog format. Overlapping selections are deduplicated.
    """
    base = Path(root).resolve()
    if not base.is_dir():
        raise NotADirectoryError(str(root))
    files = _files(base, paths)
    groups = (
        (python_facts, [p for p in files if p.suffix.lower() == ".py"]),
        (js_facts, [p for p in files if p.suffix.lower() in _JS]),
        (schema_facts, [p for p in files if p.suffix.lower() in {".py", ".sql"} | _JS]),
    )
    by_id: dict[str, dict] = {}
    errors: list[dict] = []
    for extractor, selected in groups:
        if not selected:
            continue
        result = extractor.extract(base, selected)
        errors.extend(result["errors"])
        for fact in result["facts"]:
            previous = by_id.get(fact["id"])
            if previous is not None and previous != fact:
                errors.append({"path": fact["path"], "line": fact["line"],
                               "message": f"conflicting fact id: {fact['id']}"})
                continue
            by_id[fact["id"]] = fact
    facts = sorted(by_id.values(), key=lambda f: (f["path"], f["line"], f["kind"], f["id"]))
    # Python and schema can report the same Python syntax error; keep one report.
    unique_errors = {json.dumps(error, sort_keys=True, ensure_ascii=False): error for error in errors}
    errors = sorted(unique_errors.values(), key=lambda e: (e["path"], e.get("line") or 0, e["message"]))
    return {"facts": facts, "errors": errors}


def _write(path: Path, content: str) -> None:
    """Replace a catalog atomically, so a reader never sees a half-written JSON file."""
    temp_path = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", newline="\n",
                                         dir=path.parent, prefix=".facts-", suffix=".tmp", delete=False) as file:
            temp_path = Path(file.name)
            file.write(content)
        os.replace(temp_path, path)
    finally:
        if temp_path is not None and temp_path.exists():
            temp_path.unlink()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Extract Python, JavaScript/TypeScript and database-schema facts.")
    parser.add_argument("root", type=Path, help="source root used for project-relative evidence paths")
    parser.add_argument("paths", nargs="*", help="optional source files/directories under root; defaults to all supported files")
    parser.add_argument("--out", type=Path, help="write UTF-8 JSON atomically to this existing directory (otherwise stdout)")
    args = parser.parse_args(argv)
    try:
        result = extract(args.root, args.paths or None)
        content = json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
        if args.out:
            _write(args.out, content)
        else:
            if hasattr(sys.stdout, "reconfigure"):
                sys.stdout.reconfigure(encoding="utf-8", errors="strict")
            sys.stdout.write(content)
    except (OSError, ValueError) as exc:
        print(f"facts extraction: {exc}", file=sys.stderr)
        return 2
    return 1 if result["errors"] else 0


if __name__ == "__main__":
    raise SystemExit(main())

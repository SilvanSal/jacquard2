#!/usr/bin/env python3
"""intent.py — Change intent: side-effect-free targets, patch preview, impact paths and reconciliation.

DESIGN.md §4 layer B, specified in CHANGE.md. Pure standard library.

    discover(state, project, [element id])          -> the editable targets of ONE selected element
    prepare_change(state, project, target_id, new)   -> complete patch preview + evidence-bearing impact paths
    reconcile(state, project, snapshot)              -> after Claude acted: requested vs actual files/results

This module only READS project files. It never writes a project file, never changes the deterministic model,
never expands the person's basket and never applies a patch: serve.py queues the reviewed request through the
existing action bridge (verb "change") and Claude applies it in its normal session, under the normal gates.

Supported targets (one file, one stable ID, one field or JSON Pointer — anything else fails closed and the
caller offers Brief instead of guessing a span):
  * assumption answer   `A-NN` heading in an assumptions.md, its single **Operator resolution:** / **Answer:** field
  * statement           `REQ-NN` / `US-NN` / `E-NN.N` heading or list item in a Markdown spec (its defined_at line)
  * contract property   a property of a `*.schema.json`, addressed by a JSON Pointer
Accepted ADRs, code, tests, generated state and pipeline control files are never targets.

CLI (for Claude, before applying a queued change):
    python itinerary/intent.py check-base --project DIR --path REL --sha256 HEX     # exit 0 match, 3 mismatch
"""
from __future__ import annotations

import argparse
import copy
import difflib
import hashlib
import json
import re
import shlex
import sys
from pathlib import Path
from urllib.parse import quote, unquote

sys.dont_write_bytecode = True

import actions

HERE = Path(__file__).resolve().parent
MAX_REPLACEMENT = actions.MAX_TEXT
MAX_REASON = actions.MAX_TEXT
MAX_TARGET_BYTES = 256 * 1024       # a larger intent file is not previewed in the page
MAX_FULL_TEXT = 64 * 1024           # complete before/after files are returned for inspection up to this size
MAX_IMPACTS = 100
MAX_HOPS = 2
MAX_ARTIFACTS = 200
# Relations that are not dependencies: process order, containment, ways back, and "this stage produces the file".
IMPACT_SKIP = {"flow", "contains", "loop", "writes"}
CONTROL_FILES = {"stages.json", "connections.json", "state.json", "itinerary-comments.jsonl"}
CODE_SUFFIXES = {".py", ".js", ".jsx", ".ts", ".tsx", ".html", ".css", ".sh", ".ps1", ".go", ".rs", ".java", ".cs",
                 ".kt", ".rb", ".swift", ".c", ".cpp", ".h", ".php", ".sql"}
CATEGORY_ORDER = ["contract", "requirement", "criterion", "test", "code", "decision", "spec", "piece", "step", "other"]
CATEGORY_NAMES = {"contract": ("contract", "contracts"), "requirement": ("requirement", "requirements"),
                  "criterion": ("criterion", "criteria"), "test": ("test", "tests"), "code": ("code file", "code files"),
                  "decision": ("decision", "decisions"), "spec": ("spec", "specs"), "piece": ("piece", "pieces"),
                  "step": ("pipeline step", "pipeline steps"), "other": ("other item", "other items")}
ARTIFACT_RX = re.compile(r"(?:^|/)(?:test-run[\w.-]*|review[\w.-]*|verif(?:y|ication)[\w.-]*)\.md$", re.I)
RESULT_RX = re.compile(r"\b(pass(?:ed|-with-notes)?|fail(?:ed|ures?)?|blocked|verdict|inconclusive|advance)\b", re.I)


class IntentError(ValueError):
    """The requested target is ambiguous, unsupported, unsafe, stale or malformed (fail closed; offer Brief)."""


# ───────────────────────────── helpers ─────────────────────────────

def _sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _hash_text(text: str) -> str:
    return _sha(text.encode("utf-8"))


def _raw_id(element_id: str) -> str:
    return element_id.split("@", 1)[0].split(":", 1)[-1]


def _target_id(element_id: str, mode: str, key: str) -> str:
    return f"intent/{quote(element_id, safe='')}/{mode}/{quote(key, safe='')}"


def _target_identity(target_id: str) -> tuple[str, str, str] | None:
    if not isinstance(target_id, str) or not target_id.startswith("intent/"):
        return None
    parts = target_id.split("/")
    if len(parts) != 4 or parts[2] not in {"answer", "statement", "json_property"}:
        raise IntentError("invalid intent target ID")
    element_id, key = unquote(parts[1]), unquote(parts[3])
    if _target_id(element_id, parts[2], key) != target_id:
        raise IntentError("invalid intent target ID")
    return element_id, parts[2], key


def _safe_path(project: Path, rel: str) -> Path:
    if not isinstance(rel, str) or not rel or "\x00" in rel or len(rel) > 1024:
        raise IntentError("target path is invalid")
    normalized = rel.replace("\\", "/")
    parts = [part for part in normalized.split("/") if part]
    if normalized.startswith("/") or re.match(r"^[A-Za-z]:", normalized) or any(part in {".", ".."} for part in parts):
        raise IntentError("target path must be project-relative")
    if any(part.startswith(".") for part in parts):
        raise IntentError("hidden files and pipeline control files are not editable intent targets")
    if parts and (parts[-1].casefold() in CONTROL_FILES or parts[-1].casefold().endswith((".lock", ".tmp"))):
        raise IntentError("pipeline control and coordination files are not editable intent targets")
    path = actions.confine(project, normalized)
    if path is None:
        raise IntentError("target is missing, hidden, secret-looking, or outside the project")
    return path


def _read_target(project: Path, rel: str) -> tuple[Path, str, str]:
    path = _safe_path(project, rel)
    try:
        if path.stat().st_size > MAX_TARGET_BYTES:
            raise IntentError(f"target file is larger than {MAX_TARGET_BYTES // 1024} KB; use Brief")
        raw = path.read_bytes()
    except OSError as exc:
        raise IntentError("target must be a readable UTF-8 text file") from exc
    if b"\x00" in raw:
        raise IntentError("binary files are not editable intent targets")
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise IntentError("target must be a readable UTF-8 text file") from exc
    return path, text, _sha(raw)


def _element_path(element: dict) -> str:
    defined = element.get("defined_at") or {}
    return defined.get("path") or element.get("path") or ""


def _line_parts(text: str) -> list[tuple[int, str, str]]:
    """(start offset, line without newline, exact newline) per line; preserves CRLF/LF exactly."""
    result, offset = [], 0
    for raw in text.splitlines(keepends=True):
        if raw.endswith("\r\n"):
            line, ending = raw[:-2], "\r\n"
        elif raw.endswith(("\r", "\n")):
            line, ending = raw[:-1], raw[-1:]
        else:
            line, ending = raw, ""
        result.append((offset, line, ending))
        offset += len(raw)
    return result


def _target_record(element_id: str, mode: str, key: str, path: str, current: object, file_hash: str,
                   label: str, line: int | None) -> dict:
    return {"target_id": _target_id(element_id, mode, key), "source_element_id": element_id,
            "path": path, "line": line, "mode": mode, "target_key": key, "label": label,
            "current_value": current, "target_hash": file_hash}


def public_target(target: dict) -> dict:
    return {key: value for key, value in target.items() if not key.startswith("_")}


# ───────────────────────────── target parsers ─────────────────────────────

FIELD_RX = re.compile(r"^(?P<prefix>\s*[-*+]\s+\*\*(?P<name>Operator resolution|Answer):\*\*[ \t]*)(?P<value>.*)$", re.I)
STATUS_RX = re.compile(r"^\s*[-*+]\s+\*\*Status:\*\*\s*(?P<value>.*)$", re.I)


def _assumption_target(element: dict, project: Path) -> dict:
    element_id = element["id"]
    raw_id = _raw_id(element_id)
    path = _element_path(element)
    if not re.fullmatch(r"A-\d+[A-Za-z]?(?:\.\d+)?", raw_id):
        raise IntentError("only identified A-NN assumption answers are editable")
    if Path(path).name.casefold() != "assumptions.md" or "adr" in path.replace("\\", "/").casefold().split("/"):
        raise IntentError("assumption answers must come from an assumptions.md entry")
    _, text, digest = _read_target(project, path)
    lines = _line_parts(text)
    heading_rx = re.compile(r"^#{1,6}\s+" + re.escape(raw_id) + r"(?![\w.-])")
    starts = [i for i, (_, line, _) in enumerate(lines) if heading_rx.match(line)]
    if len(starts) != 1:
        raise IntentError(f"{raw_id} must have exactly one Markdown section heading in {path}")
    start = starts[0]
    defined_line = (element.get("defined_at") or {}).get("line")
    if isinstance(defined_line, int) and defined_line != start + 1:
        raise IntentError(f"{raw_id}: the model and {path} disagree about where it is defined; refresh first")
    level = len(re.match(r"^(#+)", lines[start][1]).group(1))
    end = len(lines)
    for i in range(start + 1, len(lines)):
        hm = re.match(r"^(#+)\s", lines[i][1])
        if hm and len(hm.group(1)) <= level:
            end = i
            break
    fields, status = [], None
    for i in range(start + 1, end):
        offset, line, _ = lines[i]
        match = FIELD_RX.match(line)
        if match:
            fields.append((offset + match.start("value"), offset + match.end("value"), match.group("value"), i + 1))
        sm = STATUS_RX.match(line)
        if sm:
            status = sm.group("value").strip()
    if not fields:
        raise IntentError(f"{raw_id} has no Operator resolution or Answer field to change (exactly one is needed).")
    if len(fields) > 1:
        raise IntentError(f"{raw_id} has more than one answer field, so it is unclear which one to change "
                          "(exactly one Operator resolution or Answer is needed).")
    lo, hi, current, line_no = fields[0]
    record = _target_record(element_id, "answer", "operator-resolution", path, current, digest,
                            f"{raw_id} operator resolution", line_no)
    record.update({"intent_kind": "assumption answer", "status": status, "_span": (lo, hi), "_before_text": text})
    return record


STATEMENT_SUFFIX = re.compile(r"(?:\s+_\([^\r\n]*\)_\s*$|\s+[—–]\s+[^—–\r\n]*\b(?:REQ|US|E|A|ADR|D)-\d[^—–\r\n]*$)")


def _statement_target(element: dict, project: Path) -> dict:
    element_id = element["id"]
    raw_id = _raw_id(element_id)
    path = _element_path(element)
    if not re.fullmatch(r"(?:REQ-\d+[A-Za-z]?|US-\d+[A-Za-z]?|E-\d+(?:\.\d+)+[A-Za-z]?)", raw_id):
        raise IntentError("only identified REQ-NN, US-NN, or E-NN.N statement targets are supported")
    if Path(path).suffix.casefold() != ".md" or "adr" in path.replace("\\", "/").casefold().split("/"):
        raise IntentError("requirements and criteria must be defined in Markdown source files")
    _, text, digest = _read_target(project, path)
    # The stable identifier must LEAD one heading or list item; references elsewhere are never edit targets.
    marker = r"(?:\*\*" + re.escape(raw_id) + r"\*\*|" + re.escape(raw_id) + r"(?![\w.-]))"
    row_rx = re.compile(r"^(?P<prefix>\s*(?:[-*+]\s+|#{1,6}\s+)?)(?P<id>" + marker
                        + r")(?P<sep>\s*:\s*|\s+)(?P<value>\S.*)$")
    rows = []
    for number, (offset, line, _) in enumerate(_line_parts(text), 1):
        match = row_rx.match(line)
        if not match:
            continue
        value = match.group("value")
        suffix = STATEMENT_SUFFIX.search(value)
        end_value = suffix.start() if suffix else len(value.rstrip())
        start_value = offset + match.start("value")
        rows.append((start_value, start_value + end_value, value[:end_value], number))
    if len(rows) != 1:
        raise IntentError(f"{raw_id} must lead exactly one Markdown heading or list statement in {path}")
    lo, hi, current, line_no = rows[0]
    defined_line = (element.get("defined_at") or {}).get("line")
    if isinstance(defined_line, int) and defined_line != line_no:
        raise IntentError(f"{raw_id}: the model and {path} disagree about where it is defined; refresh first")
    if not current.strip():
        raise IntentError(f"{raw_id} has no statement text to change")
    kind = "acceptance criterion" if raw_id.startswith("E-") else "requirement"
    record = _target_record(element_id, "statement", raw_id, path, current, digest, f"{raw_id} statement", line_no)
    record.update({"intent_kind": kind, "_span": (lo, hi), "_before_text": text})
    return record


def _json_loads(text: str):
    def no_duplicate_pairs(pairs):
        out = {}
        for key, value in pairs:
            if key in out:
                raise IntentError(f"JSON object contains duplicate key {key!r}")
            out[key] = value
        return out

    def no_constant(value):
        raise IntentError(f"invalid JSON constant {value}")

    try:
        return json.loads(text, object_pairs_hook=no_duplicate_pairs, parse_constant=no_constant)
    except IntentError:
        raise
    except (json.JSONDecodeError, TypeError, RecursionError) as exc:
        raise IntentError("JSON Schema file or replacement is not valid strict JSON") from exc


def _pointer_escape(token: str) -> str:
    return token.replace("~", "~0").replace("/", "~1")


def _pointer_decode(pointer: str) -> list[str]:
    if not isinstance(pointer, str) or not pointer.startswith("/"):
        raise IntentError("JSON Pointer must begin with '/' and identify a property")
    out = []
    for token in pointer[1:].split("/"):
        if re.search(r"~(?![01])", token):
            raise IntentError("JSON Pointer contains an invalid '~' escape")
        out.append(token.replace("~1", "/").replace("~0", "~"))
    return out


def _properties(document: object, tokens: list[str] | None = None):
    tokens = tokens or []
    if isinstance(document, dict):
        props = document.get("properties")
        if isinstance(props, dict):
            for key in sorted(props):
                path = tokens + ["properties", key]
                yield "/" + "/".join(_pointer_escape(t) for t in path), props[key]
        for key in sorted(document):
            value = document[key]
            if isinstance(value, (dict, list)):
                yield from _properties(value, tokens + [key])
    elif isinstance(document, list):
        for i, value in enumerate(document):
            if isinstance(value, (dict, list)):
                yield from _properties(value, tokens + [str(i)])


def _step(current: object, token: str):
    if isinstance(current, dict) and token in current:
        return current[token]
    if isinstance(current, list) and token.isdigit() and (token == "0" or not token.startswith("0")):
        index = int(token)
        if index < len(current):
            return current[index]
    raise IntentError("JSON Pointer does not exist")


def _pointer_get(document: object, pointer: str):
    current = document
    for token in _pointer_decode(pointer):
        current = _step(current, token)
    return current


def _pointer_set(document: object, pointer: str, value: object) -> None:
    tokens = _pointer_decode(pointer)
    if not tokens:
        raise IntentError("JSON Pointer must identify a property below the document root")
    parent = document
    for token in tokens[:-1]:
        parent = _step(parent, token)
    leaf = tokens[-1]
    _step(parent, leaf)                         # must already exist: a change, never an insertion
    if isinstance(parent, dict):
        parent[leaf] = value
    else:
        parent[int(leaf)] = value


def _schema_targets(element: dict, project: Path) -> list[dict]:
    element_id = element["id"]
    path = _element_path(element)
    if not path.casefold().endswith(".schema.json"):
        raise IntentError("contract targets must be JSON Schema files ending in .schema.json")
    _, text, digest = _read_target(project, path)
    document = _json_loads(text)
    if not isinstance(document, dict):
        raise IntentError("JSON Schema root must be an object")
    targets = []
    for pointer, value in _properties(document):
        record = _target_record(element_id, "json_property", pointer, path, copy.deepcopy(value), digest,
                                f"JSON Schema property {pointer}", None)
        record.update({"intent_kind": "contract property", "pointer": pointer, "_before_text": text})
        targets.append(record)
    if not targets:
        raise IntentError("this JSON Schema has no properties to change")
    return targets


def _targets_for_element(model: actions.Model, project: Path, element_id: str) -> list[dict]:
    element = model.by_id.get(element_id)
    if not element:
        raise IntentError(f"unknown element ID: {element_id}")
    kind, raw_id = element.get("kind"), _raw_id(element_id)
    path = _element_path(element)
    if kind == "decision" and raw_id.startswith("ADR-"):
        raise IntentError("Accepted architecture decisions are not edited in place. Ask for a superseding ADR "
                          "through the architecture amend path (Brief).")
    if kind == "decision" and re.match(r"A-\d", raw_id):
        return [_assumption_target(element, project)]
    if kind in {"decision", "criterion"} and re.match(r"(?:REQ|US|E)-\d", raw_id):
        return [_statement_target(element, project)]
    if kind == "file":
        normalized = path.replace("\\", "/")
        if path.casefold().endswith(".schema.json"):
            return _schema_targets(element, project)
        if Path(path).suffix.casefold() in CODE_SUFFIXES:
            raise IntentError("Code and tests are not intent; change the requirement, criterion or contract they "
                              "implement, or use Brief.")
        if ".pipeline-state" in normalized.casefold().split("/") or Path(path).name.casefold() in CONTROL_FILES:
            raise IntentError("Pipeline control files are not editable intent targets.")
        raise IntentError("This file has no single identified field to change. Select an assumption (A-NN), "
                          "requirement (REQ-NN), criterion (E-NN.N) or a JSON Schema contract, or use Brief.")
    raise IntentError(f"A {kind or 'element'} like this has no supported intent field to change. Use Brief "
                      "to describe the change instead.")


def discover(state: dict, project: Path, element_ids: list[str]) -> list[dict]:
    """The editable targets of exactly one selected element. Fails closed with a plain explanation."""
    if not isinstance(element_ids, list) or len(element_ids) != 1:
        raise IntentError("Change works on exactly one selected element. Keep one item in the basket, or use Brief "
                          "for a change that spans several.")
    eid = element_ids[0]
    if not isinstance(eid, str) or not 0 < len(eid) <= 300:
        raise IntentError("invalid element ID")
    model = actions.Model(state)
    return [public_target(t) for t in _targets_for_element(model, Path(project), eid)]


def propose_targets(state: dict, project: Path, element_ids: list[str]) -> list[dict]:
    """Back-compatible WIP name: targets of each listed element (internal records, private fields included)."""
    if not isinstance(element_ids, list) or not element_ids or len(element_ids) > actions.MAX_ELEMENTS:
        raise IntentError(f"element_ids must contain 1 to {actions.MAX_ELEMENTS} IDs")
    if len(set(element_ids)) != len(element_ids) or not all(isinstance(e, str) and 0 < len(e) <= 300 for e in element_ids):
        raise IntentError("element_ids contains an invalid or duplicate ID")
    model = actions.Model(state)
    out, seen = [], set()
    for eid in element_ids:
        for target in _targets_for_element(model, Path(project), eid):
            if target["target_id"] not in seen:
                out.append(target)
                seen.add(target["target_id"])
    return out


def _resolve_target(model: actions.Model, project: Path, target_id: str) -> dict:
    identity = _target_identity(target_id)
    if identity is None:
        candidates = _targets_for_element(model, Path(project), target_id)
        if len(candidates) != 1:
            raise IntentError("this element has several fields; choose one target")
        return candidates[0]
    element_id, mode, key = identity
    found = [t for t in _targets_for_element(model, Path(project), element_id)
             if t["mode"] == mode and t["target_key"] == key]
    if len(found) != 1:
        raise IntentError("the target is missing or ambiguous now; refresh and choose it again")
    return found[0]


# ───────────────────────────── impact paths ─────────────────────────────

def category(element: dict | None) -> str:
    if not element:
        return "other"
    kind = element.get("kind")
    raw = _raw_id(element.get("id", ""))
    path = (element.get("path") or (element.get("defined_at") or {}).get("path") or "").replace("\\", "/")
    name = path.rsplit("/", 1)[-1].casefold()
    if kind == "stage":
        return "step"
    if kind == "piece":
        return "piece"
    if kind == "criterion" or raw.startswith("E-"):
        return "criterion"
    if kind == "decision":
        return "requirement" if re.match(r"(?:REQ|US)-\d", raw) else "decision"
    if kind == "file":
        if name.endswith(".schema.json") or "/contracts/" in "/" + path.casefold():
            return "contract"
        if (path.casefold().startswith(("tests/", "test/")) or "/tests/" in path.casefold()
                or re.match(r"(?:test_.*|.*_test\.\w+|.*\.(?:test|spec)\.\w+)$", name)):
            return "test"
        if Path(name).suffix in CODE_SUFFIXES:
            return "code"
        return "spec"
    return "other"


class _Defs:
    """ID elements by defining file, with the line span their definition covers (heading section or one line)."""

    def __init__(self, model: actions.Model, project: Path):
        self.model, self.project = model, project
        self.by_path: dict[str, list[dict]] = {}
        for element in model.elements:
            if not isinstance(element, dict) or element.get("kind") not in {"decision", "criterion"}:
                continue
            da = element.get("defined_at") or {}
            if isinstance(da.get("path"), str) and isinstance(da.get("line"), int):
                self.by_path.setdefault(da["path"], []).append(element)
        self._spans: dict[str, list[tuple[int, int, str]]] = {}
        self.lines: dict[str, list[str] | None] = {}

    def file_lines(self, rel: str) -> list[str] | None:
        if rel not in self.lines:
            target = actions.confine(self.project, rel)
            text = None
            if target is not None:
                try:
                    text = target.read_bytes().decode("utf-8", errors="replace").splitlines()
                except OSError:
                    text = None
            self.lines[rel] = text
        return self.lines[rel]

    def spans(self, rel: str) -> list[tuple[int, int, str]]:
        if rel in self._spans:
            return self._spans[rel]
        out = []
        lines = self.file_lines(rel) or []
        for element in self.by_path.get(rel, []):
            start = element["defined_at"]["line"]
            end = start
            if 1 <= start <= len(lines):
                heading = re.match(r"^(#{1,6})\s", lines[start - 1])
                if heading:
                    level, end = len(heading.group(1)), len(lines)
                    for i in range(start, len(lines)):
                        nxt = re.match(r"^(#{1,6})\s", lines[i])
                        if nxt and len(nxt.group(1)) <= level:
                            end = i
                            break
            out.append((start, end, element["id"]))
        out.sort()
        self._spans[rel] = out
        return out

    def refine(self, relation: dict, evidence: dict) -> str | None:
        """The ID element defined at (or whose heading section contains) a file relation's evidence line."""
        path, line = evidence.get("path"), evidence.get("line")
        if not isinstance(path, str) or not isinstance(line, int):
            return None
        if self.model.by_path.get(path) != relation.get("from"):
            return None                   # only a file's own lines refine that file
        best = None
        for start, end, eid in self.spans(path):
            if start <= line <= end and (best is None or start >= best[0]):
                best = (start, eid)
        return best[1] if best else None

    def definition_text(self, element: dict) -> str | None:
        da = element.get("defined_at") or {}
        rel, line = da.get("path"), da.get("line")
        lines = self.file_lines(rel) if isinstance(rel, str) else None
        if not lines or not isinstance(line, int) or not 1 <= line <= len(lines):
            return None
        for start, end, eid in self.spans(rel):
            if eid == element["id"]:
                return "\n".join(lines[start - 1:end])
        return lines[line - 1]


def _support_path(project: Path, rel: str) -> Path | None:
    target = actions.confine(project, rel)
    if target is None and rel.replace("\\", "/").startswith("itinerary/"):
        # stage `reads` declarations cite the profile's own stages.json, which lives beside this module
        target = actions.confine(HERE.parent, rel)
    return target


def _fingerprint(defs: _Defs, project: Path, element: dict | None) -> tuple[str | None, str]:
    """(hash, basis) for reconciliation: an ID's definition text, a file's bytes, or nothing to compare."""
    if not element:
        return None, "missing"
    if element.get("defined_at") and element.get("kind") in {"decision", "criterion"}:
        text = defs.definition_text(element)
        return (_hash_text(text), "definition") if text is not None else (None, "unreadable")
    if element.get("kind") == "file" and element.get("path"):
        target = actions.confine(project, element["path"])
        if target is None:
            return None, "unreadable"
        try:
            return _sha(target.read_bytes()), "file"
        except OSError:
            return None, "unreadable"
    return None, "not-file-backed"


def impact_paths(model: actions.Model, project: Path, source_id: str) -> dict:
    """Reverse evidence-bearing relations up to MAX_HOPS: what draws on the target, with path:line for every step.

    A relation from a whole file is narrowed to the requirement/criterion/decision defined at its evidence line
    (deterministic: the model's defined_at plus the file's heading sections). Nothing is inferred."""
    defs = _Defs(model, project)
    incoming: dict[str, list[dict]] = {}
    for relation in model.relations:
        if relation.get("type") in IMPACT_SKIP or not relation.get("evidence"):
            continue
        incoming.setdefault(relation["to"], []).append(relation)
    for rels in incoming.values():
        rels.sort(key=lambda r: (r.get("type", ""), r.get("from", ""), r.get("to", "")))
    source_file = model.by_path.get(_element_path(model.by_id.get(source_id) or {}))

    impacts: list[dict] = []
    support: dict[str, str] = {}
    gaps: list[str] = []
    visited = {source_id}
    frontier = [(source_id, [])]
    truncated = False
    for depth in range(1, MAX_HOPS + 1):
        nxt = []
        for current, previous in frontier:
            groups: dict[str, list[tuple[dict, dict, str | None]]] = {}
            for relation in incoming.get(current, []):
                for ev in relation["evidence"]:
                    refined = defs.refine(relation, ev)
                    dependent = refined or relation["from"]
                    if dependent in (source_id, current) or (refined is None and dependent == source_file):
                        continue
                    groups.setdefault(dependent, []).append((relation, ev, relation["from"] if refined else None))
            for dependent in sorted(groups):
                if dependent in visited or dependent not in model.by_id:
                    continue
                if len(impacts) >= MAX_IMPACTS:
                    truncated = True
                    break
                items = groups[dependent]
                relation, _, via = items[0]
                step = {"from": dependent, "to": current, "type": relation["type"], "via": via,
                        "evidence": [{"path": ev.get("path"), "line": ev.get("line"),
                                      "snippet": actions.one_line(ev.get("snippet"), 140)}
                                     for _, ev, _ in items[:4]]}
                path = previous + [step]
                element = model.by_id[dependent]
                fp, basis = _fingerprint(defs, project, element)
                impacts.append({"element_id": dependent, "kind": element.get("kind"), "category": category(element),
                                "label": actions.one_line(element.get("label"), 120), "hops": depth,
                                "classification": "recorded", "path": path,
                                "item_path": _element_path(element) or None,
                                "fingerprint": fp, "fingerprint_basis": basis})
                visited.add(dependent)
                nxt.append((dependent, path))
                for _, ev, _ in items:
                    rel = ev.get("path")
                    if not isinstance(rel, str) or not rel or rel in support:
                        continue
                    candidate = _support_path(project, rel)
                    if candidate is None:
                        gaps.append(f"Evidence file `{rel}` could not be read for version checking.")
                        continue
                    try:
                        support[rel] = _sha(candidate.read_bytes())
                    except OSError:
                        gaps.append(f"Evidence file `{rel}` could not be read for version checking.")
            if truncated:
                break
        frontier = nxt
        if truncated or not frontier:
            break

    # deterministic coverage findings: criteria nobody's test cites
    tested = {r["to"] for r in model.relations
              if r.get("evidence") and category(model.by_id.get(r["from"])) == "test"}
    source = model.by_id.get(source_id)
    criteria = ([source_id] if category(source) == "criterion" else []) + \
        [i["element_id"] for i in impacts if i["category"] == "criterion"]
    for cid in criteria:
        if cid not in tested:
            gaps.append(f"No test file cites `{_raw_id(cid)}` in the recorded relations — this criterion may have no "
                        "test that would notice the change.")
    if not impacts:
        gaps.append("No recorded relation draws on this target within two hops. That covers only the checked "
                    "model and files; it does not establish that nothing else is affected.")
    gaps.append("Checked: recorded, evidence-bearing relations up to two hops back from the target (stages that "
                "only produce a file are not counted). Unrecorded effects and runtime behaviour are not assessed.")
    if truncated:
        gaps.append(f"The impact list reached its {MAX_IMPACTS}-item cap; more related elements may exist.")
    return {"impacts": impacts, "supporting_hashes": dict(sorted(support.items())),
            "gaps": list(dict.fromkeys(gaps)), "truncated": truncated}


def impact_for(state: dict, project: Path, element_id: str) -> dict:
    """The recorded impact of an element before anything is edited (same traversal as the patch preview)."""
    model = actions.Model(state)
    if element_id not in model.by_id:
        raise IntentError(f"unknown element ID: {element_id}")
    impact = impact_paths(model, Path(project), element_id)
    return {"impacts": impact["impacts"], "gaps": impact["gaps"], "summary": impact_summary(impact["impacts"])}


def impact_summary(impacts: list[dict]) -> dict:
    counts: dict[str, int] = {}
    for item in impacts:
        counts[item["category"]] = counts.get(item["category"], 0) + 1
    parts = []
    for cat in CATEGORY_ORDER:
        n = counts.get(cat)
        if n:
            one, many = CATEGORY_NAMES[cat]
            parts.append(f"{n} {one if n == 1 else many}")
    direct = sum(1 for i in impacts if i["hops"] == 1)
    text = ("Touches " + ", ".join(parts)) if parts else "No recorded impact found"
    return {"text": text, "counts": counts, "direct": direct, "total": len(impacts)}


# ───────────────────────────── the preview ─────────────────────────────

def _validate_replacement(target: dict, replacement: object) -> str:
    if not isinstance(replacement, str) or not replacement.strip() or len(replacement) > MAX_REPLACEMENT:
        raise IntentError(f"the new value must be non-empty and at most {MAX_REPLACEMENT} characters")
    if "\x00" in replacement or re.search(r"[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]", replacement):
        raise IntentError("the new value contains control characters")
    if target["mode"] != "json_property":
        if "\n" in replacement or "\r" in replacement:
            raise IntentError("this field is one line in its file; write the new value on one line")
        if replacement != replacement.strip():
            replacement = replacement.strip()
    return replacement


def _apply_json(target: dict, replacement: str) -> tuple[object, str, bool]:
    before_text = target["_before_text"]
    document = _json_loads(before_text)
    pointer = target["target_key"]
    if _pointer_get(document, pointer) != target["current_value"]:
        raise IntentError("the contract changed while preparing the preview; refresh")
    value = _json_loads(replacement)
    canonical_before = json.dumps(document, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    _pointer_set(document, pointer, value)
    after_text = json.dumps(document, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    return value, after_text, canonical_before.replace("\r\n", "\n") != before_text.replace("\r\n", "\n")


def _fence(*bodies: str) -> str:
    return actions.code_fence("\n".join(bodies))


def _show(value: object) -> str:
    return value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2)


def _render_context(project: Path, target: dict, requested: object, reason: str, patch_md: str,
                    patch_hash: str, after_hash: str, impact: dict, summary: dict) -> str:
    before, after = _show(target["current_value"]), _show(requested)
    where = f"`{target['path']}`" + (f" line {target['line']}" if target.get("line") else "") + \
        f" · `{target['target_key']}`"
    fence = _fence(before, after, patch_md)
    check = " ".join([
        "python", shlex.quote(str(HERE / "intent.py")), "check-base", "--project", shlex.quote(str(Path(project).resolve())),
        "--path", shlex.quote(target["path"]), "--sha256", target["target_hash"]])
    lines = ["## From the itinerary map — Change intent", "",
             f"**The person asks to change {target.get('intent_kind', 'an intent field')} "
             f"`{_raw_id(target['source_element_id'])}`** ({where}).", ""]
    if reason.strip():
        lines += ["**The person's reason:**", "", reason.strip(), ""]
    lines += ["**Current value:**", "", fence + "text", before, fence, "",
              "**Requested value:**", "", fence + "text", after, fence, ""]
    if target.get("status"):
        lines += [f"Current resolution status: `{target['status']}` — update it only as the assumption loop's "
                  "schema requires for the new answer; the patch below changes only the answer field.", ""]
    lines += ["### Reviewed patch (not applied)", "",
              f"Base file SHA-256: `{target['target_hash']}` · patch SHA-256: `{patch_hash}` · "
              f"result SHA-256: `{after_hash}`", "",
              fence + "diff", patch_md.rstrip("\n"), fence, "",
              f"### Recorded impact — {summary['text']}", "",
              "Evidence-bearing relations from the model (path:line). A recorded relation shows that something "
              "cites the target; it does not prove that it must change.", ""]
    if impact["impacts"]:
        for item in impact["impacts"]:
            lines.append(f"- `{item['element_id']}` ({item['category']}, {item['hops']} hop"
                         f"{'s' if item['hops'] != 1 else ''}) “{item['label']}”")
            for step in item["path"]:
                ev = step["evidence"][0]
                via = f" (in `{step['via']}`)" if step.get("via") else ""
                more = f" +{len(step['evidence']) - 1}" if len(step["evidence"]) > 1 else ""
                lines.append(f"  - `{step['from']}`{via} —{step['type']}→ `{step['to']}` at "
                             f"{ev['path']}:{ev['line']}{more}")
    else:
        lines.append("- No recorded relation draws on the target in the checked scope.")
    lines += ["", "### Coverage limits", ""]
    lines += [f"- {gap}" for gap in impact["gaps"]]
    if impact["supporting_hashes"]:
        lines += ["", "Evidence file versions used for this preview:"]
        lines += [f"- `{p}` — `{h}`" for p, h in impact["supporting_hashes"].items()]
    lines += ["", "### How to apply (normal session, normal gates)", "",
              f"1. First check the base version: `{check}`. If it reports a mismatch, STOP: do not rebase, merge or "
              "re-apply this patch; tell the person the target changed and that the map needs a refreshed preview.",
              "2. Apply only this reviewed field change. Keep the ID, the question, impact, provenance, references "
              "and every other field or JSON property as they are. Do not edit code or tests directly from this "
              "request, and do not change the itinerary model or the person's selection.",
              "3. Run Stage 11 iteration-loop triage with all six questions (Patch / Enhancement / New Feature) and "
              "follow the selected track with its research, tests, reviews, architecture-amend path (a conflicting "
              "accepted ADR is superseded, never edited) and human gates. This request approves no gate.",
              "4. Label any interpretation of the new value's effects as **proposed**, with reasoning and "
              "uncertainty. Do not add relations to the deterministic model.",
              "5. Afterwards report, per recorded item above: changed, unchanged (and why), or not checked; and "
              "anything newly surfaced. The map reconciles the actual files against this request on demand.", ""]
    return "\n".join(lines)


def prepare_change(state: dict, project: Path, target_id: str, replacement: str, reason: str = "",
                   pointer: str | None = None) -> dict:
    """A deterministic, side-effect-free complete patch preview with evidence-bearing impact paths."""
    if not isinstance(reason, str) or len(reason) > MAX_REASON or "\x00" in reason:
        raise IntentError(f"the reason must be at most {MAX_REASON} characters")
    project = Path(project)
    model = actions.Model(state)
    if pointer is not None and not (isinstance(target_id, str) and target_id.startswith("intent/")):
        target_id = _target_id(target_id, "json_property", pointer)
    target = _resolve_target(model, project, target_id)
    replacement = _validate_replacement(target, replacement)
    current_raw = _safe_path(project, target["path"]).read_bytes()
    if _sha(current_raw) != target["target_hash"]:
        raise IntentError("the target file changed while preparing the preview; refresh")
    before_text = target["_before_text"]
    notes = []
    if target["mode"] == "json_property":
        requested, after_text, reformatted = _apply_json(target, replacement)
        if reformatted:
            notes.append("The contract file is rewritten as 2-space JSON, so the diff also shows formatting changes.")
    else:
        lo, hi = target["_span"]
        requested = replacement
        after_text = before_text[:lo] + replacement + before_text[hi:]
    if requested == target["current_value"]:
        raise IntentError("the new value is the same as the current value")
    patch_md = "".join(difflib.unified_diff(before_text.splitlines(keepends=True), after_text.splitlines(keepends=True),
                                            fromfile="a/" + target["path"], tofile="b/" + target["path"]))
    patch_hash, after_hash = _hash_text(patch_md), _hash_text(after_text)
    impact = impact_paths(model, project, target["source_element_id"])
    impact["gaps"] = notes + impact["gaps"]
    summary = impact_summary(impact["impacts"])
    clean = public_target(target)
    context_md = _render_context(project, clean, requested, reason, patch_md, patch_hash, after_hash, impact, summary)
    fingerprint = _hash_text(json.dumps({"target": clean["target_hash"], "path": clean["path"],
                                         "support": impact["supporting_hashes"],
                                         "impacts": [(i["element_id"], i["fingerprint"]) for i in impact["impacts"]]},
                                        sort_keys=True, ensure_ascii=False))
    small = len(before_text.encode("utf-8")) <= MAX_FULL_TEXT and len(after_text.encode("utf-8")) <= MAX_FULL_TEXT
    return {"target": clean, "requested_value": requested, "reason": reason,
            "before_value": target["current_value"], "after_value": requested,
            "before_text": before_text if small else None, "after_text": after_text if small else None,
            "patch_md": patch_md, "patch_hash": patch_hash, "after_hash": after_hash,
            "target_hash": clean["target_hash"], "supporting_hashes": impact["supporting_hashes"],
            "impacts": impact["impacts"], "gaps": impact["gaps"], "summary": summary,
            "impact_fingerprint": fingerprint, "context_md": context_md}


def gate_artifacts(model: actions.Model, project: Path) -> dict[str, str]:
    """Hashes of test-run / review / verification artifacts the model knows about (bounded)."""
    out = {}
    for element in sorted((e for e in model.elements if isinstance(e, dict) and e.get("kind") == "file"
                           and isinstance(e.get("path"), str) and ARTIFACT_RX.search(e["path"])),
                          key=lambda e: e["path"])[:MAX_ARTIFACTS]:
        target = actions.confine(project, element["path"])
        if target is None:
            continue
        try:
            out[element["path"]] = _sha(target.read_bytes())
        except OSError:
            continue
    return out


def snapshot(preview: dict, state: dict, project: Path) -> dict:
    """What the inbox entry keeps so reconciliation can compare the actual result with the request later."""
    target = preview["target"]
    return {"target_id": target["target_id"], "source_element_id": target["source_element_id"],
            "path": target["path"], "line": target.get("line"), "mode": target["mode"],
            "target_key": target["target_key"], "label": target["label"],
            "before_value": preview["before_value"], "requested_value": preview["requested_value"],
            "base_hash": preview["target_hash"], "after_hash": preview["after_hash"],
            "patch_hash": preview["patch_hash"], "summary": preview["summary"]["text"],
            "impacts": [{k: i[k] for k in ("element_id", "kind", "category", "label", "hops", "item_path",
                                           "fingerprint", "fingerprint_basis")} for i in preview["impacts"]],
            "artifacts": gate_artifacts(actions.Model(state), Path(project))}


# ───────────────────────────── reconciliation ─────────────────────────────

def _result_lines(project: Path, rel: str) -> list[str]:
    target = actions.confine(project, rel)
    if target is None:
        return []
    try:
        lines = target.read_bytes().decode("utf-8", errors="replace").splitlines()
    except OSError:
        return []
    found = []
    for number, line in enumerate(lines, 1):
        if RESULT_RX.search(line):
            found.append(f"{rel}:{number} {actions.one_line(line.strip(' #-*'), 140)}")
            if len(found) >= 3:
                break
    return found


def reconcile(state: dict, project: Path, snap: dict) -> dict:
    """Compare the actual files after Claude acted with the reviewed request. Reads only; reports, never fixes."""
    if not isinstance(snap, dict) or not isinstance(snap.get("target_id"), str):
        raise IntentError("this message carries no change request to reconcile")
    project = Path(project)
    model = actions.Model(state)
    target_report: dict = {"path": snap.get("path"), "requested_value": snap.get("requested_value"),
                           "before_value": snap.get("before_value")}
    current_target = None
    try:
        current_target = _resolve_target(model, project, snap["target_id"])
    except (IntentError, OSError) as exc:
        target_report.update(status="unresolved", text=f"The target can no longer be identified uniquely: {exc}")
    if current_target is not None:
        value, file_hash = current_target["current_value"], current_target["target_hash"]
        target_report.update(current_value=value, current_hash=file_hash)
        if file_hash == snap.get("after_hash"):
            target_report.update(status="applied", text="Changed exactly as reviewed (the file matches the previewed result).")
        elif value == snap.get("requested_value"):
            target_report.update(status="applied-with-other-edits",
                                 text="The field now has the requested value; other parts of the file changed too.")
        elif file_hash == snap.get("base_hash"):
            target_report.update(status="not-applied", text="Not changed yet: the file is still the reviewed base version.")
        elif value == snap.get("before_value"):
            target_report.update(status="not-applied-file-changed",
                                 text="The field still has its old value, but other parts of the file changed.")
        else:
            target_report.update(status="different", text="The field changed, but not to the requested value.")

    defs = _Defs(model, project)
    predicted, ids = [], set()
    for item in snap.get("impacts") or []:
        eid = item.get("element_id")
        ids.add(eid)
        element = model.by_id.get(eid)
        row = {k: item.get(k) for k in ("element_id", "category", "label", "hops", "item_path")}
        if element is None:
            row.update(status="unresolved", text="No longer in the rebuilt model.")
        elif not item.get("fingerprint"):
            row.update(status="not-checked", text="Not file-backed; nothing to compare.")
        else:
            fp, _ = _fingerprint(defs, project, element)
            if fp is None:
                row.update(status="unresolved", text="Could not be read now.")
            elif fp == item["fingerprint"]:
                row.update(status="unchanged", text="Unchanged since the request.")
            else:
                row.update(status="changed", text="Changed since the request.")
        predicted.append(row)

    surfaced = []
    if model.by_id.get(snap.get("source_element_id")):
        now = impact_paths(model, project, snap["source_element_id"])
        for item in now["impacts"]:
            if item["element_id"] not in ids:
                step = item["path"][-1]
                ev = step["evidence"][0]
                surfaced.append({"element_id": item["element_id"], "category": item["category"], "label": item["label"],
                                 "hops": item["hops"], "evidence": f"{ev['path']}:{ev['line']}"})

    before_art = snap.get("artifacts") or {}
    after_art = gate_artifacts(model, project)
    artifacts = []
    for rel in sorted(after_art):
        if before_art.get(rel) != after_art[rel]:
            artifacts.append({"path": rel, "status": "new" if rel not in before_art else "changed",
                              "results": _result_lines(project, rel)})

    counts = {}
    for row in predicted:
        counts[row["status"]] = counts.get(row["status"], 0) + 1
    tally = [f"{counts[k]} {k.replace('-', ' ')}" for k in ("changed", "unchanged", "not-checked", "unresolved") if counts.get(k)]
    summary = target_report.get("text", "")
    summary += (" Predicted items: " + ", ".join(tally) + "." if tally else " No items were predicted.")
    summary += f" {len(surfaced)} newly surfaced." if surfaced else ""
    summary += (f" {len(artifacts)} test/review artifact(s) updated — read their results below." if artifacts else
                " No test or review artifact changed: tests and reviews are not checked.")
    return {"target": target_report, "predicted": predicted, "surfaced": surfaced, "artifacts": artifacts,
            "counts": counts, "summary": summary.strip(),
            "limits": "Reconciliation compares files and recorded relations only. An unchanged item may need no "
                      "update; Claude's handoff or review gives the reason. Gate results come from the artifacts."}


# ───────────────────────────── CLI ─────────────────────────────

def check_base(project: Path, rel: str, expected: str) -> tuple[bool, str]:
    target = _safe_path(Path(project), rel)
    actual = _sha(target.read_bytes())
    return actual == expected, actual


def _cli() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("check-base", help="does the target still have the reviewed base version?")
    c.add_argument("--project", required=True)
    c.add_argument("--path", required=True)
    c.add_argument("--sha256", required=True)
    a = ap.parse_args()
    try:
        ok, actual = check_base(Path(a.project), a.path, a.sha256)
    except (IntentError, OSError) as exc:
        print(f"cannot check: {exc}", file=sys.stderr)
        return 2
    print(f"{'match' if ok else 'MISMATCH'}: {a.path} sha256 {actual}")
    return 0 if ok else 3


if __name__ == "__main__":
    sys.exit(_cli())

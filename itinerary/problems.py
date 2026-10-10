"""Problem records and their saved views (DESIGN.md §4 layer C: problem-scoped views).

A problem is a UI-owned project record, like a pinned note:

    specs/problems/<problem-id>/problem.json   {id, title, description, elements, status, created, updated,
                                                revision, investigation?}
    specs/problems/<problem-id>/views/*.json   view specs written by Claude (prompts/view-composer.md §6):
                                                either the full composer output {problem, hypotheses, views: [...],
                                                brief_basket, likely_missing} or one view object {view_id, notation, …}
    specs/problems/<problem-id>/facts.json     optional: the fact catalog (facts/python_facts.py output) that the
                                                views' fact-id evidence refers to

This module stores problem records and reads (never writes) their views. Views are validated with
views/viewspec.py; an invalid spec is reported with its errors and never handed to the renderer. Nothing here
changes code, queues an action or alters the deterministic model. Pure standard library.
"""
from __future__ import annotations

import hashlib
import json
import re
import secrets
import sys
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import actions  # noqa: E402  (InboxLock, _atomic_rewrite)
from views import viewspec  # noqa: E402

MAX_TITLE = 160
MAX_DESCRIPTION = 4000
MAX_ELEMENTS = 40
MAX_ELEMENT_ID = 300
MAX_PROBLEMS = 200
MAX_VIEW_FILES = 12
MAX_VIEW_BYTES = 512 * 1024
MAX_FACTS_BYTES = 8 * 1024 * 1024
MAX_ERRORS_SHOWN = 12
STATUSES = ("open", "resolved")
_PROBLEM_ID = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$")
_ACTION_ID = re.compile(r"^act-[A-Za-z0-9-]{1,100}$")
NOTATION_NAMES = {
    "uml.sequence": "sequence", "uml.state_machine": "state machine", "uml.activity": "activity",
    "uml.class": "class", "bpmn.process": "BPMN", "er.diagram": "ER", "c4.container": "C4 container",
    "c4.component": "C4 component", "c4.deployment": "deployment", "uml.deployment": "deployment",
    "lineage": "lineage",
}


class ProblemError(ValueError):
    """Invalid problem input or a malformed problem record."""


class ProblemConflict(ProblemError):
    """The update was based on an old revision of the problem."""


# ───────────────────────────── paths ─────────────────────────────

def problems_root(project_root: Path) -> Path:
    return Path(project_root).resolve() / "specs" / "problems"


def _validate_id(problem_id: object) -> str:
    if not isinstance(problem_id, str) or not _PROBLEM_ID.fullmatch(problem_id):
        raise ProblemError("invalid problem id")
    return problem_id


def problem_dir(project_root: Path, problem_id: str) -> Path:
    """The problem's folder, confined to <project>/specs/problems (symlinks that leave it are refused)."""
    pid = _validate_id(problem_id)
    root = problems_root(project_root)
    folder = root / pid
    try:
        root_resolved = root.resolve()
        resolved = folder.resolve()
    except (OSError, RuntimeError) as exc:
        raise ProblemError("problem path cannot be resolved") from exc
    if resolved.parent != root_resolved or resolved.name != pid:
        raise ProblemError("problem path leaves the project's problem folder")
    return folder


def _rel(project_root: Path, path: Path) -> str:
    return path.resolve().relative_to(Path(project_root).resolve()).as_posix()


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


# ───────────────────────────── records ─────────────────────────────

def _revision(item: dict) -> str:
    payload = {k: item.get(k) for k in ("title", "description", "elements", "status", "investigation")}
    content = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(content.encode("utf-8")).hexdigest()


def _validate_title(title: object) -> str:
    if not isinstance(title, str) or not title.strip() or len(title) > MAX_TITLE or "\x00" in title:
        raise ProblemError(f"title must be non-empty and at most {MAX_TITLE} characters")
    return " ".join(title.split())


def _validate_description(text: object) -> str:
    if text is None:
        return ""
    if not isinstance(text, str) or len(text) > MAX_DESCRIPTION or "\x00" in text:
        raise ProblemError(f"description must be at most {MAX_DESCRIPTION} characters")
    return text.strip()


def _validate_elements(elements: object) -> list[str]:
    if elements is None:
        return []
    if (not isinstance(elements, list) or len(elements) > MAX_ELEMENTS
            or not all(isinstance(e, str) and 0 < len(e) <= MAX_ELEMENT_ID and "\x00" not in e for e in elements)):
        raise ProblemError(f"elements must be a list of at most {MAX_ELEMENTS} element ids")
    out: list[str] = []
    for e in elements:
        if e not in out:
            out.append(e)
    return out


def _validate_record(item: object, expected_id: str) -> dict:
    if not isinstance(item, dict) or item.get("id") != expected_id:
        raise ProblemError("problem record does not match its folder")
    _validate_title(item.get("title"))
    _validate_description(item.get("description"))
    _validate_elements(item.get("elements"))
    if item.get("status") not in STATUSES:
        raise ProblemError("problem record has an invalid status")
    if not isinstance(item.get("created"), str) or not isinstance(item.get("updated"), str):
        raise ProblemError("problem record needs created/updated times")
    inv = item.get("investigation")
    if inv is not None and not (isinstance(inv, dict) and isinstance(inv.get("requested"), str)):
        raise ProblemError("problem record has an invalid investigation marker")
    item["revision"] = _revision(item)     # derived; a hand-edited record is still readable
    return item


def _slug(title: str) -> str:
    words = re.findall(r"[a-z0-9]+", title.lower())
    slug = ""
    for w in words:
        if len(slug) + len(w) + 1 > 40:
            break
        slug = f"{slug}-{w}" if slug else w
    return slug or "problem"


def _write(path: Path, item: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    data = {k: v for k, v in item.items() if k != "revision"}
    if not actions._atomic_rewrite(path, [json.dumps(data, ensure_ascii=False, indent=2)]):
        raise OSError("could not save the problem")


def _load(path: Path, problem_id: str) -> dict:
    try:
        raw = path.read_text(encoding="utf-8")
    except FileNotFoundError as exc:
        raise ProblemError("problem not found") from exc
    try:
        item = json.loads(raw)
    except ValueError as exc:
        raise ProblemError("problem file is not valid JSON") from exc
    return _validate_record(item, problem_id)


def read_problem(project_root: Path, problem_id: str) -> dict:
    return _load(problem_dir(project_root, problem_id) / "problem.json", problem_id)


def list_problems(project_root: Path) -> list[dict]:
    """Every readable problem record, oldest first; unreadable folders are reported, never fatal."""
    root = problems_root(project_root)
    out: list[dict] = []
    if not root.is_dir():
        return out
    for folder in sorted(root.iterdir(), key=lambda p: p.name)[:MAX_PROBLEMS]:
        if not folder.is_dir() or not _PROBLEM_ID.fullmatch(folder.name):
            continue
        try:
            problem_dir(project_root, folder.name)
            item = _load(folder / "problem.json", folder.name)
        except ProblemError as exc:
            out.append({"id": folder.name, "error": str(exc)})
            continue
        except OSError:
            out.append({"id": folder.name, "error": "problem file could not be read"})
            continue
        out.append(item)
    out.sort(key=lambda p: (p.get("created") or "", p["id"]))
    return out


def create_problem(project_root: Path, title: str, description: str = "", elements: list[str] | None = None) -> dict:
    title = _validate_title(title)
    description = _validate_description(description)
    anchors = _validate_elements(elements)
    root = problems_root(project_root)
    root.mkdir(parents=True, exist_ok=True)
    with actions.InboxLock(root / "problems.json"):
        if sum(1 for p in root.iterdir() if p.is_dir()) >= MAX_PROBLEMS:
            raise ProblemError(f"at most {MAX_PROBLEMS} problems per project")
        for _ in range(8):
            pid = f"{_slug(title)}-{secrets.token_hex(3)}"
            folder = problem_dir(project_root, pid)
            if not folder.exists():
                break
        else:  # pragma: no cover - 8 random collisions
            raise ProblemError("could not choose a problem id")
        created = _now_iso()
        item = {"id": pid, "title": title, "description": description, "elements": anchors,
                "status": "open", "created": created, "updated": created}
        (folder / "views").mkdir(parents=True, exist_ok=True)
        _write(folder / "problem.json", item)
    item["revision"] = _revision(item)
    return item


def _change(project_root: Path, problem_id: str, expected_revision: object, mutate) -> dict:
    path = problem_dir(project_root, problem_id) / "problem.json"
    if expected_revision is not None and not (isinstance(expected_revision, str) and len(expected_revision) == 64
                                              and all(c in "0123456789abcdef" for c in expected_revision)):
        raise ProblemError("expected revision must be a SHA-256 hash")
    if not path.parent.is_dir():
        raise ProblemError("problem not found")
    with actions.InboxLock(path):
        item = _load(path, problem_id)
        if expected_revision is not None and item["revision"] != expected_revision:
            raise ProblemConflict("the problem changed since it was displayed; reload it and try again")
        before = item["revision"]
        mutate(item)
        item["revision"] = _revision(item)
        if item["revision"] != before:
            item["updated"] = _now_iso()
            _write(path, item)
    return item


def update_problem(project_root: Path, problem_id: str, expected_revision: str | None, *, title=None,
                   description=None, elements=None) -> dict:
    fields = {}
    if title is not None:
        fields["title"] = _validate_title(title)
    if description is not None:
        fields["description"] = _validate_description(description)
    if elements is not None:
        fields["elements"] = _validate_elements(elements)
    if not fields:
        raise ProblemError("nothing to update")
    return _change(project_root, problem_id, expected_revision, lambda item: item.update(fields))


def set_status(project_root: Path, problem_id: str, status: str, expected_revision: str | None) -> dict:
    if status not in STATUSES:
        raise ProblemError("status must be 'open' or 'resolved'")
    return _change(project_root, problem_id, expected_revision, lambda item: item.update(status=status))


def resolve_problem(project_root: Path, problem_id: str, expected_revision: str | None = None) -> dict:
    return set_status(project_root, problem_id, "resolved", expected_revision)


def reopen_problem(project_root: Path, problem_id: str, expected_revision: str | None = None) -> dict:
    return set_status(project_root, problem_id, "open", expected_revision)


def mark_investigation(project_root: Path, problem_id: str, action_id: str) -> dict:
    """Record that an investigate request was queued (the UI then says 'Views being prepared…')."""
    if not isinstance(action_id, str) or not _ACTION_ID.fullmatch(action_id):
        raise ProblemError("invalid action id")
    return _change(project_root, problem_id, None,
                   lambda item: item.update(investigation={"requested": _now_iso(), "action_id": action_id}))


# ───────────────────────────── views (read-only) ─────────────────────────────

def _load_json_strict(path: Path, limit: int):
    size = path.stat().st_size
    if size > limit:
        raise ValueError(f"file is larger than {limit // 1024} KB")
    return json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=viewspec._no_duplicate_keys,
                      parse_constant=viewspec._reject_constant)


def _evidence_ids(view: dict) -> set[str]:
    out: set[str] = set()
    items = list(view.get("elements") or []) + list(view.get("edges") or []) + list(view.get("highlight") or [])
    for item in items:
        if not isinstance(item, dict):
            continue
        for ev in item.get("evidence") or []:
            if isinstance(ev, str):
                out.add(ev)
            elif isinstance(ev, dict):
                ref = ev.get("fact_id") or ev.get("fact")
                if isinstance(ref, str):
                    out.add(ref)
    return out


def _line_of(text: str, needle: str) -> int:
    for i, ln in enumerate(text.splitlines(), 1):
        if needle in ln:
            return i
    return 1


def load_views(project_root: Path, problem_id: str) -> dict:
    """-> {views: [...], facts: {id: fact} (only referenced ones), composer: [...], facts_file, errors: [...]}.

    Each view record: {id, file, line, view_id, question, title, notation, notation_name, valid, errors, spec?}.
    Only a valid spec carries `spec`; an invalid one lists its validation errors instead.
    """
    folder = problem_dir(project_root, problem_id)
    out = {"views": [], "facts": {}, "composer": [], "facts_file": None, "errors": []}
    facts = None
    facts_path = folder / "facts.json"
    if facts_path.is_file():
        try:
            facts = _load_json_strict(facts_path, MAX_FACTS_BYTES)
            out["facts_file"] = _rel(project_root, facts_path)
        except (OSError, ValueError) as exc:
            out["errors"].append(f"facts.json: {exc}")
            facts = None
    view_dir = folder / "views"
    files = sorted(p for p in view_dir.glob("*.json") if p.is_file()) if view_dir.is_dir() else []
    if len(files) > MAX_VIEW_FILES:
        out["errors"].append(f"only the first {MAX_VIEW_FILES} view files are read")
        files = files[:MAX_VIEW_FILES]
    fact_index = {f.get("id"): f for f in (facts or {}).get("facts", []) if isinstance(f, dict)} if isinstance(facts, dict) else {}
    seen_ids: set[str] = set()
    for path in files:
        try:
            rel = _rel(project_root, path)
            path.resolve().relative_to(folder.resolve())
        except (OSError, ValueError):
            out["errors"].append(f"{path.name}: outside the problem folder")
            continue
        base = {"file": rel, "line": 1, "valid": False, "errors": [], "notation": None, "notation_name": None,
                "view_id": None, "question": path.stem, "title": path.stem}
        try:
            text = path.read_text(encoding="utf-8")
            spec = _load_json_strict(path, MAX_VIEW_BYTES)
        except (OSError, ValueError, UnicodeDecodeError) as exc:
            out["views"].append(dict(base, id=f"view:{problem_id}/{path.stem}", errors=[f"cannot read: {exc}"]))
            continue
        if isinstance(spec, dict) and isinstance(spec.get("views"), list):
            errors = viewspec.validate(spec, facts)
            views = spec["views"]
            if not errors:
                out["composer"].append({"file": rel, "problem": spec.get("problem"), "hypotheses": spec.get("hypotheses"),
                                        "brief_basket": spec.get("brief_basket"), "likely_missing": spec.get("likely_missing")})
        else:
            errors = []
            if facts is not None:
                errors.extend(viewspec._validate_fact_catalog(facts))
            fact_ids = set(fact_index)
            viewspec._validate_view(spec, 0, errors, fact_ids, facts is not None, facts, set(), set())
            views = [spec]
        for i, view in enumerate(views):
            view = view if isinstance(view, dict) else {}
            vid = view.get("view_id") if isinstance(view.get("view_id"), str) and view.get("view_id").strip() else f"{path.stem}-{i + 1}"
            key = re.sub(r"[^A-Za-z0-9_.-]+", "-", vid)[:80] or f"v{i + 1}"
            eid = f"view:{problem_id}/{key}"
            n = 2
            while eid in seen_ids:
                eid, n = f"view:{problem_id}/{key}-{n}", n + 1
            seen_ids.add(eid)
            notation = view.get("notation") if isinstance(view.get("notation"), str) else None
            question = view.get("question") if isinstance(view.get("question"), str) and view["question"].strip() else vid
            title = view.get("title") if isinstance(view.get("title"), str) and view["title"].strip() else question
            mine = [e for e in errors if len(views) == 1 or e.startswith(f"views[{i}]") or not e.startswith("views[")]
            rec = dict(base, id=eid, view_id=vid, question=question.strip(), title=" ".join(title.split())[:120],
                       notation=notation, notation_name=NOTATION_NAMES.get(notation or "", notation),
                       line=_line_of(text, f'"{vid}"'), valid=not errors, errors=mine[:MAX_ERRORS_SHOWN],
                       error_count=len(mine))
            if not errors:
                rec["spec"] = view
                for ref in sorted(_evidence_ids(view)):
                    fact = fact_index.get(ref)
                    if isinstance(fact, dict):
                        out["facts"][ref] = {k: fact.get(k) for k in ("id", "kind", "path", "line", "snippet")}
            out["views"].append(rec)
    return out


def state_problems(project_root: Path) -> list[dict]:
    """The `problems` section of state.json: records plus their (validated) views. Deterministic."""
    out = []
    for item in list_problems(project_root):
        if "error" in item:
            out.append({"id": item["id"], "error": item["error"], "views": []})
            continue
        rec = {k: item[k] for k in ("id", "title", "description", "elements", "status", "created", "updated", "revision")}
        rec["investigation"] = item.get("investigation")
        rec["file"] = _rel(project_root, problem_dir(project_root, item["id"]) / "problem.json")
        try:
            rec.update(load_views(project_root, item["id"]))
        except (ProblemError, OSError) as exc:
            rec.update({"views": [], "facts": {}, "composer": [], "facts_file": None, "errors": [str(exc)]})
        out.append(rec)
    return out


# ───────────────────────────── the investigate request ─────────────────────────────

def _shown(path: Path, session_root: Path) -> str:
    """A path as the Claude session (working directory = session_root) should type it."""
    try:
        rel = path.resolve().relative_to(Path(session_root).resolve()).as_posix()
        return rel or "."
    except ValueError:
        return path.resolve().as_posix()


def investigate_preamble(problem: dict, project_root: Path, session_root: Path) -> str:
    """The fixed, deterministic task for verb `investigate` (the person's problem text follows it)."""
    folder = problem_dir(project_root, problem["id"])
    proj = _shown(Path(project_root), session_root)
    tools = _shown(HERE, session_root)
    out_dir = _shown(folder / "views", session_root)
    facts = _shown(folder / "facts.json", session_root)
    code_dirs = [d for d in ("src", "tests", "test", "lib", "app") if (Path(project_root) / d).is_dir()]
    paths = " ".join(code_dirs) if code_dirs else "<code folders>"
    title = " ".join(problem["title"].split())
    lines = [
        f"**Investigate the problem “{title}” (`problem:{problem['id']}`) as problem-scoped views.**",
        "",
        "Do exactly this; it is read-only for the project's code:",
        f"1. Follow `{tools}/prompts/view-composer.md` exactly: procedure (§3), question → notation table (§4), "
        "notation rules (§5), output format (§6) and self-check (§7). At most 3 views; evidence or nothing.",
        f"2. Extract code facts with `python -B {tools}/facts/python_facts.py {proj} {paths}` and save its JSON "
        f"output (UTF-8) as `{facts}` (Python code; for other languages read the code and cite path + line + "
        "snippet inline). "
        "Evidence paths are relative to the project root.",
        f"3. Write the view specs as JSON into `{out_dir}/` — one file with the full composer output "
        "(`{problem, hypotheses, views: [...], brief_basket, likely_missing}`) or one file per view. Give each view "
        "a short `title` (2–5 words) for the view switcher, and `model_ref` (an element id from the selection "
        "below, e.g. `file:<path>`) where an element corresponds to one.",
        f"4. Validate: `python -B {tools}/views/viewspec.py \"{out_dir}/*.json\" --facts {facts}` and fix the specs "
        "until every file prints `valid`.",
        f"5. Never change code or any other project file; write only inside `{_shown(folder, session_root)}/`.",
        "6. Report in the chat: one line per view (title · notation · the question it answers), then the brief "
        "basket and the likely-missing items. The map shows the views by itself once the files exist.",
    ]
    return "\n".join(lines)

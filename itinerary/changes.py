#!/usr/bin/env python3
"""Change records for the change loop (CHANGE-LOOP.md): scoped changes to existing software.

Records live in `specs/changes/<change-id>/` and are written only through this module:

    change.json      {id, title, intent, done_when: [{kind: command|test|proposed, value}], frozen: [ids|paths],
                      tests_read_only, budget: {lines, turns}, pointers: [ids], status, created, updated,
                      scout?, loop?, stopped?}      (the revision is derived, never stored)
    scope.json       written by Claude in the scout step; checked by `validate-scope`
    review.json      the person's adjustments at approval {change, scope_hash, promoted, demoted, budget, cover, at}
    progress.jsonl   one line per loop step, appended by the `progress` CLI
specs/changes/active.json   {change, frozen: [paths], checks: [paths]} while a loop runs (hooks/change-guard.sh)

CLI (used by Claude inside the loop; --root defaults to $CLAUDE_PROJECT_DIR, else the working directory):
    python itinerary/changes.py validate-scope <id> [--root DIR]
    python itinerary/changes.py activate <id> [--root DIR]
    python itinerary/changes.py deactivate [<id>] [--reason TEXT] [--root DIR]
    python itinerary/changes.py progress <id> --step N --turn T --check <name>=pass|fail|error [...] \
        --diff-lines L --diff-files F --touched p1,p2 [--note TEXT] [--root DIR]      (exit 3 = stop condition)
    python itinerary/changes.py status <id> [--root DIR]

Named recipe checks run through loop_checks.py; the deterministic model is never edited here. Pure standard library.
"""
from __future__ import annotations

import argparse
import fnmatch
import hashlib
import json
import os
import re
import secrets
import shlex
import sys
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))
sys.dont_write_bytecode = True

import actions  # noqa: E402  (InboxLock, _atomic_rewrite, hidden_rel)
import problems  # noqa: E402  (_shown, _find_state, _find_state_path)

MAX_TITLE = 160
MAX_INTENT = 2000
MAX_DONE_WHEN = 20
MAX_VALUE = 500
MAX_FROZEN = 100
MAX_POINTERS = 40
MAX_ID = 300
MAX_CHANGES = 200
MAX_SCOPE_BYTES = 512 * 1024
MAX_SCOPE_ENTRIES = 200
MAX_PLAN = 30
MAX_WHY = 1000
MAX_NOTES = 8000
MAX_EVIDENCE = 20
MAX_PROGRESS_LINES = 2000
MAX_TOUCHED = 500
MAX_CHECKS = 50
MAX_NOTE = 2000
MAX_GUARD_CHECKS = 1000
DEFAULT_BUDGET = {"lines": 100, "turns": 20}
STATUSES = ("draft", "scouting", "proposed", "approved", "running", "stopped", "done", "abandoned")
TRANSITIONS = {
    "draft": {"scouting", "proposed", "abandoned"},
    "scouting": {"draft", "proposed", "abandoned"},
    "proposed": {"scouting", "approved", "abandoned"},
    "approved": {"proposed", "scouting", "running", "abandoned"},
    "running": {"stopped", "done", "abandoned"},
    "stopped": {"running", "approved", "scouting", "done", "abandoned"},
    "done": set(),
    "abandoned": set(),
}
DONE_KINDS = ("command", "test", "proposed")
STEP_KINDS = ("cover", "tidy", "change")
CHECK_KINDS = ("command", "test")
CHECK_STATUSES = ("pass", "fail", "error")
NODE_STATUSES = ("unknown", "red", "green", "regressed")
COVER = ("keep", "drop")
EXIT_STOP = 3
_CHANGE_ID = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$")
_ACTION_ID = re.compile(r"^act-[A-Za-z0-9-]{1,100}$")
_NODE_ID = re.compile(r"^[a-z][a-z0-9_-]*:")
_TEST_NAME = re.compile(r"(^test_.*\.py$|_test\.py$|_test\.go$|\.(test|spec)\.[cm]?[jt]sx?$|Tests?\.(java|kt|cs)$|_spec\.rb$)")
_TEST_DIRS = {"tests", "test", "__tests__", "spec"}
_WALK_SKIP = {"node_modules", "__pycache__", "site-packages", "venv", "env", ".venv", "dist", "build", "target",
              "coverage", "vendor", "third_party"}
GUARD_NAME = "change-guard"
SETTINGS_FILES = (".claude/settings.json", ".claude/settings.local.json")


class ChangeError(ValueError):
    """Invalid change input or a malformed change record."""


class ChangeConflict(ChangeError):
    """The update was based on an old revision (or an approval of an older scope)."""


# ───────────────────────────── paths ─────────────────────────────

def changes_root(project_root: Path) -> Path:
    return Path(project_root).resolve() / "specs" / "changes"


def active_path(project_root: Path) -> Path:
    return changes_root(project_root) / "active.json"


def _validate_id(change_id: object) -> str:
    if not isinstance(change_id, str) or not _CHANGE_ID.fullmatch(change_id):
        raise ChangeError("invalid change id")
    return change_id


def change_dir(project_root: Path, change_id: str) -> Path:
    """The change's folder, confined to <project>/specs/changes (symlinks that leave it are refused)."""
    cid = _validate_id(change_id)
    root = changes_root(project_root)
    folder = root / cid
    try:
        resolved = folder.resolve()
        root_resolved = root.resolve()
    except (OSError, RuntimeError) as exc:
        raise ChangeError("change path cannot be resolved") from exc
    if resolved.parent != root_resolved or resolved.name != cid:
        raise ChangeError("change path leaves the project's change folder")
    return folder


def _rel(project_root: Path, path: Path) -> str:
    return path.resolve().relative_to(Path(project_root).resolve()).as_posix()


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def clean_path(raw: object, project_root: Path | None = None) -> str | None:
    """A project-relative POSIX path ('src/a.py', 'src/' for a folder is kept as 'src'), or None if it is empty,
    hidden, absolute outside the project or leaves it with '..'."""
    if not isinstance(raw, str) or not raw.strip() or "\x00" in raw or len(raw) > 1024:
        return None
    p = raw.strip().replace("\\", "/")
    if project_root is not None and (p.startswith("/") or re.match(r"^[A-Za-z]:/", p)):
        try:
            p = Path(p).resolve().relative_to(Path(project_root).resolve()).as_posix()
        except (OSError, ValueError, RuntimeError):
            return None
    if p.startswith("/") or re.match(r"^[A-Za-z]:", p):
        return None
    parts: list[str] = []
    for seg in p.split("/"):
        if seg in ("", "."):
            continue
        if seg == "..":
            return None
        parts.append(seg)
    rel = "/".join(parts)
    if not rel or actions.hidden_rel(rel):
        return None
    return rel


def _exists(project_root: Path, rel: str) -> str | None:
    """'file' | 'dir' for an existing path inside the project (symlinks leaving it refused), else None."""
    root = Path(project_root).resolve()
    try:
        target = (root / rel).resolve(strict=True)
        target.relative_to(root)
    except (OSError, ValueError, RuntimeError):
        return None
    return "file" if target.is_file() else "dir" if target.is_dir() else None


# ───────────────────────────── ids known to the model ─────────────────────────────

def known_ids(state: dict | None) -> dict[str, str | None]:
    """id -> project-relative path (or None) for every element of the model and of the code map (`structure`)."""
    out: dict[str, str | None] = {}
    if not isinstance(state, dict):
        return out
    for section in ((state.get("model") or {}).get("elements") or [], (state.get("structure") or {}).get("elements") or []):
        for e in section:
            if isinstance(e, dict) and isinstance(e.get("id"), str):
                da = e.get("defined_at") if isinstance(e.get("defined_at"), dict) else {}
                path = e.get("path") or da.get("path")
                out.setdefault(e["id"], path if isinstance(path, str) else None)
    return out


def _known_for(project_root: Path, known: dict | None) -> dict:
    if known is not None:
        return known
    return known_ids(problems._find_state(project_root))


def id_ok(value: str, project_root: Path, known: dict) -> bool:
    """A model / code-map id, a `file:`/`region:` id of an existing path, or an existing repo path."""
    if value in known:
        return True
    if value.startswith("file:"):
        rel = clean_path(value[5:])
        return rel is not None and _exists(project_root, rel) == "file"
    if value.startswith("region:"):
        if value == "region:.":
            return True
        rel = clean_path(value[7:])
        return rel is not None and _exists(project_root, rel) == "dir"
    if _NODE_ID.match(value):
        return False
    rel = clean_path(value, project_root)
    return rel is not None and _exists(project_root, rel) is not None


def node_id(value: str, project_root: Path) -> str:
    """The map node for an id or a path: ids stay; a file path becomes `file:<path>`, a folder `region:<path>`."""
    if _NODE_ID.match(value):
        return value
    rel = clean_path(value, project_root)
    if rel is None:
        return value
    return ("region:" if _exists(project_root, rel) == "dir" else "file:") + rel


def node_paths(node: str, project_root: Path, known: dict) -> list[str]:
    """Project paths a node stands for ('dir/' for a folder) — what the guard and frozen_touched compare against."""
    if node.startswith("file:"):
        rel = clean_path(node[5:])
        return [rel] if rel else []
    if node.startswith("region:"):
        if node == "region:.":
            root = Path(project_root)
            try:
                return sorted(p.name for p in root.iterdir() if p.is_file() and not p.name.startswith("."))
            except OSError:
                return []
        rel = clean_path(node[7:])
        return [rel + "/"] if rel else []
    if _NODE_ID.match(node):
        path = known.get(node)
        rel = clean_path(path) if isinstance(path, str) else None
        return [rel] if rel else []
    rel = clean_path(node, project_root)
    if not rel:
        return []
    return [rel + "/"] if _exists(project_root, rel) == "dir" else [rel]


def path_matches(rel: str, protected: list[str]) -> str | None:
    """The protected entry `rel` falls under ('dir/' entries cover everything inside), or None."""
    for p in protected:
        if p.endswith("/"):
            if rel == p[:-1] or rel.startswith(p):
                return p
        elif rel == p:
            return p
    return None


# ───────────────────────────── the record ─────────────────────────────

_REV_FIELDS = ("title", "intent", "done_when", "frozen", "tests_read_only", "budget", "pointers", "status",
               "scout", "loop", "stopped")


def _revision(item: dict) -> str:
    payload = {k: item.get(k) for k in (*_REV_FIELDS, "feedback", "recipe_approval", "run")}
    content = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(content.encode("utf-8")).hexdigest()


def _text(value: object, name: str, limit: int, required: bool = True) -> str:
    if value is None and not required:
        return ""
    if not isinstance(value, str) or "\x00" in value or len(value) > limit or (required and not value.strip()):
        raise ChangeError(f"{name} must be {'non-empty and ' if required else ''}at most {limit} characters")
    return value.strip()


def _validate_title(title: object, intent: str | None = None) -> str:
    if (title is None or (isinstance(title, str) and not title.strip())) and intent:
        words = " ".join(intent.split())
        return words if len(words) <= 80 else words[:79].rstrip() + "…"
    return " ".join(_text(title, "title", MAX_TITLE).split())


def _validate_ids(values: object, name: str, limit: int, project_root: Path, known: dict | None,
                  paths: bool = False) -> list[str]:
    if values is None:
        return []
    if (not isinstance(values, list) or len(values) > limit
            or not all(isinstance(v, str) and 0 < len(v) <= MAX_ID and "\x00" not in v for v in values)):
        raise ChangeError(f"{name} must be a list of at most {limit} ids")
    out: list[str] = []
    unknown: list[str] = []
    for v in values:
        v = v.strip()
        if not _NODE_ID.match(v):
            rel = clean_path(v, project_root)
            if rel is None:
                raise ChangeError(f"{name}: {v[:80]!r} is not a project path")
            if not paths:
                v = node_id(rel, project_root)
            else:
                v = rel + ("/" if _exists(project_root, rel) == "dir" else "")
        if known is not None and not id_ok(v.rstrip("/"), project_root, known):
            unknown.append(v)
        if v not in out:
            out.append(v)
    if unknown:
        err = ChangeError(f"{name}: unknown ids or paths: " + ", ".join(u[:80] for u in unknown[:5]))
        err.unknown = unknown[:5]
        raise err
    return out


def _validate_done_when(items: object, project_root: Path) -> list[dict]:
    if items is None:
        return [{"kind": "proposed", "value": ""}]
    if not isinstance(items, list) or len(items) > MAX_DONE_WHEN:
        raise ChangeError(f"done_when must be a list of at most {MAX_DONE_WHEN} checks")
    out = []
    for i, item in enumerate(items):
        if not isinstance(item, dict) or item.get("kind") not in DONE_KINDS:
            raise ChangeError(f"done_when[{i}]: kind must be command, test or proposed")
        kind = item["kind"]
        value = _text(item.get("value"), f"done_when[{i}].value", MAX_VALUE, required=kind != "proposed")
        if kind == "test":
            rel = clean_path(value, project_root)
            if rel is None or _exists(project_root, rel) != "file":
                raise ChangeError(f"done_when[{i}]: test file {value[:80]!r} not found (name a command, or let Claude propose checks)")
            value = rel
        entry = {"kind": kind, "value": value}
        if entry not in out:
            out.append(entry)
    return out or [{"kind": "proposed", "value": ""}]


def _validate_budget(budget: object, base: dict | None = None) -> dict:
    out = dict(base or DEFAULT_BUDGET)
    if budget is None:
        return out
    if not isinstance(budget, dict) or set(budget) - {"lines", "turns"}:
        raise ChangeError("budget must be {lines, turns}")
    for key, hi in (("lines", 100000), ("turns", 1000)):
        if key in budget:
            v = budget[key]
            if not isinstance(v, int) or isinstance(v, bool) or not 1 <= v <= hi:
                raise ChangeError(f"budget.{key} must be a whole number from 1 to {hi}")
            out[key] = v
    return out


def _validate_record(item: object, expected_id: str) -> dict:
    if not isinstance(item, dict) or item.get("id") != expected_id:
        raise ChangeError("change record does not match its folder")
    _validate_title(item.get("title"))
    _text(item.get("intent"), "intent", MAX_INTENT)
    if item.get("status") not in STATUSES:
        raise ChangeError("change record has an invalid status")
    if not isinstance(item.get("done_when"), list) or not isinstance(item.get("frozen"), list) \
            or not isinstance(item.get("pointers"), list) or not isinstance(item.get("budget"), dict):
        raise ChangeError("change record is missing done_when / frozen / pointers / budget")
    if not isinstance(item.get("created"), str) or not isinstance(item.get("updated"), str):
        raise ChangeError("change record needs created/updated times")
    item.setdefault("tests_read_only", True)
    item["revision"] = _revision(item)
    return item


def _slug(title: str) -> str:
    slug = ""
    for w in re.findall(r"[a-z0-9]+", title.lower()):
        if len(slug) + len(w) + 1 > 40:
            break
        slug = f"{slug}-{w}" if slug else w
    return slug or "change"


def _write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if not actions._atomic_rewrite(path, [json.dumps(data, ensure_ascii=False, indent=2)]):
        raise OSError(f"could not save {path.name}")


def _write(path: Path, item: dict) -> None:
    _write_json(path, {k: v for k, v in item.items() if k != "revision"})


def _load(path: Path, change_id: str) -> dict:
    try:
        raw = path.read_text(encoding="utf-8")
    except FileNotFoundError as exc:
        raise ChangeError("change not found") from exc
    try:
        item = json.loads(raw)
    except ValueError as exc:
        raise ChangeError("change file is not valid JSON") from exc
    return _validate_record(item, change_id)


def read_change(project_root: Path, change_id: str) -> dict:
    return _load(change_dir(project_root, change_id) / "change.json", change_id)


def list_changes(project_root: Path) -> list[dict]:
    """Every readable change record, oldest first; unreadable folders are reported, never fatal."""
    root = changes_root(project_root)
    out: list[dict] = []
    if not root.is_dir():
        return out
    for folder in sorted(root.iterdir(), key=lambda p: p.name)[:MAX_CHANGES]:
        if not folder.is_dir() or not _CHANGE_ID.fullmatch(folder.name):
            continue
        try:
            change_dir(project_root, folder.name)
            out.append(_load(folder / "change.json", folder.name))
        except ChangeError as exc:
            out.append({"id": folder.name, "error": str(exc)})
        except OSError:
            out.append({"id": folder.name, "error": "change file could not be read"})
    out.sort(key=lambda c: (c.get("created") or "", c["id"]))
    return out


def create_change(project_root: Path, *, intent: object, title: object = None, done_when: object = None,
                  frozen: object = None, tests_read_only: object = True, budget: object = None,
                  pointers: object = None, known: dict | None = None) -> dict:
    """A new draft change. `known` (model + code-map ids) checks pointers and frozen ids; None reads the state file."""
    project_root = Path(project_root)
    intent = _text(intent, "intent", MAX_INTENT)
    title = _validate_title(title, intent)
    known = _known_for(project_root, known)
    item = {"title": title, "intent": intent,
            "done_when": _validate_done_when(done_when, project_root),
            "frozen": _validate_ids(frozen, "frozen", MAX_FROZEN, project_root, known, paths=True),
            "tests_read_only": True if tests_read_only is None else _bool(tests_read_only, "tests_read_only"),
            "budget": _validate_budget(budget),
            "pointers": _validate_ids(pointers, "pointers", MAX_POINTERS, project_root, known)}
    root = changes_root(project_root)
    root.mkdir(parents=True, exist_ok=True)
    with actions.InboxLock(root / "changes.json"):
        if sum(1 for p in root.iterdir() if p.is_dir()) >= MAX_CHANGES:
            raise ChangeError(f"at most {MAX_CHANGES} changes per project")
        for _ in range(8):
            cid = f"{_slug(title)}-{secrets.token_hex(3)}"
            folder = change_dir(project_root, cid)
            if not folder.exists():
                break
        else:  # pragma: no cover - 8 random collisions
            raise ChangeError("could not choose a change id")
        created = _now_iso()
        item = {"id": cid, **item, "status": "draft", "created": created, "updated": created}
        folder.mkdir(parents=True, exist_ok=True)
        _write(folder / "change.json", item)
    item["revision"] = _revision(item)
    return item


def _bool(value: object, name: str) -> bool:
    if not isinstance(value, bool):
        raise ChangeError(f"{name} must be true or false")
    return value


def _check_revision(expected_revision: object, required: bool) -> None:
    if expected_revision is None and not required:
        return
    if not (isinstance(expected_revision, str) and len(expected_revision) == 64
            and all(c in "0123456789abcdef" for c in expected_revision)):
        raise ChangeError("revision must be the SHA-256 revision the page displayed")


def _mutate(project_root: Path, change_id: str, expected_revision: object, mutate, required: bool = True) -> dict:
    path = change_dir(project_root, change_id) / "change.json"
    _check_revision(expected_revision, required)
    if not path.parent.is_dir():
        raise ChangeError("change not found")
    with actions.InboxLock(path):
        item = _load(path, change_id)
        if expected_revision is not None and item["revision"] != expected_revision:
            err = ChangeConflict("the change was updated since it was displayed; reload it and try again")
            err.current = item
            raise err
        before = item["revision"]
        mutate(item)
        item["revision"] = _revision(item)
        if item["revision"] != before:
            item["updated"] = _now_iso()
            _write(path, item)
    return item


EDITABLE = ("title", "intent", "done_when", "frozen", "tests_read_only", "budget", "pointers")


def update_change(project_root: Path, change_id: str, expected_revision: object, *, known: dict | None = None,
                  **fields) -> dict:
    """Edit the brief. Only while the change is a draft, being scouted or proposed (an approved one is re-reviewed
    by moving it back to proposed first)."""
    project_root = Path(project_root)
    unknown = set(fields) - set(EDITABLE)
    if unknown:
        raise ChangeError("cannot update " + ", ".join(sorted(unknown)))
    if not fields:
        raise ChangeError("nothing to update")
    known = _known_for(project_root, known)
    new: dict = {}
    if "intent" in fields:
        new["intent"] = _text(fields["intent"], "intent", MAX_INTENT)
    if "title" in fields:
        new["title"] = _validate_title(fields["title"], new.get("intent"))
    if "done_when" in fields:
        new["done_when"] = _validate_done_when(fields["done_when"], project_root)
    if "frozen" in fields:
        new["frozen"] = _validate_ids(fields["frozen"], "frozen", MAX_FROZEN, project_root, known, paths=True)
    if "tests_read_only" in fields:
        new["tests_read_only"] = _bool(fields["tests_read_only"], "tests_read_only")
    if "pointers" in fields:
        new["pointers"] = _validate_ids(fields["pointers"], "pointers", MAX_POINTERS, project_root, known)

    def mutate(item):
        if item["status"] not in ("draft", "scouting", "proposed"):
            raise ChangeError(f"a {item['status']} change cannot be edited (only draft, scouting or proposed)")
        if "budget" in fields:
            item["budget"] = _validate_budget(fields["budget"], item.get("budget"))
        item.update(new)
    return _mutate(project_root, change_id, expected_revision, mutate)


def set_status(project_root: Path, change_id: str, status: object, expected_revision: object,
               reason: str | None = None, via: str = "page") -> dict:
    """Move a change along its lifecycle (TRANSITIONS). The page may not set `approved` (that is `review`) or
    `running` (that is `activate`, run by Claude). Leaving `running` switches the guard off."""
    if status not in STATUSES:
        raise ChangeError("status must be one of " + ", ".join(STATUSES))
    if via == "page" and status in ("approved", "running"):
        raise ChangeError("approve through review; a change starts running when Claude activates it")
    if status == "done" and (Path(project_root) / ".grex/recipe.json").exists():
        import loop_checks
        summary = loop_checks.review_summary(project_root, change_id)
        if summary["open"]:
            raise ChangeError("current code is not verified: " + "; ".join(summary["open"]))

    def mutate(item):
        if status != item["status"] and status not in TRANSITIONS[item["status"]]:
            raise ChangeError(f"a {item['status']} change cannot become {status}")
        item["status"] = status
        if status in ("stopped", "done", "abandoned") and reason:
            item["stopped"] = {"reason": _text(reason, "reason", MAX_NOTE), "at": _now_iso()}
        if status == "running":
            item.pop("stopped", None)
    item = _mutate(project_root, change_id, expected_revision, mutate, required=via == "page")
    if status not in ("running",):
        _drop_active(project_root, change_id)
    return item


def abandon_change(project_root: Path, change_id: str, expected_revision: object) -> dict:
    return set_status(project_root, change_id, "abandoned", expected_revision)


def mark_queued(project_root: Path, change_id: str, verb: str, action_id: str) -> dict:
    """Record that a scout / loop request was queued (the page says so until Claude answers)."""
    if verb not in ("scout", "loop"):
        raise ChangeError("verb must be scout or loop")
    if not isinstance(action_id, str) or not _ACTION_ID.fullmatch(action_id):
        raise ChangeError("invalid action id")

    def mutate(item):
        item[verb] = {"requested": _now_iso(), "action_id": action_id}
        if verb == "scout" and item["status"] in ("draft", "proposed", "approved", "stopped"):
            item["status"] = "scouting"
    return _mutate(project_root, change_id, None, mutate, required=False)


# ───────────────────────────── scope.json ─────────────────────────────

def _no_duplicate_keys(pairs):
    out = {}
    for k, v in pairs:
        if k in out:
            raise ValueError(f"duplicate key {k!r}")
        out[k] = v
    return out


def _reject_constant(name):
    raise ValueError(f"{name} is not JSON")


def read_scope(project_root: Path, change_id: str) -> tuple[object, str | None, str | None]:
    """(parsed scope or None, sha256 of the file bytes or None, read error or None)."""
    path = change_dir(project_root, change_id) / "scope.json"
    try:
        if path.stat().st_size > MAX_SCOPE_BYTES:
            return None, None, f"scope.json is larger than {MAX_SCOPE_BYTES // 1024} KB"
        raw = path.read_bytes()
    except FileNotFoundError:
        return None, None, None
    except OSError as exc:
        return None, None, f"scope.json cannot be read ({exc.__class__.__name__})"
    digest = hashlib.sha256(raw).hexdigest()
    try:
        return json.loads(raw.decode("utf-8"), object_pairs_hook=_no_duplicate_keys,
                          parse_constant=_reject_constant), digest, None
    except (ValueError, UnicodeDecodeError) as exc:
        return None, digest, f"scope.json is not valid JSON: {exc}"


class _Lines:
    """Line counts of evidence files, read once per validation."""

    def __init__(self, project_root: Path):
        self.root, self.cache = Path(project_root), {}

    def count(self, rel: str) -> int | None:
        if rel not in self.cache:
            target = actions.confine(self.root, rel)
            n = None
            if target is not None:
                try:
                    if target.stat().st_size <= 5_000_000:
                        with open(target, "rb") as fh:
                            data = fh.read()
                        n = data.count(b"\n") + (0 if data.endswith(b"\n") or not data else 1)
                    else:
                        n = -1          # too large to count: any line is accepted
                except OSError:
                    n = None
            self.cache[rel] = n
        return self.cache[rel]


def _check_evidence(ev: object, where: str, lines: _Lines, project_root: Path, errors: list[str]) -> None:
    items = ev if isinstance(ev, list) else [ev]
    if ev is None or (isinstance(ev, list) and not ev):
        errors.append(f"{where}.evidence: required (path + line)")
        return
    if len(items) > MAX_EVIDENCE:
        errors.append(f"{where}.evidence: at most {MAX_EVIDENCE} items")
        return
    for j, item in enumerate(items):
        at = f"{where}.evidence[{j}]" if isinstance(ev, list) else f"{where}.evidence"
        if isinstance(item, str):
            m = re.fullmatch(r"(.+?):(\d+)", item.strip())
            if not m:
                errors.append(f"{at}: expected {{path, line}} or \"path:line\"")
                continue
            path, line = m.group(1), int(m.group(2))
        elif isinstance(item, dict):
            path, line = item.get("path"), item.get("line")
            if item.get("snippet") is not None and not isinstance(item.get("snippet"), str):
                errors.append(f"{at}.snippet: must be text")
        else:
            errors.append(f"{at}: expected {{path, line}} or \"path:line\"")
            continue
        rel = clean_path(path, project_root) if isinstance(path, str) else None
        if rel is None:
            errors.append(f"{at}.path: must be a project-relative path")
            continue
        if not isinstance(line, int) or isinstance(line, bool) or line < 1:
            errors.append(f"{at}.line: must be a line number (1 or more)")
            continue
        n = lines.count(rel)
        if n is None:
            errors.append(f"{at}: {rel} is not a readable file in the project")
        elif n >= 0 and line > n:
            errors.append(f"{at}: {rel} has {n} lines, not {line}")


def validate_scope_data(scope: object, change: dict, project_root: Path, known: dict) -> tuple[list[str], list[str]]:
    """(errors, warnings) for a scope proposal (CHANGE-LOOP.md `scope.json`)."""
    project_root = Path(project_root)
    errors: list[str] = []
    warnings: list[str] = []
    if not isinstance(scope, dict):
        return ["scope must be a JSON object"], warnings
    extra = sorted(set(scope) - {"touch", "verify", "frozen", "estimate", "untested", "plan", "notes"})
    if extra:
        warnings.append("unknown keys ignored: " + ", ".join(extra))
    lines = _Lines(project_root)
    levels: dict[str, str] = {}
    new_paths: set[str] = set()
    for group in ("touch", "verify", "frozen"):
        entries = scope.get(group)
        if not isinstance(entries, list):
            errors.append(f"{group}: must be a list (may be empty)")
            continue
        if len(entries) > MAX_SCOPE_ENTRIES:
            errors.append(f"{group}: at most {MAX_SCOPE_ENTRIES} entries")
            continue
        for i, entry in enumerate(entries):
            where = f"{group}[{i}]"
            if not isinstance(entry, dict):
                errors.append(f"{where}: must be an object {{id|path, why, evidence}}")
                continue
            ref = entry.get("id") if entry.get("id") is not None else entry.get("path")
            if not isinstance(ref, str) or not ref.strip() or len(ref) > MAX_ID:
                errors.append(f"{where}: needs an id or a path")
                continue
            is_new = entry.get("new") is True
            if entry.get("new") not in (None, True, False):
                errors.append(f"{where}.new: must be true or false")
            if is_new:
                rel = clean_path(entry.get("path"), project_root) if isinstance(entry.get("path"), str) else None
                if group != "touch":
                    errors.append(f"{where}: only a touch entry can be a new file")
                elif rel is None:
                    errors.append(f"{where}.path: a new file needs a project-relative path")
                else:
                    if _exists(project_root, rel):      # fine once the loop has created it
                        warnings.append(f"{where}.path: {rel} already exists")
                    new_paths.add(rel)
                    ref = "file:" + rel
            elif not id_ok(ref.strip(), project_root, known):
                errors.append(f"{where}: {ref[:80]!r} is neither an id in the model nor an existing repo path")
                continue
            why = entry.get("why")
            if not isinstance(why, str) or not why.strip() or len(why) > MAX_WHY:
                errors.append(f"{where}.why: required (at most {MAX_WHY} characters)")
            _check_evidence(entry.get("evidence"), where, lines, project_root, errors)
            node = node_id(ref.strip(), project_root)
            if node in levels and levels[node] != group:
                errors.append(f"{where}: {node} is also listed under {levels[node]}")
            levels.setdefault(node, group)
    brief_frozen = {node_id(f.rstrip("/"), project_root) for f in change.get("frozen") or []}
    for node, group in levels.items():
        if group == "touch" and node in brief_frozen:
            errors.append(f"touch: {node} is frozen by the brief (must not change)")
    missing_frozen = sorted(brief_frozen - {n for n, g in levels.items() if g == "frozen"})
    if missing_frozen:
        warnings.append("frozen: the brief also freezes " + ", ".join(missing_frozen[:5]) + " (kept frozen)")

    est = scope.get("estimate")
    if not isinstance(est, dict) or any(not isinstance(est.get(k), int) or isinstance(est.get(k), bool) or est.get(k) < 0
                                        for k in ("lines", "files")):
        errors.append("estimate: must be {lines, files} with whole numbers")
    else:
        budget = change.get("budget") or DEFAULT_BUDGET
        if est["lines"] > budget.get("lines", DEFAULT_BUDGET["lines"]):
            warnings.append(f"estimate: {est['lines']} lines exceed the budget of {budget.get('lines')}")

    untested = scope.get("untested")
    if not isinstance(untested, list) or not all(isinstance(u, str) for u in untested):
        errors.append("untested: must be a list of ids (may be empty)")
        untested = []
    else:
        for i, u in enumerate(untested):
            if not (id_ok(u, project_root, known) or clean_path(u.replace("file:", "", 1)) in new_paths):
                errors.append(f"untested[{i}]: {u[:80]!r} is neither an id in the model nor an existing repo path")

    plan = scope.get("plan")
    kinds: list[str] = []
    if not isinstance(plan, list) or not plan:
        errors.append("plan: needs at least one step")
        plan = []
    elif len(plan) > MAX_PLAN:
        errors.append(f"plan: at most {MAX_PLAN} steps")
        plan = []
    for i, step in enumerate(plan):
        where = f"plan[{i}]"
        if not isinstance(step, dict):
            errors.append(f"{where}: must be an object {{step, kind, title, check, targets}}")
            continue
        if step.get("step") != i + 1 or isinstance(step.get("step"), bool):
            errors.append(f"{where}.step: must be {i + 1} (steps are numbered 1, 2, 3 … in order)")
        if step.get("kind") not in STEP_KINDS:
            errors.append(f"{where}.kind: must be cover, tidy or change")
        else:
            kinds.append(step["kind"])
        title = step.get("title")
        if not isinstance(title, str) or not title.strip() or len(title) > MAX_TITLE:
            errors.append(f"{where}.title: required (at most {MAX_TITLE} characters)")
        check = step.get("check")
        if not isinstance(check, dict) or check.get("kind") not in CHECK_KINDS:
            errors.append(f"{where}.check: must be {{kind: command|test, value}}")
        elif not isinstance(check.get("value"), str) or not check["value"].strip() or len(check["value"]) > MAX_VALUE:
            errors.append(f"{where}.check.value: required (at most {MAX_VALUE} characters)")
        elif check["kind"] == "test":
            rel = clean_path(check["value"], project_root)
            if rel is None or (_exists(project_root, rel) != "file" and rel not in new_paths):
                errors.append(f"{where}.check: test file {check['value'][:80]!r} neither exists nor is a new touch file")
        targets = step.get("targets")
        if not isinstance(targets, list) or not targets or not all(isinstance(t, str) for t in targets):
            errors.append(f"{where}.targets: needs at least one id")
            continue
        for j, t in enumerate(targets):
            rel = clean_path(t[5:] if t.startswith("file:") else t)
            if not (id_ok(t, project_root, known) or rel in new_paths):
                errors.append(f"{where}.targets[{j}]: {t[:80]!r} is neither an id in the model nor an existing repo path")
            elif step.get("kind") in ("tidy", "change") and levels.get(node_id(t, project_root)) not in ("touch", None):
                warnings.append(f"{where}.targets[{j}]: {t[:80]} is listed as {levels[node_id(t, project_root)]}, not touch")
    order = {k: n for n, k in enumerate(STEP_KINDS)}
    if kinds and any(order[a] > order[b] for a, b in zip(kinds, kinds[1:])):
        warnings.append("plan: steps are usually ordered cover → tidy → change")
    if untested and "cover" not in kinds:
        warnings.append("plan: targets are untested but there is no cover step")
    notes = scope.get("notes")
    if notes is not None and (not isinstance(notes, str) or len(notes) > MAX_NOTES):
        errors.append(f"notes: must be text of at most {MAX_NOTES} characters")
    return errors, warnings


def validate_scope(project_root: Path, change_id: str, known: dict | None = None,
                   change: dict | None = None) -> dict:
    """-> {file, exists, valid, errors, warnings, hash, scope (only when valid)}."""
    project_root = Path(project_root)
    change = change or read_change(project_root, change_id)
    path = change_dir(project_root, change_id) / "scope.json"
    data, digest, error = read_scope(project_root, change_id)
    out = {"file": _rel(project_root, path) if path.exists() else f"specs/changes/{change_id}/scope.json",
           "exists": path.exists(), "valid": False, "errors": [], "warnings": [], "hash": digest, "scope": None}
    if error:
        out["errors"] = [error]
        return out
    if data is None:
        out["errors"] = ["no scope proposal yet (Scout writes scope.json)"]
        return out
    errors, warnings = validate_scope_data(data, change, project_root, _known_for(project_root, known))
    out.update(valid=not errors, errors=errors[:40], error_count=len(errors), warnings=warnings[:20])
    if not errors:
        out["scope"] = data
    return out


# ───────────────────────────── review.json ─────────────────────────────

def read_review(project_root: Path, change_id: str) -> dict | None:
    path = change_dir(project_root, change_id) / "review.json"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) else None


def review_change(project_root: Path, change_id: str, expected_revision: object, *, promote: object = None,
                  demote: object = None, budget: object = None, cover: object = None, scope_hash: object = None,
                  known: dict | None = None) -> tuple[dict, dict]:
    """The person approves the scope with their adjustments: writes review.json and sets the status to approved.

    promote / demote: ids moved one level towards touch / towards frozen (frozen < verify < touch); an id outside the
    scope becomes touch (promoted) or frozen (demoted). cover: "keep" | "drop" the plan's cover steps."""
    project_root = Path(project_root)
    _check_revision(expected_revision, True)
    known = _known_for(project_root, known)
    change = read_change(project_root, change_id)
    if change["revision"] != expected_revision:
        err = ChangeConflict("the change was updated since it was displayed; reload it and try again")
        err.current = change
        raise err
    if change["status"] not in ("proposed", "approved", "stopped"):
        raise ChangeError(f"a {change['status']} change cannot be approved (scout it first)")
    checked = validate_scope(project_root, change_id, known, change)
    if not checked["valid"]:
        raise ChangeError("the scope proposal is not valid: " + "; ".join(checked["errors"][:3]))
    if scope_hash is not None and scope_hash != checked["hash"]:
        err = ChangeConflict("the scope proposal changed since it was displayed; review it again")
        err.current = change
        raise err
    if cover is None:
        cover = "keep"
    if cover not in COVER:
        raise ChangeError("cover must be keep or drop")
    promoted = _validate_ids(promote, "promote", MAX_SCOPE_ENTRIES, project_root, known)
    demoted = _validate_ids(demote, "demote", MAX_SCOPE_ENTRIES, project_root, known)
    if set(promoted) & set(demoted):
        raise ChangeError("an id cannot be promoted and demoted")
    review = {"change": change_id, "scope_hash": checked["hash"], "promoted": promoted, "demoted": demoted,
              "budget": _validate_budget(budget, change.get("budget")),
              "cover": "kept" if cover == "keep" else "dropped", "at": _now_iso()}

    def mutate(item):
        if item["status"] not in ("proposed", "approved", "stopped"):
            raise ChangeError(f"a {item['status']} change cannot be approved")
        _write_json(change_dir(project_root, change_id) / "review.json", review)
        item["status"] = "approved"
        item.pop("stopped", None)
    item = _mutate(project_root, change_id, expected_revision, mutate)
    return item, review


def _entry_node(e: object, project_root: Path) -> str | None:
    """The map node of a scope entry (a new file: `file:<path>`)."""
    if not isinstance(e, dict):
        return None
    if e.get("new") is True and isinstance(e.get("path"), str):
        rel = clean_path(e["path"], project_root)
        return "file:" + rel if rel else None
    ref = e.get("id") if e.get("id") is not None else e.get("path")
    return node_id(ref.strip(), project_root) if isinstance(ref, str) and ref.strip() else None


def effective_scope(change: dict, scope: dict | None, review: dict | None, project_root: Path) -> dict:
    """touch / verify / frozen node ids after the person's review (brief frozen ids stay frozen unless promoted)."""
    level: dict[str, int] = {}
    if isinstance(scope, dict):
        for value, group in ((0, "frozen"), (1, "verify"), (2, "touch")):
            for e in scope.get(group) or []:
                node = _entry_node(e, project_root)
                if node:
                    level.setdefault(node, value)
    for f in change.get("frozen") or []:
        level[node_id(f.rstrip("/"), project_root)] = 0
    if isinstance(review, dict):
        for n in review.get("promoted") or []:
            n = node_id(n, project_root)
            level[n] = 2 if n not in level else min(2, level[n] + 1)
        for n in review.get("demoted") or []:
            n = node_id(n, project_root)
            level[n] = 0 if n not in level else max(0, level[n] - 1)
    names = {0: "frozen", 1: "verify", 2: "touch"}
    out = {"touch": [], "verify": [], "frozen": []}
    for n in sorted(level):
        out[names[level[n]]].append(n)
    return out


def plan_steps(scope: dict | None, review: dict | None) -> list[dict]:
    """The plan in order, without cover steps when the person dropped them."""
    plan = [s for s in (scope or {}).get("plan") or [] if isinstance(s, dict)]
    if isinstance(review, dict) and review.get("cover") == "dropped":
        plan = [s for s in plan if s.get("kind") != "cover"]
    return plan


def final_budget(change: dict, review: dict | None) -> dict:
    budget = (review or {}).get("budget") if isinstance(review, dict) else None
    return dict(budget if isinstance(budget, dict) else change.get("budget") or DEFAULT_BUDGET)


# ───────────────────────────── guard paths (active.json) ─────────────────────────────

def _walk_tests(project_root: Path) -> list[str]:
    root = Path(project_root).resolve()
    out: list[str] = []
    seen = 0
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if not d.startswith(".") and d not in _WALK_SKIP
                             and not (Path(dirpath, d) / "pyvenv.cfg").exists())
        rel_dir = Path(dirpath).relative_to(root).as_posix()
        if rel_dir == "specs/changes" or rel_dir.startswith("specs/changes/"):
            dirnames[:] = []
            continue
        parts = set(rel_dir.split("/")) if rel_dir != "." else set()
        for fn in sorted(filenames):
            seen += 1
            if seen > 50000 or len(out) >= MAX_GUARD_CHECKS:
                return out
            if fn.startswith("."):
                continue
            if _TEST_NAME.search(fn) or (parts & _TEST_DIRS):
                rel = fn if rel_dir == "." else f"{rel_dir}/{fn}"
                if not actions.hidden_rel(rel):
                    out.append(rel)
    return out


def _command_paths(command: str, project_root: Path) -> list[str]:
    try:
        tokens = shlex.split(command.replace("\\", "/"))
    except ValueError:
        tokens = command.replace("\\", "/").split()
    out = []
    for t in tokens:
        t = t.split("::", 1)[0]                      # pytest node ids: tests/test_a.py::test_x
        rel = clean_path(t, project_root)
        if rel and _exists(project_root, rel) == "file":
            out.append(rel)
    return out


def guard_paths(project_root: Path, change: dict, scope: dict | None, review: dict | None,
                known: dict | None = None) -> dict:
    """{frozen: [paths], checks: [paths]} — what the guard denies while the loop runs."""
    project_root = Path(project_root)
    known = _known_for(project_root, known)
    eff = effective_scope(change, scope, review, project_root)
    frozen: list[str] = []
    for node in eff["frozen"]:
        for p in node_paths(node, project_root, known):
            if p not in frozen:
                frozen.append(p)
    checks: list[str] = []

    def add_check(rel):
        if rel and rel not in checks and not path_matches(rel, frozen):
            checks.append(rel)
    for item in change.get("done_when") or []:
        if item.get("kind") == "test":
            add_check(clean_path(item.get("value"), project_root))
        elif item.get("kind") == "command":
            for rel in _command_paths(item.get("value") or "", project_root):
                add_check(rel)
    for step in plan_steps(scope, review):
        check = step.get("check") if isinstance(step.get("check"), dict) else {}
        if check.get("kind") == "test":
            rel = clean_path(check.get("value"), project_root)
            if rel and _exists(project_root, rel) == "file":
                add_check(rel)
        elif check.get("kind") == "command":
            for rel in _command_paths(check.get("value") or "", project_root):
                add_check(rel)
    if change.get("tests_read_only", True):
        for rel in _walk_tests(project_root):
            if len(checks) >= MAX_GUARD_CHECKS:
                break
            add_check(rel)
    return {"frozen": sorted(frozen), "checks": sorted(checks)}


def read_active(project_root: Path) -> dict | None:
    try:
        data = json.loads(active_path(project_root).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) else None


def _drop_active(project_root: Path, change_id: str) -> bool:
    path = active_path(project_root)
    active = read_active(project_root)
    if path.exists() and active is not None and active.get("change") == change_id:
        try:
            path.unlink()
            return True
        except OSError:
            return False
    return False


def loop_ready(project_root: Path, change: dict, known: dict | None = None) -> dict:
    """Checks that an approved change can run: a valid scope, a review of exactly that scope. -> validated scope."""
    if change["status"] not in ("approved", "running", "stopped"):
        raise ChangeError(f"a {change['status']} change cannot run (approve its scope first)")
    review = read_review(project_root, change["id"])
    if review is None:
        raise ChangeError("the change has no approval (review.json) yet")
    checked = validate_scope(project_root, change["id"], known, change)
    if not checked["valid"]:
        raise ChangeError("the scope proposal is not valid: " + "; ".join(checked["errors"][:3]))
    if review.get("scope_hash") != checked["hash"]:
        raise ChangeConflict("scope.json changed after it was approved; review and approve it again")
    return {"scope": checked["scope"], "review": review, "hash": checked["hash"]}


def tiny_scope(scope):
    """A reviewed Run click may approve a one-file, one-sentence change; runtime budget still applies."""
    if not isinstance(scope, dict):
        return False
    touches = scope.get("touch", [])
    return (len(touches) == 1 and not touches[0].get("new") and not scope.get("untested")
            and 0 < scope.get("estimate", {}).get("lines", 0) <= 12
            and 0 < len(scope.get("plan", [])) <= 2
            and all(s.get("kind") != "cover" for s in scope["plan"]))


def activate(project_root: Path, change_id: str, known: dict | None = None) -> dict:
    """Switch the guard on for this change (active.json) and mark it running."""
    project_root = Path(project_root)
    change = read_change(project_root, change_id)
    ready = loop_ready(project_root, change, known)
    current = read_active(project_root)
    if current and current.get("change") not in (None, change_id) and active_path(project_root).exists():
        raise ChangeError(f"change {current.get('change')} is running; deactivate it first")
    paths = guard_paths(project_root, change, ready["scope"], ready["review"], known)
    active = {"change": change_id, "frozen": paths["frozen"], "checks": paths["checks"]}
    import loop_checks
    rec = loop_checks.approved_recipe(project_root, required=False)
    if rec:
        active["recipe_version"] = rec["version"]
        active["checks"] = sorted(set(active["checks"]) | {p for p in loop_checks.evaluator_paths(project_root, rec)
                                                         if (project_root / p).is_file()})
        active["protected_hashes"] = loop_checks.protected_hashes(project_root, active)
    with actions.InboxLock(active_path(project_root)):
        _write_json(active_path(project_root), active)
    if change["status"] != "running":
        set_status(project_root, change_id, "running", None, via="cli")
    return active


def deactivate(project_root: Path, change_id: str | None = None, reason: str | None = None) -> dict | None:
    """Switch the guard off; a running change becomes stopped (the person approves or sets it done)."""
    project_root = Path(project_root)
    current = read_active(project_root)
    if change_id is None:
        change_id = current.get("change") if current else None
    if change_id is None:
        if active_path(project_root).exists():
            active_path(project_root).unlink()
        return None
    _validate_id(change_id)
    if current and current.get("change") not in (None, change_id):
        raise ChangeError(f"the active change is {current.get('change')}, not {change_id}")
    if active_path(project_root).exists():
        with actions.InboxLock(active_path(project_root)):
            active_path(project_root).unlink()
    change = read_change(project_root, change_id)
    if change["status"] == "running":
        change = set_status(project_root, change_id, "stopped", None, reason=reason, via="cli")
    import loop_checks
    loop_checks.write_resume(project_root, change_id, stop_reason=reason or "stopped by person")
    return change


# ───────────────────────────── progress.jsonl ─────────────────────────────

def _progress_path(project_root: Path, change_id: str) -> Path:
    return change_dir(project_root, change_id) / "progress.jsonl"


def read_progress(project_root: Path, change_id: str) -> tuple[list[dict], list[str]]:
    """(entries, errors) — a damaged line is reported and skipped, never fatal."""
    path = _progress_path(project_root, change_id)
    try:
        raw = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return [], []
    entries, errors = [], []
    for i, ln in enumerate(raw.splitlines()[:MAX_PROGRESS_LINES], 1):
        if not ln.strip():
            continue
        try:
            o = json.loads(ln)
        except ValueError:
            errors.append(f"progress.jsonl:{i}: not JSON")
            continue
        if (not isinstance(o, dict) or not isinstance(o.get("step"), int) or not isinstance(o.get("turn"), int)
                or not isinstance(o.get("checks"), list)):
            errors.append(f"progress.jsonl:{i}: missing step / turn / checks")
            continue
        o["checks"] = [c for c in o["checks"] if isinstance(c, dict) and isinstance(c.get("check"), str)
                       and c.get("status") in CHECK_STATUSES]
        o["touched"] = [t for t in o.get("touched") or [] if isinstance(t, str)]
        o["frozen_touched"] = [t for t in o.get("frozen_touched") or [] if isinstance(t, str)]
        diff = o.get("diff") if isinstance(o.get("diff"), dict) else {}
        o["diff"] = {"lines": diff.get("lines") if isinstance(diff.get("lines"), int) else 0,
                     "files": diff.get("files") if isinstance(diff.get("files"), int) else 0}
        entries.append(o)
    return entries, errors


def parse_check(raw: str) -> dict:
    name, sep, status = raw.rpartition("=")
    if not sep or not name.strip() or status.strip() not in CHECK_STATUSES or len(name) > MAX_VALUE:
        raise ChangeError(f"--check {raw[:80]!r}: expected <name>=pass|fail|error")
    return {"check": name.strip(), "status": status.strip()}


def record_progress(project_root: Path, change_id: str, *, step: int, turn: int, checks: list[dict],
                    diff_lines: int, diff_files: int, touched: list[str], note: str | None = None,
                    known: dict | None = None, receipts: list[str] | None = None,
                    hypothesis: str | None = None, next_action: str | None = None) -> tuple[dict, list[str]]:
    """Append one progress line; frozen_touched is computed here from the record. -> (entry, stop reasons)."""
    project_root = Path(project_root)
    change = read_change(project_root, change_id)
    if change["status"] not in ("approved", "running", "stopped"):
        raise ChangeError(f"a {change['status']} change has no loop to record (approve and activate it first)")
    import loop_checks
    previous, _ = read_progress(project_root, change_id)
    if previous and turn < max(e["turn"] for e in previous):
        raise ChangeError("turn accounting cannot go backwards on resume")
    candidate = None
    if receipts:
        measured, candidate = loop_checks.measured_checks(project_root, change_id, receipts)
        checks = [dict(c, source="reported") for c in checks] + measured
        actual = loop_checks.actual_diff(project_root, change_id)
        diff_lines, diff_files, touched = actual["lines"], actual["files"], actual["touched"]
    else:
        checks = [dict(c, source="reported") for c in checks]
    for name, v in (("step", step), ("turn", turn), ("diff lines", diff_lines), ("diff files", diff_files)):
        if not isinstance(v, int) or isinstance(v, bool) or v < 0:
            raise ChangeError(f"{name} must be a whole number (0 or more)")
    if not checks or len(checks) > MAX_CHECKS:
        raise ChangeError(f"record 1 to {MAX_CHECKS} checks (--check <name>=pass|fail|error)")
    review = read_review(project_root, change_id)
    data, _, _ = read_scope(project_root, change_id)
    scope = data if isinstance(data, dict) else None
    steps = {s.get("step") for s in plan_steps(scope, review)}
    if step and steps and step not in steps:
        raise ChangeError(f"step {step} is not in the approved plan (steps: {', '.join(str(s) for s in sorted(steps))})")
    clean: list[str] = []
    for t in touched[:MAX_TOUCHED]:
        rel = clean_path(t, project_root)
        if rel is None:
            if receipts:
                continue  # Git-measured hidden paths still count toward the budget; they have no public map node.
            raise ChangeError(f"--touched {t[:80]!r} is not a project path")
        if rel not in clean:
            clean.append(rel)
    if note is not None and (len(note) > MAX_NOTE or "\x00" in note):
        raise ChangeError(f"note: at most {MAX_NOTE} characters")
    active = read_active(project_root)
    if active and active.get("change") == change_id:
        guard = {"frozen": [p for p in active.get("frozen") or [] if isinstance(p, str)],
                 "checks": [p for p in active.get("checks") or [] if isinstance(p, str)]}
    else:   # no active guard: the frozen paths and explicit check files from the record
        guard = guard_paths(project_root, dict(change, tests_read_only=False), scope, review, known)
        guard["checks"] = [c for c in guard["checks"] if not any(
            isinstance(s.get("check"), dict) and s["check"].get("value") == c and s.get("step") == step
            for s in plan_steps(scope, review))]
    frozen_touched = [t for t in clean if path_matches(t, guard["frozen"]) or path_matches(t, guard["checks"])]
    if receipts and active and "protected_hashes" in active:
        frozen_touched = loop_checks.protected_changed(project_root, active)
    entry = {"at": _now_iso(), "step": step, "turn": turn, "checks": checks,
             "diff": {"lines": diff_lines, "files": diff_files}, "touched": clean,
             "frozen_touched": frozen_touched, "note": (note or "").strip()}
    if receipts:
        entry.update(receipts=receipts, candidate=candidate, source="measured")
    else:
        entry["source"] = "reported"
    path = _progress_path(project_root, change_id)
    with actions.InboxLock(path):
        with open(path, "a", encoding="utf-8", newline="\n") as fh:
            fh.write(json.dumps(entry, ensure_ascii=False, separators=(",", ":")) + "\n")
    # a passing cover step's new test becomes a check the rest of the loop must not edit
    if active and active.get("change") == change_id and all(c["status"] == "pass" for c in checks):
        step_def = next((s for s in plan_steps(scope, review) if s.get("step") == step), None)
        check = (step_def or {}).get("check") if isinstance((step_def or {}).get("check"), dict) else {}
        rel = clean_path(check.get("value"), project_root) if check.get("kind") == "test" else None
        if step_def and step_def.get("kind") == "cover" and rel and _exists(project_root, rel) == "file" \
                and rel not in (active.get("checks") or []):
            active = dict(active, checks=sorted(set(active.get("checks") or []) | {rel}))
            with actions.InboxLock(active_path(project_root)):
                _write_json(active_path(project_root), active)
    budget = final_budget(change, review)
    stops = []
    if frozen_touched:
        stops.append("frozen path or check file touched: " + ", ".join(frozen_touched[:5]))
    if diff_lines > budget["lines"]:
        stops.append(f"diff budget exceeded: {diff_lines} > {budget['lines']} lines")
    if turn >= budget["turns"]:
        stops.append(f"turn budget reached: {turn} of {budget['turns']}")
    loop_checks.write_resume(project_root, change_id, hypothesis=hypothesis, next_action=next_action,
                             stop_reason="budget" if diff_lines > budget["lines"] else
                             "turns" if turn >= budget["turns"] else None)
    return entry, stops


def _line_status(entry: dict) -> str:
    checks = entry.get("checks") or []
    if not checks:
        return "none"
    return "green" if all(c["status"] == "pass" for c in checks) else "red"


def node_status(effective: dict, plan: list[dict], entries: list[dict], project_root: Path) -> dict[str, str]:
    """unknown / red / green / regressed per map node, from the progress lines in order.

    A line colours the targets of its plan step and the files it touched: green when all its checks pass, red when one
    fails or errors, regressed when the node was green before. A check (named by its plan check value, `step N`,
    `step-N` or `N`) that passed in an earlier line and fails now marks its step's targets regressed; when it passes
    again they are green."""
    nodes = set(effective.get("touch") or []) | set(effective.get("verify") or [])
    step_targets: dict[int, set[str]] = {}
    check_nodes: dict[str, set[str]] = {}
    for s in plan:
        targets = {node_id(t, project_root) for t in s.get("targets") or [] if isinstance(t, str)}
        n = s.get("step")
        step_targets[n] = targets
        nodes |= targets
        check = s.get("check") if isinstance(s.get("check"), dict) else {}
        for key in (check.get("value"), f"step {n}", f"step-{n}", str(n)):
            if isinstance(key, str) and key:
                check_nodes.setdefault(key, set()).update(targets)
    status = {n: "unknown" for n in nodes}
    passed: set[str] = set()
    for e in entries:
        ok = _line_status(e)
        affected = set(step_targets.get(e.get("step"), set())) | {"file:" + t for t in e.get("touched") or []}
        for n in affected:
            prev = status.get(n, "unknown")
            if ok == "green":
                status[n] = "green"
            elif ok == "red":
                status[n] = "regressed" if prev in ("green", "regressed") else "red"
        results = {c["check"]: c["status"] for c in e.get("checks") or []}
        for name, st in results.items():
            if st != "pass" and name in passed:
                for n in check_nodes.get(name, ()):
                    status[n] = "regressed"
        for name, st in results.items():
            if st == "pass":
                passed.add(name)
                for n in check_nodes.get(name, ()):
                    if status.get(n) == "regressed" and not any(
                            results.get(other) not in (None, "pass") for other, ns in check_nodes.items() if n in ns):
                        status[n] = "green"
    return dict(sorted(status.items()))


def progress_summary(change: dict, review: dict | None, entries: list[dict], errors: list[str]) -> dict:
    budget = final_budget(change, review)
    last = entries[-1] if entries else None
    turns = max((e["turn"] for e in entries), default=0)
    diff = last["diff"] if last else None
    passed: set[str] = set()
    regressions: list[str] = []
    for e in entries:
        res = {c["check"]: c["status"] for c in e["checks"]}
        regressions = [n for n, st in res.items() if st != "pass" and n in passed]
        passed |= {n for n, st in res.items() if st == "pass"}
    steps: dict[str, str] = {}
    for e in entries:
        steps[str(e["step"])] = _line_status(e)
    return {
        "count": len(entries),
        "errors": errors[:20],
        "last": None if last is None else {
            "at": last.get("at"), "step": last["step"], "turn": last["turn"], "status": _line_status(last),
            "checks": {s: sum(1 for c in last["checks"] if c["status"] == s) for s in CHECK_STATUSES},
            "failing": [c["check"] for c in last["checks"] if c["status"] != "pass"][:20],
            "source": last.get("source", "reported"), "receipts": last.get("receipts", []),
            "note": last.get("note") or ""},
        "steps": steps,
        "turns": turns,
        "diff": diff,
        "budget": budget,
        "over_budget": {"lines": bool(diff and diff["lines"] > budget["lines"]), "turns": turns >= budget["turns"]},
        "violations": [{"at": e.get("at"), "step": e["step"], "turn": e["turn"], "paths": e["frozen_touched"]}
                       for e in entries if e["frozen_touched"]][:50],
        "regressions": regressions,
    }


# ───────────────────────────── state.json `changes` ─────────────────────────────

def guard_installed(project_root: Path) -> list[str]:
    """Claude settings files of this project that mention the change guard hook."""
    out = []
    for rel in SETTINGS_FILES:
        try:
            if GUARD_NAME in (Path(project_root) / rel).read_text(encoding="utf-8", errors="replace"):
                out.append(rel)
        except OSError:
            continue
    return out


def guard_snippet(project_root: Path) -> str:
    entry = {"type": "command", "command": "bash \"$CLAUDE_PROJECT_DIR\"/.claude/hooks/change-guard.sh"}
    return json.dumps({"hooks": {"PreToolUse": [{"matcher": "Write|Edit|MultiEdit|NotebookEdit|Bash",
                                                  "hooks": [entry]}]}}, indent=2)


def guard_state(project_root: Path) -> dict:
    """state.json `change_guard`: the active change (active.json) and whether the hook appears installed."""
    project_root = Path(project_root)
    settings = guard_installed(project_root)
    active = read_active(project_root)
    exists = active_path(project_root).exists()
    out = {"active": None, "file": None, "frozen": [], "checks": [], "installed": bool(settings),
           "settings": settings, "error": None}
    if exists:
        out["file"] = "specs/changes/active.json"
        if active is None or not isinstance(active.get("change"), str):
            out["error"] = "active.json is not a valid guard record (the guard denies all writes it cannot judge)"
        else:
            out.update(active=active["change"],
                       frozen=[p for p in active.get("frozen") or [] if isinstance(p, str)],
                       checks=[p for p in active.get("checks") or [] if isinstance(p, str)])
    if not settings:
        out["enable_snippet"] = guard_snippet(project_root)
    return out


def change_state(project_root: Path, change: dict, known: dict, active_id: str | None) -> dict:
    cid = change["id"]
    rec = {k: change.get(k) for k in ("id", "title", "intent", "done_when", "frozen", "tests_read_only", "budget",
                                      "pointers", "status", "created", "updated", "revision", "scout", "loop", "stopped",
                                      "feedback", "recipe_approval", "run")}
    rec["file"] = f"specs/changes/{cid}/change.json"
    scope = validate_scope(project_root, cid, known, change)
    rec["scope"] = scope
    review = read_review(project_root, cid)
    rec["review"] = review
    rec["review_current"] = bool(review and scope["hash"] and review.get("scope_hash") == scope["hash"])
    rec["effective"] = effective_scope(change, scope["scope"], review, project_root) if scope["valid"] else None
    entries, errors = read_progress(project_root, cid)
    rec["progress"] = dict(progress_summary(change, review, entries, errors),
                           file=f"specs/changes/{cid}/progress.jsonl")
    plan = plan_steps(scope["scope"], review) if scope["valid"] else []
    rec["plan"] = plan
    rec["tiny"] = tiny_scope(scope["scope"]) if scope["valid"] else False
    import loop_checks
    current, tree = loop_checks.current_results(project_root, cid)
    valid = {r["id"] for r in current}
    if rec["progress"].get("last") and rec["progress"]["last"].get("source") == "measured":
        last = rec["progress"]["last"]
        if any(rid not in valid for rid in last.get("receipts", [])):
            last["source"] = "earlier measurement"
            last["checks"] = {"pass": 0, "fail": 0, "error": 0}
    measured = []
    for entry in entries:
        cs = [c for c in entry["checks"] if c.get("receipt") in valid and c.get("source") == "measured"]
        if cs:
            measured.append(dict(entry, checks=cs))
    rec["node_status"] = node_status(rec["effective"] or {}, plan, measured, project_root)
    rec["reported_node_status"] = node_status(rec["effective"] or {}, plan, entries, project_root)
    rec["verification"] = loop_checks.review_summary(project_root, cid, current=(current, tree)) if loop_checks.read_receipts(project_root, cid) else None
    rec["resume"] = loop_checks.read_resume(project_root, cid)
    try:
        recipe = loop_checks.recipe(project_root, required=False)
        rec["recipe"] = recipe
        rec["recipe_approved"] = bool(recipe and any(c.get("recipe_approval", {}).get("version") == recipe["version"]
                                                    for c in list_changes(project_root)))
    except ChangeError as exc:
        rec["recipe_error"] = str(exc)
    rec["active"] = active_id == cid
    return rec


def state_changes(project_root: Path, known: dict | None = None) -> list[dict]:
    """The `changes` section of state.json. Deterministic (no clock); a broken record is listed with its error."""
    project_root = Path(project_root)
    known = _known_for(project_root, known)
    active = read_active(project_root)
    active_id = active.get("change") if active else None
    out = []
    for change in list_changes(project_root):
        if "error" in change:
            out.append({"id": change["id"], "error": change["error"]})
            continue
        try:
            out.append(change_state(project_root, change, known, active_id))
        except (ChangeError, OSError) as exc:
            out.append({"id": change["id"], "error": str(exc)})
    return out


def record_fingerprint(project_root: Path, change_id: str) -> str:
    """Hash of the change's record files (a scout / loop preview is stale when any of them changes)."""
    digest = hashlib.sha256()
    folder = change_dir(project_root, change_id)
    for name in ("change.json", "scope.json", "review.json"):
        digest.update(name.encode() + b"\0")
        try:
            digest.update(hashlib.sha256((folder / name).read_bytes()).digest())
        except OSError:
            digest.update(b"absent\0")
    return digest.hexdigest()


# ───────────────────────────── the scout and loop requests ─────────────────────────────

def _done_lines(change: dict) -> list[str]:
    out = []
    for item in change.get("done_when") or []:
        if item["kind"] == "command":
            out.append(f"  - command `{item['value']}`")
        elif item["kind"] == "test":
            out.append(f"  - test `{item['value']}`")
        else:
            out.append("  - Claude proposes the checks" + (f": {item['value']}" if item.get("value") else ""))
    return out or ["  - Claude proposes the checks"]


def _brief_lines(change: dict) -> list[str]:
    frozen = ", ".join(f"`{f}`" for f in change.get("frozen") or []) or "nothing named"
    budget = change.get("budget") or DEFAULT_BUDGET
    return ["The person's brief:",
            f"- Intent: {' '.join(change['intent'].split())}",
            "- Done when:", *_done_lines(change),
            f"- Must not change: {frozen}" + ("; existing tests are read-only" if change.get("tests_read_only", True) else ""),
            f"- Budget: about {budget['lines']} changed lines and {budget['turns']} turns"]


def _cli(project_root: Path, session_root: Path) -> tuple[str, str]:
    tools = problems._shown(HERE, session_root)
    proj = problems._shown(Path(project_root), session_root)
    python = Path(sys.executable).resolve().as_posix()
    return f'"{python}" -B "{tools}/changes.py"', f'--root "{proj}"'


def check_can_scout(change: dict) -> None:
    if change["status"] not in ("draft", "scouting", "proposed", "approved", "stopped"):
        raise ChangeError(f"a {change['status']} change cannot be scouted")


def scout_preamble(change: dict, project_root: Path, session_root: Path, state: dict | None = None) -> str:
    """The fixed, deterministic task for verb `scout` (the person's intent follows it)."""
    cid = change["id"]
    cli, root_arg = _cli(project_root, session_root)
    scope_file = problems._shown(change_dir(project_root, cid) / "scope.json", session_root)
    pointers = change.get("pointers") or []
    pointer = ("The person pointed at " + ", ".join(f"`{p}`" for p in pointers) + ". That is where to start, not a "
               "fence: " if pointers else "The person pointed at nothing; start from the intent and ")
    settings = guard_installed(project_root)
    hooks_dir = HERE.parent / "hooks"
    hook_src = problems._shown(hooks_dir, session_root) if (hooks_dir / "change-guard.sh").is_file() else \
        "the pipeline repository's hooks/ folder"
    if settings:
        guard = [f"5. The change guard hook is installed ({', '.join(settings)}); nothing to do."]
    else:
        guard = [f"5. The change guard (`change-guard.sh`) is not installed in this repository's Claude settings. While "
                 "the loop runs it denies edits to frozen paths and check files. Say so in your report and give the "
                 f"person this snippet for `.claude/settings.json` (merged into its `hooks`), with the files "
                 f"`change-guard.sh`, `change-guard.py` and `run-python.sh` copied from `{hook_src}` into "
                 "`.claude/hooks/`. Do not edit the settings yourself; a new hook may need a session restart (or a "
                 "look at `/hooks`) to take effect:",
                 "", "```json", guard_snippet(project_root), "```"]
    lines = [
        f"**Scout the change “{' '.join(change['title'].split())}” (`change:{cid}`): read-only. Propose its scope; "
        "change nothing.**",
        "",
        *_brief_lines(change),
        "",
        pointer + "read anything in the repository the change needs (read-only) and cite path + line for whatever "
        "you use.",
        "",
        "1. Explore read-only: the code that implements the intent, its callers and callees, the tests that exercise it "
        "and its configuration. Do not create, edit, move or delete any project file except the scope file below; do "
        "not run commands that write (formatters, installs, migrations, git commands that change the tree). "
        "The only additional permitted draft is `.grex/recipe.json`: reuse existing scripts, never install or run them. "
        "Recipe JSON: {version:1, commands:{name:{command:[executable,args...],cwd:'.',timeout:120,category:'logic',"
        "paths:[evaluator files]}}, setup:[], fixtures:[], fast:[names], full:[names], start:name|null, readiness:name|null}. "
        "The person reviews command text and approves the content hash once. Do not edit an existing approved recipe.",
        f"2. Write `{scope_file}` as JSON with exactly these keys: `touch`, `verify`, `frozen` (lists of entries), "
        "`estimate` `{\"lines\": N, \"files\": N}`, `untested` (ids), `plan` (steps), `notes` (text). An entry is "
        "`{\"id\": \"file:src/a.py\", \"why\": \"…\", \"evidence\": [{\"path\": \"src/a.py\", \"line\": 12, "
        "\"snippet\": \"…\"}]}` — use `\"path\"` instead of `\"id\"` for a plain repo path, and add `\"new\": true` to a "
        "touch entry for a file the change must create. Ids are code-map ids (`file:<path>`, `region:<folder>`) or "
        "any id in the itinerary model; every entry needs evidence: an existing file and a line in it.",
        "   - touch: what the change must edit. verify: what it may affect and must be checked (callers, consumers), "
        "not edited. frozen: everything the brief says must not change, plus anything you find that must stay as it "
        "is (public interfaces, schemas, migrations).",
        "   - untested: touch targets no existing test exercises; say in `notes` how you searched.",
        "   - plan: small steps in order, numbered 1, 2, 3 …: `{\"step\": 1, \"kind\": \"cover\"|\"tidy\"|\"change\", "
        "\"title\": \"…\", \"check\": {\"kind\": \"command\"|\"test\", \"value\": \"…\"}, \"targets\": [ids]}`. Cover "
        "first (characterisation tests that pin today's behaviour of untested targets and pass on the current code), "
        "then tidy (behaviour-preserving restructuring that makes the change easy), then change. When a target lacks "
        "tests, propose a cover step for it. Every check is a command or a test file that runs unattended and decides "
        "pass or fail; use the brief's checks, and propose them when the brief leaves that to you.",
        "   - estimate: changed lines (added + removed) and files for the whole plan; if it exceeds the budget, say "
        "in `notes` what you would cut.",
        f"3. Validate with `{cli} validate-scope {cid} {root_arg}` and fix every error until it prints `valid`; that "
        "also marks the change as proposed.",
        "4. Do not start the change: the person reviews the scope on the map, adjusts it and approves it.",
        *guard,
        "",
        "Report: the touch / verify / frozen counts with the main files, one line per plan step (kind · title · "
        "check), the estimate against the budget, the untested targets, and anything in the code that contradicts the "
        "brief.",
    ]
    if change.get("feedback"):
        lines += ["Feedback observation: " + change["feedback"]["observation"]]
        if change["feedback"].get("intermittent"):
            lines += ["Record repeated observations and uncertainty. Propose a retained check and human confirmation; "
                      "do not promise or fake an always-failing deterministic baseline."]
        else:
            lines += ["Plan the first cover step to CREATE a reproduction check and prove it FAILS on unchanged "
                      "starting code. The last step proves that SAME check passes, retained as a regression test."]
    return "\n".join(lines)


def _goal_checks(change: dict, plan: list[dict]) -> list[str]:
    out = []
    for item in change.get("done_when") or []:
        if item["kind"] in ("command", "test") and item["value"] not in out:
            out.append(item["value"])
    for s in plan:
        check = s.get("check") if isinstance(s.get("check"), dict) else {}
        if isinstance(check.get("value"), str) and check["value"] not in out:
            out.append(check["value"])
    return out


def loop_preamble(change: dict, project_root: Path, session_root: Path, state: dict | None = None,
                  known: dict | None = None) -> str:
    """The fixed, deterministic task for verb `loop`: the brief, the approved scope and review compiled into a
    goal-style completion condition, the step procedure, and the human gate at the end."""
    project_root = Path(project_root)
    cid = change["id"]
    known = known if known is not None else known_ids(state) if state is not None else _known_for(project_root, None)
    ready = loop_ready(project_root, change, known)
    scope, review = ready["scope"], ready["review"]
    eff = effective_scope(change, scope, review, project_root)
    plan = plan_steps(scope, review)
    budget = final_budget(change, review)
    checks = _goal_checks(change, plan)
    paths = guard_paths(project_root, dict(change, tests_read_only=False), scope, review, known)
    cli, root_arg = _cli(project_root, session_root)

    def ids(values, cap=12):
        values = list(values)
        shown = ", ".join(f"`{v}`" for v in values[:cap])
        return (shown + (f" (+{len(values) - cap} more)" if len(values) > cap else "")) or "none"
    check_list = "; ".join(f"`{c}`" for c in checks) or "the checks you add in the cover steps"
    frozen_rule = ids(paths["frozen"]) + ("; check files: " + ids(paths["checks"]) if paths["checks"] else "")
    if change.get("tests_read_only", True):
        frozen_rule += "; and every existing test file"
    goal = (f"All checks pass ({check_list}); no frozen path and no check file was modified ({frozen_rule}); stop "
            f"early after {budget['turns']} turns or as soon as the diff exceeds {budget['lines']} changed lines, "
            "whichever comes first, and say why.")
    steps = []
    for s in plan:
        check = s.get("check") or {}
        steps.append(f"   {s['step']}. {s['kind']} · {' '.join(str(s.get('title', '')).split())} · check "
                     f"`{check.get('value')}` · targets {ids(s.get('targets') or [], 6)}")
    cover = "" if review.get("cover") != "dropped" else " (the person dropped the cover steps)"
    lines = [
        f"**Run the approved change “{' '.join(change['title'].split())}” (`change:{cid}`) as a loop, then stop for "
        "the person's approval.**",
        "",
        *_brief_lines(dict(change, budget=budget)),
        "",
        "**Goal — keep working until this holds, then stop:**",
        "",
        "> " + goal,
        "",
        "If this Claude Code has `/goal`, you may set the goal above with it so the session keeps going until the "
        "condition holds; do not depend on it — the condition and the progress records are what count.",
        "",
        "Approved scope (scope.json with the person's review):",
        f"- Touch (you may edit): {ids(eff['touch'])}",
        f"- Verify (run and read, do not edit): {ids(eff['verify'])}",
        f"- Frozen (must not change): {ids(eff['frozen'])}",
        f"- Plan, in this order{cover}:",
        *steps,
        "",
        f"1. Start: `{cli} activate {cid} {root_arg}` — this switches the change guard on "
        "(`specs/changes/active.json`). Note the base: `git rev-parse HEAD` and `git status --short`.",
        f"2. Baseline: run every check once before editing and record it as step 0: `{cli} progress {cid} --step 0 "
        f"--turn 0 --check <name>=pass|fail|error … --diff-lines 0 --diff-files 0 --touched \"\" {root_arg}`.",
        "3. Work through the plan in order, one small step at a time. Edit only touch targets and the new files the "
        "plan names. Never edit frozen paths or check files, and never weaken, skip, delete or special-case a test to "
        "make it pass. If a step needs anything outside the scope, or a check itself looks wrong, stop and ask.",
        "4. After every step (and every retry) run all checks — that is one turn — measure the diff against the base "
        "(`git diff --numstat <base>` plus new untracked files: lines added + removed, and files) and record it: "
        f"`{cli} progress {cid} --step N --turn T --check <name>=pass|fail|error … --diff-lines L --diff-files F "
        f"--touched p1,p2 [--note \"…\"] {root_arg}`. Name each check by its command or test path as listed above. "
        "When it prints STOP (exit code 3: a budget is reached, or a frozen path or check file was touched), stop "
        "working.",
        f"5. End, when the goal holds or on STOP: `{cli} deactivate {cid} --reason \"…\" {root_arg}`.",
        "6. Fresh-context review: start a subagent without this conversation; give it only the brief (intent, done "
        "when, must not change) and the complete diff (`git diff <base>` plus new files), and ask for correctness "
        "bugs and unmet requirements only — not style. Report its findings.",
        "7. Stop for the person's approval. Never commit, push or merge, and do not start further work.",
        "",
        "Report: one line per step (kind · title · checks), the final checks, the diff against the budget, the turns "
        "used, any violation, and the reviewer's findings.",
    ]
    import loop_checks
    rec = loop_checks.recipe(project_root, required=False)
    if rec:
        # Replace the reporting instructions, preserving the brief/scope and existing end review.
        start = next(i for i, line in enumerate(lines) if line.startswith("2. Baseline:"))
        end = next(i for i, line in enumerate(lines) if line.startswith("5. End,"))
        resume = loop_checks.read_resume(project_root, cid)
        measured = [
            "2. Read resume.json first; retain its cumulative budget and failed approaches. Do not repeat completed steps. "
            "The page launcher runs approved setup/fixtures and start+readiness before handing you the task; "
            "an interactive chat must arrange those commands when needed. Classify environment trouble "
            "before editing logic. Recipe commands: " + ", ".join(rec["data"]["commands"]),
            f"Capture baseline with `{cli} check {cid} <name> --phase baseline {root_arg}`. "
            "The helper snapshots code, runs the command, and prints a receipt id; do not invent outcomes.",
            "3. Work through the approved plan in small steps. Run fast/relevant checks frequently and full checks "
            "at milestones and finally. Never weaken checks or modify frozen paths. New tests may be created during "
            "preparation; after their baseline measurement the recipe/evaluator files are frozen. A changed evaluator "
            "needs review and a new comparison, never mix old results. Repeated failure means reconsider the diagnosis.",
            f"4. Use `{cli} check {cid} <name> {root_arg}` then `{cli} progress {cid} --step N --turn T "
            f"--receipt r-N --diff-lines 0 --diff-files 0 --hypothesis \"…\" --next \"…\" {root_arg}`. "
            "Diff and outcome come from the runner; T is cumulative, starting after the last recorded turn. "
            "Stop on exit 3. Never reset the budget on resume.",
            f"Before finishing, run every acceptance/full check with `{cli} check {cid} <name> --phase final {root_arg}`. "
            "The final receipt must belong to the final code. Do not call an interrupted or unchecked task done.",
            "Resume packet: " + json.dumps(resume, ensure_ascii=False),
        ]
        if (change.get("feedback") or {}).get("intermittent"):
            measured.insert(1, "This observation is intermittent. Preserve repeated observations and uncertainty; "
                            "do not claim a deterministic reproduction. Retain a relevant check and request the "
                            "person's confirmation after testing; only the page can record that human confirmation.")
        elif change.get("feedback"):
            measured.insert(1, f"For this feedback task create the reproduction test before any fix. Name it with "
                            f"`{cli} reproduction {cid} <name> {root_arg}` and measure it using `check {cid} <name> "
                            "--phase baseline --expect fail`. This proves the starting failure; retain the same test "
                            "and measure --phase final after the fix. Intermittent observations remain uncertain.")
        lines[start:end] = measured
    return "\n".join(lines)


# ───────────────────────────── CLI ─────────────────────────────

def _default_root() -> Path:
    return Path(os.environ.get("CLAUDE_PROJECT_DIR") or os.getcwd())


def status_text(project_root: Path, change_id: str) -> str:
    project_root = Path(project_root)
    change = read_change(project_root, change_id)
    known = _known_for(project_root, None)
    active = read_active(project_root)
    rec = change_state(project_root, change, known, active.get("change") if active else None)
    p = rec["progress"]
    lines = [f"{change['id']} | {change['status']} | {change['title']}"]
    sc = rec["scope"]
    lines.append("scope: " + ("valid" if sc["valid"] else ("missing" if not sc["exists"] else
                                                        f"{sc.get('error_count', len(sc['errors']))} error(s)"))
                 + (f" | approved{' (current)' if rec['review_current'] else ' (scope changed since)'}"
                    if rec["review"] else ""))
    if p["last"]:
        last = p["last"]
        lines.append(f"progress: {p['count']} line(s) | last step {last['step']} turn {last['turn']} | "
                     f"{last['checks']['pass']} pass {last['checks']['fail']} fail {last['checks']['error']} error")
    else:
        lines.append("progress: none yet")
    if p["diff"]:
        lines.append(f"diff: {p['diff']['lines']} of {p['budget']['lines']} lines, {p['diff']['files']} file(s)")
    lines.append(f"turns: {p['turns']} of {p['budget']['turns']}")
    if p["violations"]:
        lines.append("violations: " + "; ".join(", ".join(v["paths"]) for v in p["violations"][:3]))
    if p["regressions"]:
        lines.append("regressed: " + ", ".join(p["regressions"][:5]))
    lines.append("guard: " + ("active" if rec["active"] else "off"))
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--root", default=None, help="project root (default: $CLAUDE_PROJECT_DIR or the working directory)")
    ap = argparse.ArgumentParser(description="Change-loop records (CHANGE-LOOP.md).")
    sub = ap.add_subparsers(dest="cmd", required=True)
    v = sub.add_parser("validate-scope", parents=[common], help="check scope.json; a valid scope marks the change proposed")
    v.add_argument("id")
    a = sub.add_parser("activate", parents=[common], help="switch the change guard on (specs/changes/active.json)")
    a.add_argument("id")
    d = sub.add_parser("deactivate", parents=[common], help="switch the change guard off")
    d.add_argument("id", nargs="?")
    d.add_argument("--reason", default=None)
    p = sub.add_parser("progress", parents=[common], help="append one progress line after a step")
    p.add_argument("id")
    p.add_argument("--step", type=int, required=True)
    p.add_argument("--turn", type=int, required=True)
    p.add_argument("--check", action="append", default=[], metavar="NAME=pass|fail|error")
    p.add_argument("--diff-lines", type=int, required=True)
    p.add_argument("--diff-files", type=int, required=True)
    p.add_argument("--touched", default="", help="comma-separated project paths changed so far")
    p.add_argument("--note", default=None)
    p.add_argument("--receipt", action="append", default=[], help="runner receipt id; results are resolved from receipts.jsonl")
    p.add_argument("--hypothesis", default=None)
    p.add_argument("--next", default=None)
    check = sub.add_parser("check", parents=[common], help="run an approved named recipe command and capture its result")
    check.add_argument("id")
    check.add_argument("name")
    check.add_argument("--phase", choices=("baseline", "step", "final"), default="step")
    check.add_argument("--expect", choices=("pass", "fail"), default=None)
    reproduction = sub.add_parser("reproduction", parents=[common], help="name the feedback task's reproduction check")
    reproduction.add_argument("id")
    reproduction.add_argument("name")
    cleanup = sub.add_parser("cleanup", parents=[common], help="remove only this task's private candidate refs")
    cleanup.add_argument("id")
    s = sub.add_parser("status", parents=[common], help="print a short summary")
    s.add_argument("id")
    args = ap.parse_args(argv)
    root = Path(args.root) if args.root else _default_root()
    try:
        if args.cmd in ("check", "reproduction", "cleanup"):
            import loop_checks
            if args.cmd == "check":
                r = loop_checks.run_check(root, args.id, args.name, args.phase, args.expect)
                print(f"{r['id']} · {r['check']} · measured {r['category']} · {r['duration_ms']} ms · {r['candidate']['commit'][:8]}")
                return 0 if r['valid'] and (r['exit'] == 0 if args.expect != 'fail' else r['category'] == 'logic' and r['exit'] not in (0, None)) else 1
            if args.cmd == "reproduction":
                loop_checks.set_reproduction(root, args.id, args.name)
                print("reproduction check recorded")
            else:
                print(f"removed {loop_checks.cleanup(root, args.id)} private candidate refs; checkout and index unchanged")
            return 0
        if args.cmd == "validate-scope":
            change = read_change(root, args.id)
            result = validate_scope(root, args.id, None, change)
            for w in result["warnings"]:
                print(f"warning: {w}")
            if not result["valid"]:
                for e in result["errors"]:
                    print(f"error: {e}")
                print(f"{result['file']}: {result.get('error_count', len(result['errors']))} error(s)")
                return 1
            if change["status"] in ("draft", "scouting"):
                set_status(root, args.id, "proposed", None, via="cli")
            print(f"{result['file']}: valid")
            return 0
        if args.cmd == "activate":
            active = activate(root, args.id)
            print(f"change {args.id} is running; the guard protects {len(active['frozen'])} frozen path(s) and "
                  f"{len(active['checks'])} check file(s)")
            return 0
        if args.cmd == "deactivate":
            change = deactivate(root, args.id, args.reason)
            print("guard off" + (f"; change {change['id']} is {change['status']}" if change else ""))
            return 0
        if args.cmd == "progress":
            checks = [parse_check(c) for c in args.check]
            touched = [t for t in (x.strip() for x in args.touched.split(",")) if t]
            entry, stops = record_progress(root, args.id, step=args.step, turn=args.turn, checks=checks,
                                           diff_lines=args.diff_lines, diff_files=args.diff_files,
                                           touched=touched, note=args.note, receipts=args.receipt,
                                           hypothesis=args.hypothesis, next_action=args.next)
            counts = {st: sum(1 for c in entry["checks"] if c["status"] == st) for st in CHECK_STATUSES}
            print(f"recorded step {entry['step']} turn {entry['turn']}: {counts['pass']} pass, {counts['fail']} fail, "
                  f"{counts['error']} error; diff {entry['diff']['lines']} lines in {entry['diff']['files']} file(s)")
            for reason in stops:
                print(f"STOP: {reason}")
            return EXIT_STOP if stops else 0
        if args.cmd == "status":
            print(status_text(root, args.id))
            return 0
    except ChangeError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2
    except (OSError, TimeoutError) as exc:
        print(f"error: {exc.__class__.__name__}: {exc}", file=sys.stderr)
        return 2
    return 2


if __name__ == "__main__":
    sys.exit(main())

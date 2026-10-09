"""Persistent, user-authored notes anchored to model element IDs.

Comments are annotations, not model elements, relations, or assessments. This module only
stores and returns them; sending one to Claude is a separate action handled by the caller.
"""
from __future__ import annotations

import hashlib
import json
import re
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterable

import actions

MAX_COMMENT_TEXT = 4000
MAX_ANCHORS = 40
MAX_ELEMENT_ID = 300
_NOTE_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$")


class CommentError(ValueError):
    """Invalid comment input or malformed comment store."""


class CommentConflict(CommentError):
    """The requested update was based on an old note revision."""


def comments_path(project_root: Path) -> Path:
    """Return the separate project-local annotation file."""
    return Path(project_root).resolve() / "specs" / "itinerary-comments.jsonl"


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _revision(text: str, elements: list[str], status: str, version: int | None = None) -> str:
    payload = {"text": text, "elements": elements, "status": status}
    if version is not None:
        payload["version"] = version
    content = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(content.encode("utf-8")).hexdigest()


def _validate_text(text: object) -> str:
    if not isinstance(text, str) or not text.strip() or len(text) > MAX_COMMENT_TEXT or "\x00" in text:
        raise CommentError(f"text must be non-empty and at most {MAX_COMMENT_TEXT} characters")
    return text


def _validate_elements(elements: object) -> list[str]:
    if (not isinstance(elements, list) or not 1 <= len(elements) <= MAX_ANCHORS
            or not all(isinstance(eid, str) and 0 < len(eid) <= MAX_ELEMENT_ID and "\x00" not in eid
                       for eid in elements)):
        raise CommentError(f"elements must contain 1 to {MAX_ANCHORS} valid element IDs")
    if len(set(elements)) != len(elements):
        raise CommentError("elements must not contain duplicate IDs")
    return list(elements)


def _validate_note_id(note_id: object) -> str:
    if not isinstance(note_id, str) or not _NOTE_ID.fullmatch(note_id):
        raise CommentError("invalid comment id")
    return note_id


def _read(path: Path) -> list[dict]:
    try:
        raw = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        return []
    except OSError as exc:
        raise OSError(f"could not read comments ({exc.__class__.__name__})") from exc
    rows = []
    for number, line in enumerate(raw.splitlines(), 1):
        if not line.strip():
            continue
        try:
            item = json.loads(line)
        except ValueError as exc:
            raise CommentError(f"comments file has invalid JSON on line {number}") from exc
        if not isinstance(item, dict) or not isinstance(item.get("id"), str):
            raise CommentError(f"comments file has an invalid record on line {number}")
        try:
            _validate_note_id(item["id"])
            anchors = _validate_elements(item.get("elements"))
            body = _validate_text(item.get("text"))
        except CommentError as exc:
            raise CommentError(f"comments file has an invalid record on line {number}: {exc}") from exc
        status = item.get("status")
        if not isinstance(status, str) or status not in {"open", "resolved"}:
            raise CommentError(f"comments file has an invalid record on line {number}")
        version = item.get("version")
        if version is not None and (not isinstance(version, int) or isinstance(version, bool) or version < 1):
            raise CommentError(f"comments file has an invalid record on line {number}")
        expected_revision = _revision(body, anchors, status, version)
        if (not isinstance(item.get("created"), str) or not isinstance(item.get("updated"), str)
                or item.get("revision") != expected_revision):
            raise CommentError(f"comments file has an invalid record on line {number}")
        rows.append(item)
    ids = [item["id"] for item in rows]
    if len(ids) != len(set(ids)):
        raise CommentError("comments file contains duplicate comment IDs")
    return rows


def _write(path: Path, items: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    lines = [json.dumps(item, ensure_ascii=False, separators=(",", ":")) for item in items]
    if not actions._atomic_rewrite(path, lines):
        raise OSError("could not save comments")


def list_comments(project_root: Path, elements: Iterable[str] | None = None) -> list[dict]:
    """Return saved notes, optionally those anchored to any requested element ID.

    Notes whose anchor is no longer in the model are preserved and returned; callers can
    label those anchors unresolved without losing the user's annotation.
    """
    path = comments_path(project_root)
    wanted = None
    if elements is not None:
        if isinstance(elements, (str, bytes)):
            raise CommentError("elements filter must be a collection of element IDs")
        try:
            requested = list(elements)
        except TypeError as exc:
            raise CommentError("elements filter must be a collection of element IDs") from exc
        if not requested:
            return []
        wanted = set(_validate_elements(requested))
    if not path.exists():
        return []
    with actions.InboxLock(path):
        rows = _read(path)
    if wanted is not None:
        rows = [row for row in rows if wanted.intersection(row.get("elements", []))]
    return rows


def create_comment(project_root: Path, elements: list[str], text: str) -> dict:
    """Persist a new note with immutable element anchors and a content revision."""
    anchors = _validate_elements(elements)
    body = _validate_text(text)
    path = comments_path(project_root)
    path.parent.mkdir(parents=True, exist_ok=True)
    with actions.InboxLock(path):
        rows = _read(path)
        created = _now_iso()
        item = {"id": "note-" + str(uuid.uuid4()), "elements": anchors, "text": body,
                "status": "open", "version": 1, "created": created, "updated": created}
        item["revision"] = _revision(body, anchors, item["status"], item["version"])
        rows.append(item)
        _write(path, rows)
    return item


def set_comment_status(project_root: Path, note_id: str, status: str, expected_revision: str) -> dict:
    """Resolve or reopen a note only when its current content revision matches the caller's view."""
    note_id = _validate_note_id(note_id)
    if not isinstance(status, str) or status not in {"open", "resolved"}:
        raise CommentError("status must be 'open' or 'resolved'")
    if (not isinstance(expected_revision, str) or len(expected_revision) != 64
            or any(char not in "0123456789abcdef" for char in expected_revision)):
        raise CommentError("expected revision must be a SHA-256 hash")
    path = comments_path(project_root)
    path.parent.mkdir(parents=True, exist_ok=True)
    with actions.InboxLock(path):
        rows = _read(path)
        item = next((row for row in rows if row["id"] == note_id), None)
        if item is None:
            raise CommentError("comment not found")
        if item.get("revision") != expected_revision:
            raise CommentConflict("comment changed since it was displayed; reload it before updating")
        if item.get("status") == status:
            return item
        item["status"] = status
        item["version"] = item.get("version", 0) + 1
        item["updated"] = _now_iso()
        item["revision"] = _revision(item["text"], item["elements"], status, item["version"])
        _write(path, rows)
    return item


def resolve_comment(project_root: Path, note_id: str, expected_revision: str) -> dict:
    return set_comment_status(project_root, note_id, "resolved", expected_revision)


def reopen_comment(project_root: Path, note_id: str, expected_revision: str) -> dict:
    return set_comment_status(project_root, note_id, "open", expected_revision)

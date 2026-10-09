#!/usr/bin/env python3
"""build-state.py — derive the itinerary's live state from what is REALLY in the project.

Reads (never writes) the target project: specs/**, tech-stack.md, specs/.pipeline-state/continue.md,
specs/.pipeline-state/events.jsonl (agent start/stop lines written by hooks/itinerary-events.sh), the
git markers, and one cheap `git log`. Writes ONE derived file: itinerary/state.json (git-ignored).

Ground truth is the filesystem, exactly like hooks/validate-state.py: a stage is "done" when its
artifacts exist (the rules live in itinerary/stages.json, which mirrors validate-state's ladder).
"Where we are" comes from, in order: a subagent that is running right now (events log) > the
orchestrator's resume note (continue.md, kept current at every transition) > the first stage whose
artifacts are missing. Parsing of decisions is best effort and forgiving: when unsure, the file is
linked instead of parsed.

Pure standard library. Never needs the network.

Usage:
  python itinerary/build-state.py                       # repo = parent of itinerary/, out = itinerary/state.json
  python itinerary/build-state.py --repo itinerary/demo --out itinerary/demo/state.json
  python itinerary/build-state.py --check               # drift check of stages.json vs the pipeline files
  add --quiet to print nothing (hook use).
"""
from __future__ import annotations

import argparse
import datetime as dt
import fnmatch
import json
import os
import posixpath
import re
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
CATALOGUE = HERE / "stages.json"
NON_FEATURE_DIRS = {"architecture", "research", "product-map", "drafts"}
STALE_RUN_HOURS = 12          # a start with no stop older than this is shown as "no finish recorded"
SUMMARY_CHARS = 600


# ───────────────────────────── small helpers ─────────────────────────────

def read(p: Path, limit: int = 600_000) -> str:
    try:
        with open(p, "r", encoding="utf-8", errors="replace") as f:
            return f.read(limit)
    except OSError:
        return ""


def iso(ts: float | None) -> str | None:
    if ts is None:
        return None
    return dt.datetime.fromtimestamp(ts, dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_ts(s) -> float | None:
    if not s or not isinstance(s, str):
        return None
    s = s.strip()
    try:
        if s.endswith("Z"):
            s = s[:-1] + "+00:00"
        d = dt.datetime.fromisoformat(s)
        if d.tzinfo is None:
            d = d.replace(tzinfo=dt.timezone.utc)
        return d.timestamp()
    except ValueError:
        return None


PLACEHOLDER = re.compile(r"^\s*(?:_+|-+|—|\[.*\]|_\[.*\]_?|n/?a\s*\[.*)\s*$")


def clean(v: str | None) -> str | None:
    """Strip markdown decoration; None for template placeholders / blanks."""
    if v is None:
        return None
    v = v.strip()
    # drop trailing italic notes like  _(yes ⇒ recreate …)_
    v = re.sub(r"\s*_\([^)]*\)_\s*$", "", v)
    v = v.strip()
    if v.startswith("_") and v.endswith("_") and len(v) > 1:
        v = v[1:-1].strip()
    # unwrap **x** / *x* only when the whole value is wrapped ("**Option 1**, because" stays intact)
    for w in ("**", "*"):
        if v.startswith(w) and v.endswith(w) and len(v) > 2 * len(w) and w not in v[len(w):-len(w)]:
            v = v[len(w):-len(w)].strip()
    if v.count("**") == 1:          # a dangling bold marker left by a split line
        v = v.replace("**", "").strip()
    if not v or PLACEHOLDER.match(v) or "_____" in v or v.startswith("[") or v.startswith("_["):
        return None
    return v


def bullet_fields(text: str) -> dict[str, str]:
    """'- **Key:** value' → {'key': 'value'} (first occurrence wins)."""
    out: dict[str, str] = {}
    for line in text.splitlines():
        m = re.match(r"^\s*[-*]\s+\*\*([^*]+?)\*\*\s*:?\s*(.*)$", line)
        if m:
            k = m.group(1).strip().rstrip(":").strip().lower()
            out.setdefault(k, m.group(2).strip())
    return out


def field(block: str, name: str) -> str | None:
    """Value of '- **<name>…:** value' inside a block (prefix match on the bold label)."""
    m = re.search(r"^\s*[-*]\s+\*\*" + re.escape(name) + r"[^*\n]*\*\*\s*:?\s*(.*)$", block, re.M | re.I)
    return clean(m.group(1)) if m else None


def first_heading(text: str) -> str | None:
    m = re.search(r"^#\s+(.+)$", text, re.M)
    return m.group(1).strip() if m else None


def slice_order_key(sid: str):
    m = re.match(r"S(\d+)([a-z]?)", sid)
    return (int(m.group(1)), m.group(2)) if m else (9999, sid)


# ───────────────────────────── project access ─────────────────────────────

class Project:
    def __init__(self, root: Path, use_git: bool = True, time_overrides: dict | None = None):
        self.root = root
        self.specs = root / "specs"
        self.state_dir = self.specs / ".pipeline-state"
        self.file_first: dict[str, float] = {}
        self.file_last: dict[str, float] = {}
        self.commits: list[dict] = []
        # pattern -> timestamp; used by the bundled demo, whose git history / mtimes belong to the pipeline repo
        self.overrides = [(k, parse_ts(v)) for k, v in (time_overrides or {}).items()
                          if not k.startswith("_") and parse_ts(v)]
        if use_git:
            self._git_index()

    def override(self, rel: str) -> float | None:
        for pat, ts in self.overrides:
            if fnmatch.fnmatch(rel, pat):
                return ts
        return None

    def mtime(self, p: Path) -> float | None:
        """Modification time (or the demo's recorded time)."""
        o = self.override(self.rel(p)) if self.overrides else None
        if o is not None:
            return o
        try:
            return p.stat().st_mtime
        except OSError:
            return None

    def rel(self, p: Path) -> str:
        try:
            return p.resolve().relative_to(self.root.resolve()).as_posix()
        except ValueError:
            return p.as_posix()

    def _git_index(self):
        """One cheap git call: recent commits touching this folder → per-file first/last commit time."""
        try:
            r = subprocess.run(
                ["git", "-C", str(self.root), "log", "-n", "400", "--relative", "--date=iso-strict",
                 "--format=%x1e%H%x1f%cI%x1f%s", "--name-only", "--", "."],
                capture_output=True, text=True, encoding="utf-8", errors="replace",
                timeout=4, stdin=subprocess.DEVNULL)
            if r.returncode != 0:
                return
        except (OSError, subprocess.SubprocessError):
            return
        for chunk in r.stdout.split("\x1e"):
            chunk = chunk.strip("\n")
            if not chunk:
                continue
            head, _, rest = chunk.partition("\n")
            parts = head.split("\x1f")
            if len(parts) < 3:
                continue
            ts = parse_ts(parts[1])
            files = [f.strip() for f in rest.splitlines() if f.strip()]
            self.commits.append({"sha": parts[0][:10], "time": ts, "subject": parts[2][:160], "files": files[:40]})
            if ts is None:
                continue
            for f in files:
                self.file_last.setdefault(f, ts)     # log is newest-first
                self.file_first[f] = ts

    def glob(self, pattern: str, feature: str | None, slice_id: str | None = None) -> list[Path]:
        if "{feature}" in pattern:
            if not feature:
                return []
            pattern = pattern.replace("{feature}", feature)
        if "{slice}" in pattern:
            if not slice_id:
                return []
            pattern = pattern.replace("{slice}", slice_id)
        try:
            return sorted(p for p in self.root.glob(pattern) if p.is_file())
        except (OSError, ValueError):
            return []

    def times(self, p: Path) -> tuple[float | None, float | None]:
        """(first, last) time for a file: git commit times when committed, else mtime."""
        r = self.rel(p)
        mt = self.mtime(p)
        if r in self.file_first:
            # committed: commit times survive a clone (mtimes do not)
            return self.file_first[r], self.file_last.get(r)
        return mt, mt

    def file_info(self, p: Path, label: str | None = None, group: str | None = None) -> dict:
        first, last = self.times(p)
        try:
            size = p.stat().st_size
        except OSError:
            size = None
        d = {"path": self.rel(p), "abs": str(p.resolve()), "time": iso(last), "size": size}
        if label:
            d["label"] = label
        if group:
            d["group"] = group          # the catalogue output this file belongs to
        if p.suffix.lower() == ".md":
            t = first_heading(read(p, 8000))
            if t:
                d["title"] = re.sub(r"[*_`]", "", t).strip()[:140]
        return d


# ───────────────────────────── parsers (forgiving) ─────────────────────────────

def parse_continue(text: str) -> dict:
    f = bullet_fields(text)
    keys = {
        "updated": "updated", "stage": "stage", "feature slug": "feature", "slice": "slice",
        "walking-skeleton window open": "skeleton_window", "loop state": "loop",
        "pending gate": "pending_gate", "unanswered question ids": "unanswered",
        "last committed artifact": "last_artifact", "next dispatch": "next",
        "needs on a new machine": "needs",
    }
    out = {}
    for k, name in keys.items():
        v = clean(f.get(k))
        if v:
            out[name] = v.strip("`")
    return out


def is_none(v: str | None) -> bool:
    return v is None or v.strip().lower().strip(".") in {"none", "no", "n/a", "-", "nothing"}


def parse_assumptions(text: str, path: str) -> tuple[list[dict], list[dict]]:
    items = []
    parts = re.split(r"^###\s+(A-\d+\w*)\b[^\n]*$", text, flags=re.M)
    for i in range(1, len(parts) - 1, 2):
        aid, block = parts[i], parts[i + 1]
        status = (field(block, "Status") or "unconfirmed").split()[0].strip("`*_").lower()
        impact_raw = field(block, "Impact") or ""
        impact = (re.match(r"\s*(high|med|medium|low)", impact_raw, re.I) or [None, None])[1]
        items.append({
            "kind": "assumption", "id": aid,
            "title": field(block, "Brief is silent on") or field(block, "Category") or aid,
            "options": [o for o in [("A", field(block, "Reading A")), ("B", field(block, "Reading B"))] if o[1]],
            "impact": impact.lower() if impact else None,
            "category": field(block, "Category"),
            "status": status,
            "answer": field(block, "Operator resolution"),
            "answered": status not in {"unconfirmed", ""},
            "file": path,
        })
    facts = []
    conv = bullet_fields(text)
    for k, label in [("converged", "Converged"), ("rounds completed", "Rounds of questions"),
                     ("high-impact assumptions", "High-impact assumptions")]:
        v = clean(conv.get(k))
        if v and "/" not in v[:12]:
            facts.append({"label": label, "value": v, "file": path})
    if items:
        open_high = [a["id"] for a in items if not a["answered"] and a["impact"] == "high"]
        facts.insert(0, {"label": "Assumptions answered",
                         "value": f"{sum(a['answered'] for a in items)} of {len(items)}"
                                  + (f" - {len(open_high)} important one(s) still open" if open_high else ""),
                         "file": path})
    return items, facts


def parse_drivers(text: str, path: str) -> tuple[list[dict], list[dict]]:
    decisions, facts = [], []
    for line in text.splitlines():
        if re.match(r"^\|\s*D-\d+\s*\|", line):
            cells = [c.strip() for c in line.strip().strip("|").split("|")]
            if len(cells) >= 3:
                val = clean(cells[2])
                if val:
                    facts.append({"label": f"{cells[0]} {re.sub(r'[*_]', '', cells[1])[:60]}",
                                  "value": val + (f"  ({clean(cells[4])})" if len(cells) > 4 and clean(cells[4]) else ""),
                                  "file": path})
    parts = re.split(r"^###\s+(Q-\d+)\s*[—–-]*\s*([^\n]*)$", text, flags=re.M)
    for i in range(1, len(parts) - 2, 3):
        qid, title, block = parts[i], parts[i + 1], parts[i + 2]
        opts = []
        for m in re.finditer(r"^\s*[-*]\s+\*\*([A-D])\s*(\(recommended\))?\s*[—–-]*\s*\*\*\s*(.*)$", block, re.M):
            o = clean(m.group(3))
            if o:
                opts.append([m.group(1) + (" (recommended)" if m.group(2) else ""), o])
        status = (field(block, "Status") or "unanswered").split()[0].lower()
        decisions.append({"kind": "question", "id": qid, "title": clean(re.sub(r"_\(.*?\)_", "", title)) or qid,
                          "context": field(block, "Context"), "options": opts, "status": status,
                          "answer": field(block, "Answer"),
                          "answered": status not in {"unanswered", ""}, "file": path})
    m = re.search(r"Gate A:\s*([^·_\n]+)", text)
    if m and "/" not in m.group(1):
        facts.insert(0, {"label": "Gate A", "value": m.group(1).strip(), "file": path})
    return decisions, facts


def parse_candidates(text: str, path: str) -> tuple[list[dict], list[dict]]:
    facts, decisions = [], []
    cands = []
    for m in re.finditer(r"^###\s+Candidate\s+([A-D])\s*:\s*(.+)$", text, re.M):
        name = m.group(2).strip()
        rec = "(recommended)" in name and "not recommended" not in name and " / " not in name
        name = re.sub(r"\s*[—–-]+\s*\(recommended\).*$|\s*[—–-]+\s*not recommended.*$", "", name).strip()
        if clean(name):
            cands.append(f"{m.group(1)}: {name}" + ("  (recommended)" if rec else ""))
    if cands:
        facts.append({"label": "Candidates compared", "value": " · ".join(cands), "file": path})
    m = re.search(r"^\*\*Recommended:\s*(.+?)\*\*(.*)$", text, re.M)
    if m and clean(m.group(1)):
        facts.append({"label": "Architect's recommendation", "value": (m.group(1) + m.group(2)).strip(" *")[:400], "file": path})
    rec_block = text.split("## Operator decision record", 1)
    if len(rec_block) == 2:
        blk = rec_block[1].split("\n## ", 1)[0]
        chosen = field(blk, "Chosen candidate")
        status = field(blk, "Status")
        decisions.append({
            "kind": "choice", "id": "Gate B", "title": "Which architecture to build on",
            "options": [[c.split(":")[0], c.split(":", 1)[1].strip()] for c in cands],
            "status": (status or ("answered" if chosen else "unanswered")).split()[0].lower() if (status or chosen) else "unanswered",
            "answer": chosen, "words": field(blk, "Operator's words"), "date": field(blk, "Date"),
            "sub": field(blk, "Sub-choice"), "answered": bool(chosen), "file": path})
    m = re.search(r"## Spike result.*?\*\*Verdict:\*\*\s*([^·\n]+)", text, re.S)
    if m and clean(m.group(1)) and "/" not in m.group(1):
        facts.append({"label": "Throwaway test result", "value": m.group(1).strip(), "file": path})
    for m in re.finditer(r"^###\s+(AM-\d+)\s*[—–-]*\s*(.+)$", text, re.M):
        if clean(m.group(2)):
            facts.append({"label": f"Amendment {m.group(1)}", "value": m.group(2).strip()[:200], "file": path})
    return decisions, facts


def parse_adr(text: str, path: str) -> dict:
    title = first_heading(text) or Path(path).stem
    m = re.search(r"Status:\s*([^·_\n]+)", text)
    st = m.group(1).strip() if m else None
    if st and "/" in st:
        st = None
    src = None
    m = re.search(r"Decision source:\s*([^_\n]+)", text)
    if m and "/" not in m.group(1):
        src = m.group(1).strip()
    m = re.search(r"^Chosen:\s*(.+)$", text, re.M)
    chosen = clean(m.group(1))[:300] if m and clean(m.group(1)) else None
    m = re.match(r"(ADR-\d+)", Path(path).stem, re.I)
    return {"kind": "adr", "id": m.group(1).upper() if m else Path(path).stem,
            "title": re.sub(r"^ADR-\d+:\s*", "", title), "status": (st or "recorded").lower(),
            "answer": chosen, "source": src, "answered": True, "file": path}


def parse_scope(text: str, path: str) -> list[dict]:
    facts = []
    for line in text.splitlines():
        m = re.match(r"^\|\s*\*\*([^*]+)\*\*[^|]*\|\s*([^|]+)\|", line)
        if m:
            depth = clean(m.group(2))
            if depth and "/" not in depth:
                facts.append({"label": f"Background: {m.group(1).strip()}", "value": depth, "file": path})
    return facts


def parse_phase_plan(text: str, path: str) -> list[dict]:
    facts = []
    f = bullet_fields(text.split("## Phases", 1)[0])
    v = clean(f.get("active phase id"))
    phases = {m.group(1): m.group(2).strip() for m in re.finditer(r"^###\s+(P\d+)\s*:\s*(.+)$", text, re.M)
              if clean(m.group(2))}
    if v:
        facts.append({"label": "Milestone chosen", "value": v + (f" - {phases[v]}" if v in phases else ""), "file": path})
    if phases:
        facts.append({"label": "Milestones", "value": " · ".join(f"{k}: {n}" for k, n in phases.items()), "file": path})
    return facts


def verdict_in(text: str, words: str) -> str | None:
    for line in text.splitlines():
        if "erdict" in line:
            m = re.search(r"\b(" + words + r")\b", line, re.I)
            if m and "/" not in line[m.start():m.end() + 3]:
                return m.group(1).lower()
    return None


def parse_constitution(text: str) -> dict:
    out = {}
    h = first_heading(text)
    if h:
        n = clean(re.sub(r"^Constitution\s*:\s*", "", h, flags=re.I))
        if n and n.lower() != "constitution":
            out["name"] = n
    m = re.search(r"Operator technical profile:\*\*\s*_?\[?\s*(non-technical|some-scripting|developer)\b(?!\s*/)", text, re.I)
    if m:
        out["operator_profile"] = m.group(1).lower()
    m = re.search(r"Active feature slug:\s*`?([a-z0-9][\w-]*)`?", text)
    if m:
        out["feature"] = m.group(1)
    return out


# ───────────────────────────── connections (the Document lens) ─────────────────────────────
# connections.json declares connection TYPES (Links, Traceability, …) with detection rules; this section turns
# them into a `references` index: per file, what it points at (file, type, via, line, snippet). Deterministic,
# regex only, no network, no LLM. Nothing here knows about Jacquard: every pipeline-specific word lives in the
# JSON (see README "connections.json").

CONNECTIONS = HERE / "connections.json"
LINE_STYLES = ("solid", "dotted", "dashed", "double")
COLOURS = ("ink", "accent", "warm", "muted", "green", "violet")
DETECT_KINDS = ("links", "ids", "urls", "manifest")
SNIPPET_CHARS = 160
MAX_REFS_PER_FILE = 600
_GLOB_RX: dict[str, re.Pattern] = {}


def glob_rx(pattern: str) -> re.Pattern:
    """A path glob as a regex over posix relative paths: ** = any depth (also none), * and ? stay in one segment."""
    rx = _GLOB_RX.get(pattern)
    if rx is None:
        out, i = "", 0
        while i < len(pattern):
            c = pattern[i]
            if pattern.startswith("**/", i):
                out += "(?:.*/)?"; i += 3; continue
            if pattern.startswith("**", i):
                out += ".*"; i += 2; continue
            out += "[^/]*" if c == "*" else "[^/]" if c == "?" else re.escape(c)
            i += 1
        rx = _GLOB_RX[pattern] = re.compile(out + r"\Z")
    return rx


def expand_braces(pattern: str) -> list[str]:
    """`src/**/*.{py,ts}` -> [`src/**/*.py`, `src/**/*.ts`] (nested braces fine; no escapes)."""
    m = re.search(r"\{([^{}]*)\}", pattern)
    if not m:
        return [pattern]
    out: list[str] = []
    for alt in m.group(1).split(","):
        out += expand_braces(pattern[:m.start()] + alt + pattern[m.end():])
    return out


def glob_any(rel: str, patterns) -> bool:
    return any(glob_rx(q).match(rel) for p in patterns or [] for q in expand_braces(p))


def root_glob(root: Path, pattern: str):
    """Files under `root` matching a glob (with {a,b} alternatives), deduplicated."""
    seen = set()
    for q in expand_braces(pattern):
        try:
            for h in root.glob(q):
                if h not in seen and h.is_file():
                    seen.add(h)
                    yield h
        except (OSError, ValueError):
            continue


def load_connections(path: Path | None = None) -> dict | None:
    p = path or CONNECTIONS
    if not p.is_file():
        return None
    return json.loads(read(p))


def validate_connections(cfg) -> list[str]:
    """Shape errors in connections.json (empty list = well-formed)."""
    errs = []
    if not isinstance(cfg, dict):
        return ["connections.json: top level must be an object"]
    scan = cfg.get("scan", {})
    if not isinstance(scan, dict) or not isinstance(scan.get("include", []), list):
        errs.append("connections.json: scan.include must be a list of globs")
    langs = cfg.get("languages", {})
    if not isinstance(langs, dict) or not all(isinstance(k, str) and isinstance(v, str) for k, v in langs.items()):
        errs.append("connections.json: `languages` must map file extensions to language names")
    types = cfg.get("types")
    if not isinstance(types, list) or not types:
        return errs + ["connections.json: `types` must be a non-empty list"]
    # names an ids rule's `like` may use: a type id (all its ids rules) or an ids rule's name
    like_ok = set()
    for t in types:
        if isinstance(t, dict):
            for r in t.get("detect") or []:
                if isinstance(r, dict) and r.get("kind") == "ids" and not r.get("like"):
                    like_ok.add(t.get("id"))
                    if r.get("name"):
                        like_ok.add(r["name"])
    seen = set()
    for t in types:
        tid = t.get("id") if isinstance(t, dict) else None
        if not isinstance(tid, str) or not re.fullmatch(r"[a-z][a-z0-9_-]*", tid):
            errs.append(f"connections.json: type id {tid!r} must be a lower-case slug")
            if not isinstance(t, dict):
                continue
            tid = str(tid)
        if tid in seen:
            errs.append(f"connections.json: duplicate type id {tid!r}")
        seen.add(tid)
        if not isinstance(t.get("label"), str) or not t["label"].strip():
            errs.append(f"type {tid}: needs a label")
        st = t.get("style") or {}
        if st.get("line") not in LINE_STYLES:
            errs.append(f"type {tid}: style.line must be one of {', '.join(LINE_STYLES)}")
        if st.get("colour") not in COLOURS:
            errs.append(f"type {tid}: style.colour must be one of {', '.join(COLOURS)}")
        for key in ("referenced_in", "not_referenced_in"):
            if key in t and not isinstance(t[key], list):
                errs.append(f"type {tid}: {key} must be a list of globs")
        det = t.get("detect")
        if not isinstance(det, list) or not det:
            errs.append(f"type {tid}: `detect` must be a non-empty list"); continue
        for i, r in enumerate(det):
            where = f"type {tid} detect[{i}]"
            if not isinstance(r, dict) or r.get("kind") not in DETECT_KINDS:
                errs.append(f"{where}: kind must be one of {', '.join(DETECT_KINDS)}"); continue
            for key in ("pattern", "exclude_pattern", "line"):
                if key in r:
                    try:
                        re.compile(r[key])
                    except (re.error, TypeError) as e:
                        errs.append(f"{where}: {key} does not compile ({e})")
            if r["kind"] == "ids":
                like = r.get("like")
                if like is not None:
                    if not isinstance(like, list) or not like or not all(isinstance(x, str) for x in like):
                        errs.append(f"{where}: `like` must be a non-empty list of type ids or ids-rule names")
                    else:
                        for x in like:
                            if x not in like_ok:
                                errs.append(f"{where}: `like` names {x!r}, which is no type with ids rules and no ids rule's name")
                if not like and not isinstance(r.get("pattern"), str):
                    errs.append(f"{where}: an `ids` rule needs a `pattern` (or `like`)")
                if "as" in r and not isinstance(r["as"], str):
                    errs.append(f"{where}: `as` must be a template string such as \"E-\\1.\\2\"")
                dfs = r.get("defined_in")
                if not like and (not isinstance(dfs, list) or not dfs):
                    errs.append(f"{where}: an `ids` rule needs `defined_in` (glob + anchor)")
                for d in dfs or []:
                    if not isinstance(d, dict) or not isinstance(d.get("glob"), str):
                        errs.append(f"{where}: defined_in entries need a `glob`"); continue
                    for key in ("anchor", "note"):
                        if key in d and d[key] != "filename":
                            try:
                                re.compile(d[key], re.M)
                            except (re.error, TypeError) as e:
                                errs.append(f"{where}: defined_in {key} {d[key]!r} does not compile ({e})")
            if r["kind"] == "manifest":
                if not isinstance(r.get("line"), str):
                    errs.append(f"{where}: a `manifest` rule needs a `line` regex (group 1 or (?P<path>…) = the path)")
                if "module" in r and not isinstance(r["module"], dict):
                    errs.append(f"{where}: `module` must be an object (sep, suffixes)")
                if "missing" in r and not isinstance(r["missing"], bool):
                    errs.append(f"{where}: `missing` must be true or false")
            for key in ("referenced_in", "not_referenced_in", "extensions", "roots", "skip_hosts"):
                if key in r and not isinstance(r[key], list):
                    errs.append(f"{where}: {key} must be a list")
    return errs


def snippet_of(line: str, pos: int = 0) -> str:
    s = re.sub(r"\s+", " ", line.strip())
    if len(s) <= SNIPPET_CHARS:
        return s
    lead = len(line) - len(line.lstrip())
    p = max(0, min(len(s), pos - lead))
    a = max(0, min(p - 60, len(s) - (SNIPPET_CHARS - 2)))
    cut = s[a:a + SNIPPET_CHARS - 2]
    return ("…" if a else "") + cut + ("…" if a + len(cut) < len(s) else "")


def file_title(p: Path, text: str) -> str | None:
    if p.suffix.lower() == ".md":
        t = first_heading(text)
        return re.sub(r"[*_`]", "", t).strip()[:140] if t else None
    if p.suffix.lower() == ".json":
        try:
            j = json.loads(text)
            if isinstance(j, dict) and isinstance(j.get("title"), str):
                return j["title"][:140]
        except ValueError:
            return None
    return None


class RefIndex:
    """Builds the references index for one project from connections.json."""

    def __init__(self, project: Project, cfg: dict):
        self.p = project
        self.root = project.root.resolve()
        self.cfg = cfg
        self.warnings: list[str] = []
        self.texts: dict[str, list[str]] = {}
        self.meta: dict[str, dict] = {}
        self.langs = {k.lower().lstrip("."): v for k, v in (cfg.get("languages") or {}).items()}
        self._defs: dict[str, dict] = {}

    def rel_ok(self, rel: str) -> bool:
        return bool(rel) and not any(part.startswith(".") or part == ".." for part in rel.split("/"))

    def scan_set(self) -> list[str]:
        scan = self.cfg.get("scan") or {}
        inc = scan.get("include") or ["**/*.md"]
        exc = scan.get("exclude") or []
        cap = int(scan.get("max_files") or 1500)
        out: set[str] = set()
        for g in inc:
            for h in root_glob(self.root, g):
                rel = h.relative_to(self.root).as_posix()
                if self.rel_ok(rel) and not glob_any(rel, exc):
                    out.add(rel)
        files = sorted(out)
        if len(files) > cap:
            self.warnings.append(f"connections: {len(files)} files match scan.include, only the first {cap} are read")
            files = files[:cap]
        return files

    def lines(self, rel: str) -> list[str]:
        if rel not in self.texts:
            limit = int((self.cfg.get("scan") or {}).get("max_bytes") or 300_000)
            self.texts[rel] = read(self.root / rel, limit).splitlines()
        return self.texts[rel]

    def info(self, rel: str) -> dict:
        m = self.meta.get(rel)
        if m is None:
            p = self.root / rel
            m = {"title": file_title(p, "\n".join(self.lines(rel)[:200])) if p.is_file() else None,
                 "abs": str(p), "exists": p.is_file()}
            lang = self.langs.get(p.suffix.lower().lstrip("."))
            if lang:
                m["lang"] = lang          # a code file: the lens shows a code glyph and this tag
            self.meta[rel] = m
        return m

    # ---- ids: where each ID is defined ----
    def definitions(self, rule: dict) -> dict[str, list[dict]]:
        # `like` rules reuse another rule's definitions (same pattern + defined_in): read them once
        key = json.dumps([rule.get("_def_pattern", rule["pattern"]), rule.get("defined_in")], sort_keys=True)
        if key not in self._defs:
            self._defs[key] = self._definitions(rule)
        return self._defs[key]

    def _definitions(self, rule: dict) -> dict[str, list[dict]]:
        pat = re.compile(rule.get("_def_pattern", rule["pattern"]))
        defs: dict[str, list[dict]] = {}
        for d in rule.get("defined_in") or []:
            hits = sorted(root_glob(self.root, d["glob"]))
            note_rx = re.compile(d["note"]) if d.get("note") else None
            for h in hits:
                rel = h.relative_to(self.root).as_posix()
                if not self.rel_ok(rel):
                    continue
                lines = self.lines(rel)
                if d.get("anchor", "filename") == "filename":
                    m = pat.search(h.name)
                    if not m:
                        continue
                    note = None
                    if note_rx:
                        for ln in lines[:60]:
                            n = note_rx.search(ln)
                            if n:
                                note = (n.group(1) if n.groups() else n.group(0)).strip()
                                break
                    defs.setdefault(m.group(0), []).append({"file": rel, "line": 1, "note": note})
                    continue
                anchor = re.compile(d["anchor"])
                found = []
                for i, ln in enumerate(lines):
                    m = anchor.search(ln)
                    if m:
                        found.append((i, m.group(1) if m.groups() else m.group(0)))
                for k, (i, did) in enumerate(found):
                    note = None
                    if note_rx:
                        end = found[k + 1][0] if k + 1 < len(found) else min(len(lines), i + 40)
                        for ln in lines[i:end]:
                            n = note_rx.search(ln)
                            if n:
                                note = (n.group(1) if n.groups() else n.group(0)).strip()
                                break
                    defs.setdefault(did, []).append({"file": rel, "line": i + 1, "note": note})
        for v in defs.values():
            for x in v:
                if x["note"]:
                    x["note"] = re.sub(r"[*_`]", "", x["note"]).strip()[:140] or None
        return defs

    @staticmethod
    def closest(defs: list[dict], rel: str) -> dict:
        """Several files define the ID (e.g. one assumptions.md per feature): the one nearest the citing file."""
        if len(defs) == 1:
            return defs[0]
        mine = rel.split("/")[:-1]

        def common(d):
            n = 0
            for a, b in zip(mine, d["file"].split("/")[:-1]):
                if a != b:
                    break
                n += 1
            return n
        return max(defs, key=common)

    # ---- links: resolve a written path to an existing project file ----
    def resolve(self, src: str, target: str, suffix_ok: bool, known: dict[str, list[str]]) -> str | None:
        t = target.strip().strip("<>").split("#", 1)[0].split("?", 1)[0]
        t = re.sub(r"%20", " ", t).strip()
        if not t or re.match(r"^[a-z][a-z0-9+.-]*:", t, re.I) or t.startswith("//"):
            return None
        cands = []
        base = (self.root / src).parent
        if t.startswith("/"):
            cands.append(self.root / t.lstrip("/"))
        else:
            cands += [base / t, self.root / t]
        for c in cands:
            try:
                r = c.resolve()
                rel = r.relative_to(self.root).as_posix()
            except (OSError, ValueError):
                continue
            if r.is_file() and self.rel_ok(rel):
                return rel
        if suffix_ok and not t.startswith(("/", "../", "./")):
            hits = known.get(t.split("/")[-1], [])
            hits = [h for h in hits if h == t or h.endswith("/" + t)]
            if len(hits) == 1:
                return hits[0]
        return None

    # ---- manifest: a path (or a module name) written on a line of a listing / an import ----
    def resolve_listed(self, src: str, raw: str, rule: dict) -> str | None:
        t = raw.strip().strip("<>\"'`[]")
        if not t or re.match(r"^[a-z][a-z0-9+.-]*:", t, re.I) or t.startswith("/") or "\\" in t:
            return None
        here = posixpath.dirname(src)
        roots = [r.strip("/") for r in (rule.get("roots") or [""])]
        mod = rule.get("module") if isinstance(rule.get("module"), dict) else None
        stems: list[str] = []
        if mod and mod.get("sep") and not t.startswith(("./", "../")):
            sep = mod["sep"]
            body = t.lstrip(sep)
            lead = len(t) - len(body)
            body = body.replace(sep, "/")
            if lead:                     # a relative module (Python: "." = this package, ".." = its parent)
                up = here
                for _ in range(lead - 1):
                    up = posixpath.dirname(up)
                stems.append(posixpath.join(up, body) if body else up)
            else:
                stems += [posixpath.join(r, body) if r else body for r in roots]
        elif t.startswith(("./", "../")):
            stems.append(posixpath.join(here, t))
        else:
            stems += [posixpath.join(r, t) if r else t for r in roots]
        sufs = (mod.get("suffixes") if mod else None) or [""]
        first = None
        for st in stems:
            for suf in sufs:
                c = posixpath.normpath(st + suf)
                if c.startswith("../") or c in (".", "..") or not self.rel_ok(c):
                    continue
                if (self.root / c).is_file():
                    return c
                first = first or c
        # listed but not in this checkout (another branch, deleted since, a typo): kept when the rule says so
        return first if rule.get("missing") and not mod else None

    def build(self) -> dict:
        types = [t for t in self.cfg.get("types", []) if isinstance(t, dict) and t.get("enabled", True) is not False]
        # every ids rule that defines its own IDs, for the `like` rules that reuse them
        own_ids = [(t["id"], r) for t in types for r in t.get("detect") or []
                   if isinstance(r, dict) and r.get("kind") == "ids" and not r.get("like")]

        def effective(t: dict, r: dict) -> list[dict]:
            """A rule as it runs: type-level scopes folded in; an ids rule with `like` becomes one rule per source."""
            base = dict(r)
            if "referenced_in" not in base and t.get("referenced_in"):
                base["referenced_in"] = t["referenced_in"]
            base["not_referenced_in"] = list(t.get("not_referenced_in") or []) + list(r.get("not_referenced_in") or [])
            if base.get("kind") != "ids" or not base.get("like"):
                return [base]
            out = []
            for nm in base["like"]:
                for tid, src_rule in own_ids:
                    if tid == nm or src_rule.get("name") == nm:
                        e = {"pattern": src_rule["pattern"], "defined_in": src_rule.get("defined_in"),
                             "name": src_rule.get("name") or nm}
                        e.update({k: v for k, v in base.items() if k != "like"})
                        e["_def_pattern"] = src_rule["pattern"]
                        e["_borrowed"] = True
                        if not any(x.get("name") == e["name"] and x.get("pattern") == e["pattern"] for x in out):
                            out.append(e)
            return out
        files = self.scan_set()
        # every project file a written path could name (for suffix resolution: "landscape/x.md" from anywhere)
        known: dict[str, list[str]] = {}
        for rel in files:
            known.setdefault(rel.split("/")[-1], []).append(rel)
        refs: dict[str, list[dict]] = {}
        ids_out: dict[str, list[dict]] = {}
        compiled = []
        for t in types:
            for r in [e for r0 in t.get("detect") or [] for e in effective(t, r0)]:
                kind = r.get("kind")
                item = {"type": t["id"], "rule": r, "kind": kind, "scope": r.get("referenced_in"),
                        "skip": r.get("not_referenced_in"), "name": r.get("name") or t["label"]}
                if kind == "ids":
                    item["rx"] = re.compile(r"(?<![\w-])(?:" + r["pattern"] + r")(?![\w])")
                    item["defs"] = self.definitions(r)
                    if not r.get("_borrowed"):
                        for did, dl in item["defs"].items():
                            for d in dl:
                                ids_out.setdefault(did, []).append(dict(d, kind=item["name"], type=t["id"]))
                elif kind == "manifest":
                    item["line_rx"] = re.compile(r["line"])
                elif kind == "links":
                    ext = "|".join(re.escape(e.lstrip(".")) for e in (r.get("extensions") or ["md", "json", "txt", "yaml", "yml"]))
                    item["md_rx"] = re.compile(r"\[([^\]\n]*)\]\(\s*<?([^)\s>]+)>?(?:\s+\"[^\"]*\")?\s*\)") if r.get("markdown", True) else None
                    item["md_ext"] = {e.lower().lstrip(".") for e in r["extensions"]} if r.get("extensions") else None
                    item["path_rx"] = re.compile(r"(?<![\w/.:@-])((?:\.{1,2}/)*[\w][\w.\-]*(?:/[\w.\-]+)*\.(?:" + ext + r"))(?![\w/-])") if r.get("paths", True) else None
                elif kind == "urls":
                    item["url_rx"] = re.compile(r"https?://[^\s)<>\]\"'`|]+")
                    item["md_url_rx"] = re.compile(r"\[([^\]\n]+)\]\(\s*<?(https?://[^)\s>]+)>?")
                    item["skip_hosts"] = {h.lower() for h in r.get("skip_hosts") or []}
                if r.get("exclude_pattern"):
                    item["skip_rx"] = re.compile(r["exclude_pattern"])
                compiled.append(item)
        total = 0
        for src in files:
            lines = self.lines(src)
            out: list[dict] = []
            seen = set()

            def add(entry, key):
                if key in seen or len(out) >= MAX_REFS_PER_FILE:
                    return
                seen.add(key)
                out.append(entry)
            for it in compiled:
                if it["scope"] and not glob_any(src, it["scope"]):
                    continue
                if it["skip"] and glob_any(src, it["skip"]):
                    continue
                for i, ln in enumerate(lines):
                    if len(out) >= MAX_REFS_PER_FILE:
                        break
                    if it.get("skip_rx") and it["skip_rx"].search(ln):
                        continue
                    if it["kind"] == "ids":
                        for m in it["rx"].finditer(ln):
                            # `as`: what was written maps onto an ID (test_e02_1_... -> E-02.1)
                            did = m.expand(it["rule"]["as"]) if it["rule"].get("as") else m.group(0)
                            dl = it["defs"].get(did)
                            if not dl:
                                continue
                            d = self.closest(dl, src)
                            if d["file"] == src:
                                continue                # a file citing its own ID is no connection
                            if (d["file"], it["type"], i) in seen:
                                continue                # this line already names that file by path (same type)
                            add({"to_file": d["file"], "type": it["type"], "via": did, "kind": it["name"],
                                 "line": i + 1, "snippet": snippet_of(ln, m.start())},
                                (d["file"], it["type"], did, i))
                    elif it["kind"] == "manifest":
                        for m in it["line_rx"].finditer(ln):
                            gd = m.groupdict()
                            raw = gd.get("path") if gd.get("path") else next((g for g in m.groups() if g), None)
                            to = self.resolve_listed(src, raw, it["rule"]) if raw else None
                            if to and to != src:
                                add({"to_file": to, "type": it["type"], "via": raw.strip()[:60], "kind": it["name"],
                                     "line": i + 1, "snippet": snippet_of(ln, m.start())}, (to, it["type"], i))
                    elif it["kind"] == "links":
                        spans = []
                        if it["md_rx"]:
                            for m in it["md_rx"].finditer(ln):
                                spans.append(m.span())
                                to = self.resolve(src, m.group(2), it["rule"].get("resolve_suffix", True), known)
                                if to and it["md_ext"] and posixpath.splitext(to)[1].lower().lstrip(".") not in it["md_ext"]:
                                    to = None           # a rule with `extensions` keeps to them for markdown links too
                                if to and to != src:
                                    via = (m.group(1).strip() or m.group(2))[:60]
                                    add({"to_file": to, "type": it["type"], "via": via, "kind": it["name"],
                                         "line": i + 1, "snippet": snippet_of(ln, m.start())}, (to, it["type"], i))
                        if it["path_rx"]:
                            for m in it["path_rx"].finditer(ln):
                                if any(a <= m.start() < b for a, b in spans):
                                    continue
                                to = self.resolve(src, m.group(1), it["rule"].get("resolve_suffix", True), known)
                                if to and to != src:
                                    add({"to_file": to, "type": it["type"], "via": m.group(1)[:60], "kind": it["name"],
                                         "line": i + 1, "snippet": snippet_of(ln, m.start())}, (to, it["type"], i))
                    elif it["kind"] == "urls":
                        texts = {u.rstrip(".,;:!?*_"): re.sub(r"[*_`]", "", tx).strip() for tx, u in it["md_url_rx"].findall(ln)}
                        for m in it["url_rx"].finditer(ln):
                            url = m.group(0).rstrip(".,;:!?*_")
                            host = re.sub(r"^https?://(www\.)?", "", url).split("/")[0]
                            if host.split(":")[0].lower() in it["skip_hosts"]:
                                continue
                            e = {"to_url": url, "type": it["type"], "via": host, "kind": it["name"],
                                 "line": i + 1, "snippet": snippet_of(ln, m.start())}
                            tx = texts.get(url)
                            if tx and tx != url:
                                e["text"] = tx[:90]     # the markdown link text: the page's title in the lens
                            add(e, (url, it["type"], i))
            if out:
                refs[src] = out
                total += len(out)
        files_meta = {}
        for src, lst in refs.items():
            files_meta[src] = self.info(src)
            for r in lst:
                if r.get("to_file"):
                    files_meta.setdefault(r["to_file"], self.info(r["to_file"]))
        for rel in files:            # files with no connection at all can still be centred
            files_meta.setdefault(rel, self.info(rel))
        return {
            "references": refs,
            "connections": {
                "types": [{"id": t["id"], "label": t["label"], "description": t.get("description", ""),
                           "style": t.get("style", {}), "default_on": t.get("default_on", True) is not False,
                           "kinds": sorted({r.get("name") or t["label"] for r in t.get("detect", []) if isinstance(r, dict)})}
                          for t in types],
                "files": files_meta,
                "ids": ids_out,
                # (no timing in here: state.json must not change while the project does not — the page compares it)
                "stats": {"files_scanned": len(files), "references": total},
                "warnings": self.warnings,
            },
        }


def build_connections(project: Project, cfg_path: Path | None = None) -> dict:
    """The references index for state.json (empty when there is no connections.json; never raises)."""
    empty = {"references": {}, "connections": None}
    try:
        cfg = load_connections(cfg_path)
    except ValueError as e:
        return dict(empty, connections={"types": [], "files": {}, "ids": {}, "warnings": [f"connections.json unreadable: {e}"]})
    if cfg is None:
        return empty
    errs = validate_connections(cfg)
    if errs:
        return dict(empty, connections={"types": [], "files": {}, "ids": {}, "warnings": errs[:10]})
    try:
        return RefIndex(project, cfg).build()
    except Exception as e:      # an extractor bug must never stop the page from updating
        return dict(empty, connections={"types": [], "files": {}, "ids": {}, "warnings": [f"references failed: {type(e).__name__}: {e}"]})


# ───────────────────────────── the build ─────────────────────────────

class Builder:
    def __init__(self, repo: Path, out: Path, catalogue: dict, now: float | None = None,
                 time_overrides: dict | None = None, connections: Path | None = None):
        self.conn_path = connections
        self.frozen = now is not None
        self.now = now or time.time()
        self.p = Project(repo, use_git=time_overrides is None, time_overrides=time_overrides)
        self.out = out
        self.cat = catalogue
        self.stages = catalogue["stages"]
        self.by_id = {s["id"]: s for s in self.stages}
        self.order = [s["id"] for s in self.stages]
        self.warnings: list[str] = []

    # ---- feature / slices ----
    def features(self) -> list[str]:
        if not self.p.specs.is_dir():
            return []
        out = []
        for d in sorted(self.p.specs.iterdir()):
            if d.is_dir() and not d.name.startswith(".") and d.name not in NON_FEATURE_DIRS:
                if any((d / f).exists() for f in ("schema.md", "assumptions.md", "design.md", "slice-plan.md")):
                    out.append(d.name)
        return out

    def pick_feature(self, feats, resume, const) -> str | None:
        for cand in (resume.get("feature"), const.get("feature")):
            if cand:
                cand = cand.strip("`[] ")
                if cand in feats or (self.p.specs / cand).is_dir():
                    return cand
        if not feats:
            return None
        return max(feats, key=lambda f: max((p.stat().st_mtime for p in (self.p.specs / f).rglob("*") if p.is_file()),
                                            default=0))

    def slices(self, feature) -> list[dict]:
        if not feature:
            return []
        fdir = self.p.specs / feature
        plan = read(fdir / "slice-plan.md")
        found, outcome = {}, {}
        parts = re.split(r"^###\s+(S\d+[a-z]?)\s*:\s*(.*)$", plan, flags=re.M)
        for i in range(1, len(parts) - 2, 3):
            found.setdefault(parts[i], clean(parts[i + 1]) or "")
            o = field(parts[i + 2], "User-visible outcome")
            if o:
                outcome.setdefault(parts[i], o)
        sdir = fdir / "slices"
        if sdir.is_dir():
            for d in sdir.iterdir():
                if d.is_dir() and re.fullmatch(r"S\d+[a-z]?", d.name):
                    found.setdefault(d.name, "")
        out = []
        for sid in sorted(found, key=slice_order_key):
            steps = {}
            for st in self.stages:
                if st.get("per_slice") and "all" in st.get("slice_done", {}):
                    steps[st["id"]] = all(self.p.glob(g, feature, sid) for g in st["slice_done"]["all"])
            rv = read(fdir / "slices" / sid / "review.md")
            verdicts = {m.group(1): m.group(2).strip()[:60]
                        for m in re.finditer(r"^##\s*(Code-Reviewer|Security-Reviewer)\s*:\s*(.+)$", rv, re.M)}
            out.append({"id": sid, "title": found[sid], "outcome": outcome.get(sid), "done": steps.get("handoff", False),
                        "steps": steps, "verdicts": verdicts})
        return out

    # ---- events → runs ----
    def runs(self) -> list[dict]:
        path = self.p.state_dir / "events.jsonl"
        runs: dict[str, dict] = {}
        open_by_type: dict[str, list[str]] = {}
        n = 0
        for line in read(path, 20_000_000).splitlines():
            line = line.strip()
            if not line:
                continue
            try:
                e = json.loads(line)
            except ValueError:
                continue
            if not isinstance(e, dict):
                continue
            n += 1
            ev = str(e.get("event") or e.get("hook_event_name") or "").lower()
            kind = "start" if "start" in ev else "stop" if "stop" in ev else None
            if not kind:
                continue
            atype = str(e.get("agent_type") or "unknown")
            aid = str(e.get("agent_id") or "")
            ts = parse_ts(e.get("ts"))
            if kind == "start":
                key = aid or f"{atype}#{n}"
                runs[key] = {"key": key, "agent": atype, "start": ts, "end": None,
                             "slice": clean(str(e.get("active_slice") or "")) or None,
                             "marker": clean(str(e.get("stage_marker") or "")) or None,
                             "summary": None}
                open_by_type.setdefault(atype, []).append(key)
            else:
                key = aid if aid in runs else None
                if key is None:
                    q = [k for k in open_by_type.get(atype, []) if runs[k]["end"] is None]
                    key = q[0] if q else None
                if key is None:          # stop without a start (log began mid-run): keep it anyway
                    key = aid or f"{atype}#{n}"
                    runs[key] = {"key": key, "agent": atype, "start": None, "end": None,
                                 "slice": clean(str(e.get("active_slice") or "")) or None,
                                 "marker": None, "summary": None}
                r = runs[key]
                r["end"] = ts or self.now
                s = e.get("summary") or e.get("last_assistant_message")
                if s:
                    r["summary"] = str(s)[:SUMMARY_CHARS]
        self.events_count = n
        return list(runs.values())

    # ---- main ----
    def build(self) -> dict:
        p = self.p
        resume = parse_continue(read(p.state_dir / "continue.md"))
        const = parse_constitution(read(p.specs / "constitution.md"))
        feats = self.features()
        feature = self.pick_feature(feats, resume, const)
        slices = self.slices(feature)

        # 1. artifact evidence per stage
        ev: dict[str, dict] = {}
        for st in self.stages:
            files, checklist = [], []
            for o in st.get("outputs", []):
                if st.get("per_slice"):
                    continue
                hits = p.glob(o["glob"], feature)
                checklist.append({"glob": o["glob"].replace("{feature}", feature or "[feature]"),
                                  "label": o["label"], "found": len(hits)})
                many = "*" in o["glob"]
                files += [p.file_info(h, f'{o["label"]}: {h.name}' if many else o["label"], o["label"]) for h in hits[:60]]
            ev[st["id"]] = {"files": files, "checklist": checklist}

        def rule_ok(st) -> bool | None:
            r = st.get("done") or {}
            if r.get("never"):
                return False
            if r.get("inferred"):
                return None
            ok = True
            if "all" in r:
                ok = ok and all(p.glob(g, feature) for g in r["all"])
            if "any" in r:
                ok = ok and any(p.glob(g, feature) for g in r["any"])
            for c in r.get("checks", []):
                if c == "stack_pinned":
                    ts = p.root / "tech-stack.md"
                    t = read(ts)
                    ok = ok and ts.is_file() and "_TBD_" not in t and "pinned at Stage 02.5 by the Architect" not in t
            return ok

        loop_ids = [s["id"] for s in self.stages if s.get("per_slice")]
        done: dict[str, bool | None] = {}
        for st in self.stages:
            if st.get("per_slice"):
                done[st["id"]] = bool(slices) and all(s["done"] for s in slices)
            else:
                done[st["id"]] = rule_ok(st)
        # inferred stages: done once any LATER stage has evidence
        for i, sid in enumerate(self.order):
            if done[sid] is None:
                done[sid] = any(done[o] is True or ev[o]["files"] for o in self.order[i + 1:]
                                if not self.by_id[o].get("per_slice")) or any(s["steps"].get("research") for s in slices)

        # current slice
        marker_slice = clean(read(p.state_dir / "active-slice").strip()) if (p.state_dir / "active-slice").exists() else None
        cur_slice = None
        ids = [s["id"] for s in slices]
        for cand in (marker_slice, resume.get("slice")):
            if cand:
                m = re.search(r"S\d+[a-z]?", cand)
                if m and m.group(0) in ids:
                    cur_slice = m.group(0)
                    break
        if cur_slice is None:
            cur_slice = next((s["id"] for s in slices if not s["done"]), None)
        cur_sl = next((s for s in slices if s["id"] == cur_slice), None)

        def slice_step(sl) -> str:
            """first not-done loop step for a slice"""
            idx = ids.index(sl["id"])
            if idx > 0 and not any(sl["steps"].values()):
                return "drift"
            for lid in loop_ids:
                if lid == "drift":
                    continue
                if not sl["steps"].get(lid):
                    return lid
            return "handoff"

        # frontier = first stage whose artifacts are missing
        frontier = None
        for sid in self.order:
            st = self.by_id[sid]
            if st.get("per_slice"):
                if done["slice-plan"] and not done[sid]:
                    frontier = slice_step(cur_sl) if cur_sl else sid
                    break
                continue
            if not done[sid]:
                frontier = sid
                break
        frontier = frontier or "iterate"

        # 2. agent runs
        runs = self.runs()
        agent_stages: dict[str, list[str]] = {}
        for st in self.stages:
            for a in st.get("agents", []):
                agent_stages.setdefault(a, []).append(st["id"])
        arch_files = p.glob("specs/architecture/architecture.md", feature)
        arch_time = p.times(arch_files[0])[0] if arch_files else None
        cand_files = sorted(p.glob("specs/**/*", feature) + p.glob("*.md", feature) +
                            p.glob("PIPELINE_IMPROVEMENT_CRITIQUE/*", feature))
        cand_times = []
        for f in cand_files:
            r = p.rel(f)
            if r.startswith("specs/.pipeline-state/"):
                continue
            mt = p.mtime(f)
            if mt is not None:
                cand_times.append((mt, r))
        now = self.now
        out_runs = []
        for r in sorted(runs, key=lambda r: r["start"] or r["end"] or 0):
            a = r["agent"]
            cands = agent_stages.get(a, [])
            if a == "coder":
                if (r["marker"] or "") == "walking-skeleton":
                    stage = "skeleton"
                elif r["slice"]:            # a builder run for a piece is always the build step
                    stage = "execute"
                elif arch_time is None or (r["start"] and r["start"] < arch_time):
                    stage = "architecture"
                else:
                    stage = "execute"
            else:
                stage = cands[0] if cands else None
            if r["end"] is not None:
                status = "done"
            elif r["start"] and now - r["start"] > STALE_RUN_HOURS * 3600:
                status = "unknown"
            else:
                status = "running"
            changed, commits = [], []
            if r["start"]:
                hi = (r["end"] or now) + 3
                changed = [rel for (mt, rel) in cand_times if r["start"] - 1 <= mt <= hi][:30]
                commits = [{"sha": c["sha"], "subject": c["subject"], "time": iso(c["time"])}
                           for c in p.commits if c["time"] and r["start"] - 1 <= c["time"] <= hi][:15]
            sl = r["slice"] if stage and self.by_id.get(stage, {}).get("per_slice") else None
            m = re.search(r"\b(blocked|needs-research|questions:\s*\d+|no-amendment|fyi-only|connects|needs-adjustment|"
                          r"incompatible|resolved-ok|resolved-fails|inconclusive|pass-with-notes|pass|block)\b",
                          r["summary"] or "", re.I)
            out_runs.append({
                "id": r["key"], "agent": a, "agent_title": self.cat["agents"].get(a, {}).get("title", a),
                "stage": stage, "slice": sl, "start": iso(r["start"]), "end": iso(r["end"]),
                "status": status, "outcome": m.group(1).lower() if m else None,
                "summary": r["summary"], "files_changed": changed, "commits": commits,
            })
        running = [r for r in out_runs if r["status"] == "running"]

        # 3. where are we
        cont_stage = self.map_stage_text(resume.get("stage"))
        if cont_stage in loop_ids and cur_sl is None:
            cont_stage = None
        source, current = "files", frontier
        if running:
            known = [r["stage"] for r in running if r["stage"]]
            if known:
                current = max(known, key=self.order.index)
                source = "running-agent"
        elif cont_stage:
            current, source = cont_stage, "resume-note"
        note = None
        if source == "resume-note" and cont_stage != frontier and frontier != "iterate":
            fi, ci = self.order.index(frontier), self.order.index(cont_stage)
            if fi > ci and not self.by_id[cont_stage].get("per_slice") and cont_stage != "iterate":
                note = (f"The resume note says '{resume.get('stage')}', but the files show later steps "
                        f"already have results (next missing: {self.by_id[frontier]['title']}).")
            elif fi < ci and not done.get(frontier):
                note = (f"The resume note says '{resume.get('stage')}', but an earlier step has no results yet: "
                        f"{self.by_id[frontier]['title']}.")

        # waiting on the operator?
        waiting_for = None
        if not running:
            pg = resume.get("pending_gate")
            if pg and not is_none(pg):
                waiting_for = pg
                if resume.get("unanswered") and not is_none(resume.get("unanswered")):
                    waiting_for += f" (open: {resume['unanswered']})"

        # 4. per-stage status + decisions
        cur_idx = self.order.index(current)
        in_loop = current in loop_ids
        stages_out = {}
        for i, sid in enumerate(self.order):
            st = self.by_id[sid]
            d = done[sid]
            inferred = (st.get("done") or {}).get("inferred", False)
            if st.get("per_slice"):
                if in_loop and cur_sl:
                    li, ci = loop_ids.index(sid), loop_ids.index(current)
                    status = "current" if sid == current else ("done" if li < ci else "pending")
                    if sid == "drift" and ids.index(cur_sl["id"]) == 0:
                        status = "skipped" if li < ci else status
                elif cur_idx > self.order.index(loop_ids[-1]):
                    status = "done" if d else "missing"
                else:
                    status = "pending"
            elif i < cur_idx:
                status = "done" if d else ("skipped" if st.get("gates") and all(g.get("optional") for g in st["gates"]) else "missing")
            elif i == cur_idx:
                status = "current"
            else:
                status = "done" if d else "pending"
            if status == "current" and waiting_for:
                status = "blocked"
            entry = {"status": status, "inferred": bool(inferred and status == "done"),
                     "files": ev[sid]["files"], "checklist": ev[sid]["checklist"],
                     "decisions": [], "facts": [], "warnings": []}
            if status == "missing":
                entry["warnings"].append("This step looks skipped: a later step has results but this one's files are missing.")
            self.stage_details(sid, entry, feature, slices)
            st_runs = [r for r in out_runs if r["stage"] == sid]
            entry["runs"] = [r["id"] for r in st_runs]
            # resume note / settings are rewritten all the time: their dates say nothing about this stage
            times = [parse_ts(f["time"]) for f in entry["files"] if f.get("time")
                     and not f["path"].startswith(("specs/.pipeline-state/", ".claude/"))]
            times += [parse_ts(r["start"]) for r in st_runs if r["start"]] + [parse_ts(r["end"]) for r in st_runs if r["end"]]
            times = [t for t in times if t]
            entry["started"] = iso(min(times)) if times and status != "pending" else None
            entry["finished"] = iso(max(times)) if times and status == "done" else None
            if status in ("current", "blocked") and not waiting_for and not running:
                w = self.implicit_wait(sid, entry)
                if w:
                    waiting_for = w
                    entry["status"] = "blocked"
            stages_out[sid] = entry

        other_files = self.place_unlisted(stages_out, feature, slices)

        # since when Claude has been waiting for the person: the last sign of work before it (the resume note,
        # a helper's end) — the map lets a long wait tremble harder
        waiting_since = None
        if waiting_for:
            ts = [parse_ts(resume.get("updated"))] + [parse_ts(r["end"]) for r in out_runs if r.get("end")]
            ts = [t for t in ts if t and t <= self.now + 60]
            waiting_since = iso(max(ts)) if ts else None

        resume_file = p.state_dir / "continue.md"
        conn = build_connections(p, self.conn_path)
        return {
            "generated_at": iso(time.time()),
            "now": iso(self.now),
            "clock_frozen": self.frozen,
            "generator": "itinerary/build-state.py",
            "root": self.root_url(),
            "repo_name": p.root.resolve().name,
            "repo_path": str(p.root.resolve()),
            "project_root": str(p.root.resolve()),
            "platform": "windows" if sys.platform.startswith("win") else "mac" if sys.platform == "darwin" else "linux",
            "pipeline_path": str(HERE.parent),
            "project": {"name": const.get("name"), "operator_profile": const.get("operator_profile"),
                        "feature": feature, "features": feats},
            "resume": dict(resume, file=p.rel(resume_file) if resume_file.exists() else None),
            "current": {"stage": current, "source": source, "slice": cur_slice if (in_loop or current in loop_ids) else None,
                        "frontier": frontier, "waiting_for": waiting_for, "waiting_since": waiting_since, "note": note,
                        "session_log_last": self.session_log_last(feature)},
            "stages": stages_out,
            "slices": [dict(s, current=(s["id"] == cur_slice and in_loop), step=slice_step(s) if not s["done"] else None)
                       for s in slices],
            "runs": out_runs,
            "running": [r["id"] for r in running],
            "events": {"file": "specs/.pipeline-state/events.jsonl", "count": getattr(self, "events_count", 0)},
            "other_files": other_files,
            "folders": self.folders(),
            "warnings": self.warnings,
            # the Document lens: per file, what it points at (connections.json declares the types)
            "connections": conn["connections"],
            "references": conn["references"],
        }

    # the folders that exist (graph view: a folder node is solid when it exists, dashed when it will be created)
    FOLDER_ROOTS = ("specs", "reports", "input", "PIPELINE_IMPROVEMENT_CRITIQUE")
    MAX_FOLDERS = 400

    def folders(self) -> list[str]:
        root = self.p.root
        out: list[str] = []
        for top in self.FOLDER_ROOTS:
            base = root / top
            if not base.is_dir():
                continue
            out.append(top + "/")
            for dirpath, dirnames, _ in os.walk(base):
                dirnames[:] = sorted(d for d in dirnames if not d.startswith(".") and d not in ("node_modules", "__pycache__"))
                depth = Path(dirpath).relative_to(root).as_posix().count("/")
                if depth >= 4:
                    dirnames[:] = []
                for d in dirnames:
                    out.append(Path(dirpath, d).relative_to(root).as_posix() + "/")
                if len(out) >= self.MAX_FOLDERS:
                    return out
        return out

    # every artifact, not only the ones the catalogue names: files the pipeline wrote that no stage
    # output pattern matched are attached to the stage that most plausibly made them
    ARTIFACT_DIRS = ("specs", "reports", "PIPELINE_IMPROVEMENT_CRITIQUE")
    MAX_UNLISTED = 400

    def place_unlisted(self, stages_out: dict, feature: str | None, slices: list) -> list[dict]:
        p = self.p
        claimed = {f["path"] for e in stages_out.values() for f in e["files"]}
        found = []
        for top in self.ARTIFACT_DIRS:
            base = p.root / top
            if not base.is_dir():
                continue
            for dirpath, dirnames, filenames in os.walk(base):
                dirnames[:] = sorted(d for d in dirnames if not d.startswith(".") and d not in ("node_modules", "__pycache__"))
                for fn in sorted(filenames):
                    if fn.startswith(".") or fn.endswith((".tmp", "~")):
                        continue
                    h = Path(dirpath) / fn
                    if p.rel(h) not in claimed:
                        found.append(h)
                    if len(found) >= self.MAX_UNLISTED:
                        break
        if not found:
            return []
        # which stages wrote into which folder, and when each stage was active
        dir_stages: dict[str, set] = {}
        for sid, e in stages_out.items():
            for f in e["files"]:
                dir_stages.setdefault(f["path"].rsplit("/", 1)[0] if "/" in f["path"] else "", set()).add(sid)
        windows = {}
        for sid, e in stages_out.items():
            a, b = parse_ts(e.get("started")), parse_ts(e.get("finished") or e.get("started"))
            if a:
                windows[sid] = (a, max(b or a, a))
        slice_ids = {s["id"] for s in slices}
        loop = [s["id"] for s in self.stages if s.get("per_slice")]
        other = []
        for h in found:
            rel = p.rel(h)
            first = p.times(h)[0]
            m = re.search(r"/slices/([^/]+)/", rel)
            sl = m.group(1) if m and m.group(1) in slice_ids else None
            # nearest folder some stage wrote into; at the top level any stage may have written it
            parts = rel.split("/")[:-1]
            cands = None
            while parts:
                d = "/".join(parts)
                if d in dir_stages and d not in ("specs", ""):
                    cands = set(dir_stages[d])
                    break
                parts.pop()
            if sl:
                cands = set(loop)
            if not cands:
                cands = set(windows)
            def dist(sid):
                w = windows.get(sid)
                if not w or first is None:
                    return float("inf")
                return 0.0 if w[0] <= first <= w[1] else min(abs(first - w[0]), abs(first - w[1]))
            ranked = sorted(cands, key=lambda sid: (dist(sid), -self.order.index(sid)))
            fi = p.file_info(h, f"More files: {h.name}", "More files")
            if ranked and (dist(ranked[0]) < float("inf") or len(cands) == 1):
                if sl:
                    fi["slice"] = sl
                stages_out[ranked[0]]["files"].append(fi)
            else:
                other.append(fi)
        return other

    def root_url(self) -> str:
        try:
            rel = os.path.relpath(self.p.root.resolve(), HERE)
        except ValueError:      # different drive on Windows
            return "/"
        rel = Path(rel).as_posix()
        return "" if rel == "." else rel.rstrip("/") + "/"

    def map_stage_text(self, text: str | None) -> str | None:
        if not text:
            return None
        t = text.lower()
        if re.search(r"\bphase b\b|^b\b", t):
            return "bootstrap-b"
        if re.search(r"end-of-feature|verification", t):
            return "verify"
        m = re.search(r"(?<![\w.])(\d{2}(?:\.\d)?)[a-z]?(?![\d])", t)
        if m:
            num = m.group(1)
            nums = {s["number"]: s["id"] for s in self.stages}
            if num in nums:
                return nums[num]
            base = num.split(".")[0]
            if base in nums:
                return nums[base]
        for word, sid in [("iteration", "iterate"), ("critique", "critique"), ("drift", "drift"),
                          ("handoff", "handoff"), ("review", "review"), ("execute", "execute"),
                          ("research-step", "research"), ("slice", "slice-plan"), ("skeleton", "skeleton"),
                          ("phase", "phase-plan"), ("spec", "spec"), ("architect", "architecture"),
                          ("schema", "schema"), ("intake", "intake"), ("bootstrap", "bootstrap-a"),
                          ("constitution", "constitution")]:
            if word in t:
                return sid
        return None

    def session_log_last(self, feature):
        if not feature:
            return None
        rows = [l for l in read(self.p.specs / feature / "session-log.md").splitlines()
                if l.startswith("|") and not re.match(r"^\|\s*(Date|-)", l) and "[YYYY" not in l]
        return rows[-1].strip() if rows else None

    def implicit_wait(self, sid, entry) -> str | None:
        """No resume note says so, but the files show an unanswered operator question."""
        open_q = [d for d in entry["decisions"] if d.get("kind") in ("question", "choice", "assumption")
                  and not d.get("answered") and (d.get("kind") != "assumption" or d.get("impact") == "high")]
        if sid == "schema" and open_q:
            return f"{len(open_q)} important detail(s) waiting for your answer"
        if sid == "architecture" and open_q:
            return "Your choice: " + ", ".join(d["id"] for d in open_q)
        return None

    def stage_details(self, sid, entry, feature, slices):
        p, root = self.p, self.p.root
        try:
            if sid == "constitution":
                c = parse_constitution(read(p.specs / "constitution.md"))
                if c.get("operator_profile"):
                    entry["facts"].append({"label": "How I talk to you", "value": c["operator_profile"], "file": "specs/constitution.md"})
                m = re.search(r"shared remote:\s*\**\s*(yes|no)", read(p.specs / "constitution.md"), re.I)
                if m:
                    entry["facts"].append({"label": "Shared private copy online", "value": m.group(1).lower(), "file": "specs/constitution.md"})
            elif sid == "intake":
                entry["facts"] += parse_scope(read(p.specs / "scope-assessment.md"), "specs/scope-assessment.md")
            elif sid == "schema" and feature:
                rel = f"specs/{feature}/assumptions.md"
                items, facts = parse_assumptions(read(root / rel), rel)
                entry["decisions"] += items
                entry["facts"] += facts
            elif sid == "architecture":
                a = "specs/architecture/"
                d, f = parse_drivers(read(root / (a + "drivers.md")), a + "drivers.md")
                entry["decisions"] += d
                entry["facts"] += f
                d, f = parse_candidates(read(root / (a + "candidates.md")), a + "candidates.md")
                entry["decisions"] += d
                entry["facts"] += f
                for adr in p.glob(a + "adr/*.md", feature):
                    entry["decisions"].append(parse_adr(read(adr), p.rel(adr)))
                land = p.glob(a + "landscape/*.md", feature)
                if land:
                    entry["facts"].append({"label": "Technology research", "value": f"{len(land)} part(s) researched: "
                                           + ", ".join(x.stem for x in land)})
            elif sid == "spec" and feature:
                n = len(p.glob(f"specs/{feature}/contracts/**/*", feature))
                if n:
                    entry["facts"].append({"label": "Contracts", "value": f"{n} file(s)"})
                prov = len(re.findall(r"provisional", read(root / f"specs/{feature}/requirements.md"), re.I))
                if prov:
                    entry["facts"].append({"label": "Provisional mentions in requirements", "value": str(prov),
                                           "file": f"specs/{feature}/requirements.md"})
            elif sid == "phase-plan" and feature:
                rel = f"specs/{feature}/phase-plan.md"
                entry["facts"] += parse_phase_plan(read(root / rel), rel)
            elif sid == "skeleton" and feature:
                rel = f"specs/{feature}/walking-skeleton.md"
                v = verdict_in(read(root / rel), "connects|needs-adjustment|incompatible")
                if v:
                    entry["facts"].append({"label": "Result", "value": v, "file": rel})
            elif sid == "slice-plan" and slices:
                entry["facts"].append({"label": "Pieces", "value": " · ".join(f"{s['id']}: {s['title']}" for s in slices),
                                       "file": f"specs/{feature}/slice-plan.md"})
            elif sid == "verify" and feature:
                for name in ("system-verification.md", "ui-verification.md"):
                    rel = f"specs/{feature}/{name}"
                    v = verdict_in(read(root / rel), "pass|partial|fail|inconclusive")
                    if v:
                        entry["facts"].append({"label": name.replace(".md", ""), "value": v, "file": rel})
            if self.by_id[sid].get("per_slice") and feature:
                files = []
                for s in slices:
                    for o in self.by_id[sid].get("outputs", []):
                        for h in p.glob(o["glob"], feature, s["id"]):
                            fi = p.file_info(h, f"{s['id']} · {o['label']}", o["label"])
                            fi["slice"] = s["id"]
                            files.append(fi)
                entry["files"] = files
                if sid == "review":
                    for s in slices:
                        for who, v in s["verdicts"].items():
                            entry["facts"].append({"label": f"{s['id']} {who}", "value": v,
                                                   "file": f"specs/{feature}/slices/{s['id']}/review.md"})
        except Exception as e:   # a parser bug must never stop the page from updating
            entry["warnings"].append(f"Could not read the details of this step ({type(e).__name__}); the files are linked instead.")


# ───────────────────────────── write / check ─────────────────────────────

def write_atomic(path: Path, data: dict):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + f".{os.getpid()}.tmp")
    tmp.write_text(json.dumps(data, indent=1, ensure_ascii=False), encoding="utf-8")
    for attempt in range(5):
        try:
            os.replace(tmp, path)
            return
        except PermissionError:      # Windows: reader holds the file for a moment
            time.sleep(0.05 * (attempt + 1))
    try:
        tmp.unlink()
    except OSError:
        pass


def load_catalogue() -> dict:
    return json.loads(CATALOGUE.read_text(encoding="utf-8"))


def demo_times(repo: Path) -> dict | None:
    """The bundled demo's recorded file times (itinerary/demo/file-times.json), else None."""
    try:
        repo.resolve().relative_to(HERE)
    except ValueError:
        return None
    try:
        return json.loads(read(repo / "file-times.json")) or None
    except ValueError:
        return None


def demo_clock(repo: Path) -> float | None:
    """The bundled demo is frozen at a fixed time (itinerary/demo/demo-clock.txt) so its running agent stays running."""
    try:
        repo.resolve().relative_to(HERE)
    except ValueError:
        return None
    return parse_ts(read(repo / "demo-clock.txt").strip())


def build(repo: Path, out: Path, clock: float | None = None, connections: Path | None = None) -> dict:
    data = Builder(repo, out, load_catalogue(), clock or demo_clock(repo), demo_times(repo), connections).build()
    write_atomic(out, data)
    return data


def check(pipeline_root: Path) -> int:
    """Drift check: stages.json vs the pipeline's own files. Exit 1 on drift."""
    problems = []
    cat = load_catalogue()
    stage_ids = [s["id"] for s in cat["stages"]]
    if len(stage_ids) != len(set(stage_ids)):
        problems.append("duplicate stage ids in stages.json")
    phases = {p["id"] for p in cat["phases"]}
    referenced_docs = set()
    used_agents = set()
    for s in cat["stages"]:
        if s.get("phase") not in phases:
            problems.append(f"stage {s['id']}: unknown phase {s.get('phase')}")
        for d in [s.get("doc")] + s.get("docs_extra", []):
            if d:
                referenced_docs.add(d)
                if not (pipeline_root / d).exists():
                    problems.append(f"stage {s['id']}: doc {d} does not exist")
        for a in s.get("agents", []):
            used_agents.add(a)
            if a not in cat["agents"]:
                problems.append(f"stage {s['id']}: agent {a} not in the agents catalogue")
        for r in s.get("returns", []):
            if r["to"] not in stage_ids:
                problems.append(f"stage {s['id']}: returns to unknown stage {r['to']}")
        if not (s.get("done") or s.get("slice_done")):
            problems.append(f"stage {s['id']}: no completion rule")
        # the graph view draws a node per output glob and per folder a stage reads: they must be project paths
        for o in s.get("outputs", []):
            g = o.get("glob", "") if isinstance(o, dict) else ""
            if not g or g.startswith(("/", "\\")) or ".." in g.split("/") or not o.get("label"):
                problems.append(f"stage {s['id']}: output {g!r} needs a relative glob and a label")
            if s.get("per_slice") and "{slice}" not in g and not g.startswith("specs/{feature}/"):
                problems.append(f"stage {s['id']}: per-piece output {g!r} is neither per piece ({{slice}}) nor in the feature folder")
        for d in s.get("reads", []):
            if not isinstance(d, str) or not d.endswith("/") or d.startswith("/") or ".." in d.split("/"):
                problems.append(f"stage {s['id']}: reads {d!r} must be a relative folder ending in /")
    # the graph's hover relations: every glob a stage `uses` must be another stage's output glob
    made = {}
    for s in cat["stages"]:
        for o in s.get("outputs", []):
            if isinstance(o, dict) and o.get("glob"):
                made.setdefault(o["glob"], set()).add(s["id"])
    for s in cat["stages"]:
        for g in s.get("uses", []):
            if not isinstance(g, str) or g not in made:
                problems.append(f"stage {s['id']}: uses {g!r} is no stage's output glob")
            elif made[g] == {s["id"]}:
                problems.append(f"stage {s['id']}: uses {g!r}, its own output")
    # the flow line is the owner's stroke: graph.js carries the same points as owner-spline.json
    spline, gjs = Path(__file__).with_name("owner-spline.json"), Path(__file__).with_name("graph.js")
    if spline.is_file() and gjs.is_file():
        try:
            pts = json.loads(read(spline))["points"]
            m = re.search(r"const OWNER = (\[\[.*?\]\]);", read(gjs))
            if not m or [[round(v, 5) for v in p] for p in json.loads(m.group(1))] != [[round(v, 5) for v in p] for p in pts]:
                problems.append("graph.js OWNER points differ from owner-spline.json (the flow line must be the owner's stroke)")
        except (ValueError, KeyError) as e:
            problems.append(f"owner-spline.json unreadable: {e}")
    for slug, a in cat["agents"].items():
        w = a.get("writes")
        if w is not None and (not isinstance(w, str) or not w.endswith("/") or w.startswith("/") or ".." in w.split("/")):
            problems.append(f"agent {slug}: writes {w!r} must be a relative folder ending in /")
    agents_dir = pipeline_root / "agents"
    if not agents_dir.is_dir():
        agents_dir = pipeline_root / ".claude" / "agents"
    if agents_dir.is_dir():
        real = {p.stem for p in agents_dir.glob("*.md")}
        for a in sorted(real - used_agents):
            problems.append(f"agent {a} exists in {agents_dir.name}/ but no stage lists it")
        for a in sorted(set(cat["agents"]) - real):
            problems.append(f"agent {a} is in stages.json but not in {agents_dir.name}/")
    pdir = pipeline_root / "pipeline"
    if pdir.is_dir():
        for f in sorted(pdir.glob("[0-9]*.md")):
            if f"pipeline/{f.name}" not in referenced_docs:
                problems.append(f"pipeline/{f.name} is not referenced by any stage in stages.json")
    for vs in (pipeline_root / "hooks" / "validate-state.py", pipeline_root / ".claude" / "hooks" / "validate-state.py"):
        if vs.is_file():
            labels = set(re.findall(r'^\s*\("(\d[^"]*)",', read(vs), re.M))
            mine = {s["ladder"] for s in cat["stages"] if s.get("ladder")}
            for l in sorted(labels - mine):
                problems.append(f"validate-state.py ladder step '{l}' has no stage with that `ladder` label")
            for l in sorted(mine - labels):
                problems.append(f"stages.json ladder label '{l}' is not in validate-state.py")
            break
    # the Document lens: connections.json must be well-formed; every place an ID is defined should exist in the demo
    warns = []
    try:
        ccfg = load_connections()
    except ValueError as e:
        ccfg = None
        problems.append(f"connections.json is not valid JSON: {e}")
    if ccfg is not None:
        problems += validate_connections(ccfg)
        demo = HERE / "demo"
        if demo.is_dir() and not validate_connections(ccfg):
            for t in ccfg["types"]:
                for r in t.get("detect", []):
                    for d in r.get("defined_in", []) if r.get("kind") == "ids" else []:
                        n = sum(1 for _ in root_glob(demo, d["glob"]))
                        if not n:
                            warns.append(f"connections.json: {t['id']} / {r.get('name', 'ids')}: defined_in {d['glob']!r} matches no file in the demo")
    for w in warns:
        print(f"WARN {w}")
    for pr in problems:
        print(f"DRIFT {pr}")
    print(f"itinerary check: {'ok' if not problems else str(len(problems)) + ' problem(s)'}")
    return 1 if problems else 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--repo", default=None, help="target project root (default: parent of itinerary/)")
    ap.add_argument("--out", default=None, help="output file (default: itinerary/state.json)")
    ap.add_argument("--check", action="store_true", help="drift check stages.json against the pipeline files")
    ap.add_argument("--quiet", action="store_true")
    ap.add_argument("--clock", default=None, help="evaluate as of this ISO time (demo/testing)")
    ap.add_argument("--connections", default=None, help="connection types file (default: itinerary/connections.json)")
    args = ap.parse_args()
    repo = Path(args.repo).resolve() if args.repo else HERE.parent
    if args.check:
        return check(repo)
    out = Path(args.out).resolve() if args.out else HERE / "state.json"
    try:
        data = build(repo, out, parse_ts(args.clock), Path(args.connections).resolve() if args.connections else None)
    except Exception as e:
        if not args.quiet:
            print(f"build-state: failed: {e!r}", file=sys.stderr)
        return 1
    if not args.quiet:
        c = data["current"]
        print(f"build-state: wrote {out} - current: {c['stage']} ({c['source']})"
              + (f", waiting for: {c['waiting_for']}" if c["waiting_for"] else "")
              + (f", running: {len(data['running'])}" if data["running"] else "")
              + (f", references: {data['connections']['stats']['references']}"
                 if data.get("connections") and data["connections"].get("stats") else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main())

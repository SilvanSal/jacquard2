#!/usr/bin/env python3
"""validate-state.py — deterministic check that the pipeline's own bookkeeping
is internally consistent. The one part of the rigor framework that was left on
the honor system (the orchestrator deciding in prose whether state is sane);
this makes it code that fails loudly.

Design rules:
- Pure standard library. No jq, no pip installs. Runs on a bare machine.
- Checks ONLY invariants that must hold AT REST, between stages. It must never
  fire during a legitimate mid-write transition, or it will get disabled. When
  in doubt it stays silent rather than risk a false positive.
- Ground truth is the filesystem (handoff.md / touched-files.txt existence and
  the specs/.pipeline-state markers), NOT a prose 'status:' field — the slice-plan
  template has no status field, so completion is inferred from artifacts.
- Output is human-readable and grouped: ERROR (real desync, exit 1),
  WARN (worth a look, exit 0). Missing/permissive markers are neither.

Usage:
  bash .claude/hooks/run-python.sh .claude/hooks/validate-state.py [--feature <slug>] [--repo <path>]
      Standalone (session start / each slice boundary). Exit 0 = consistent
      (warnings allowed), 1 = at least one ERROR.
  ... validate-state.py --hook
      SubagentStop hook mode. Reads the hook payload on stdin, is SILENT when
      state is consistent, and on ERRORs prints ONE JSON object and exits 0:
        {"systemMessage": "...",                      # shown to the user
         "hookSpecificOutput": {"hookEventName": "SubagentStop",
                                "additionalContext": "..."}}   # fed back to Claude
      Why not plain stdout / exit 1: for SubagentStop, stdout goes only to the
      debug log and exit 1 is a non-blocking notice nobody sees. We never use
      decision:"block" (that would keep the subagent running) and we drop
      additionalContext when `stop_hook_active` is true to avoid feedback loops.
      The orchestrator's own standalone run at each slice boundary remains the
      authoritative gate; the hook is the early-warning layer.
"""
from __future__ import annotations
import argparse, json, os, re, sys
from pathlib import Path

# Canonical current-stage marker vocabulary. This must be the UNION of two things
# so the marker check never spuriously warns (F8 — the slug vocabulary used to
# drift across 00-START-HERE.md, this file, and the hook):
#   1. every agent's frontmatter `name` (what Claude Code puts in `agent_type` and
#      what restrict-reads.sh now keys off), AND
#   2. the coordination aliases the orchestrator may write to the marker that are
#      NOT agent names: `walking-skeleton` (Stage 04.7 gate), `reviewer` (the single
#      shared slug written for the two parallel Stage-08 reviewers), `orchestrator`.
# Keep this set in sync with 00-START-HERE.md § "Human-gate relay" (the marker list). Since
# `agent_type` is the primary identity, the marker is an OPTIONAL fallback; the only values the
# orchestrator MUST write are `walking-skeleton` (Stage 04.7 gate) and the active-slice marker.
ROLE_SLUGS = {
    "scope-assessor", "context-mapper", "domain-context-mapper", "product-mapper",
    "schema-drafter", "architect", "stack-researcher", "spec-author",
    "phase-planner", "walking-skeleton", "slice-planner",
    "step-researcher", "coder",
    "code-reviewer", "security-reviewer", "reviewer",
    "browser-verifier", "system-verifier",
    "handoff-writer", "report-writer", "pipeline-critic", "orchestrator",
}

errors: list[str] = []
warns: list[str] = []
def err(m): errors.append(m)
def warn(m): warns.append(m)

def read_line(p: Path) -> str | None:
    try:
        return p.read_text(encoding="utf-8", errors="replace").strip()
    except FileNotFoundError:
        return None

def slice_ids_in_plan(plan_text: str) -> list[str]:
    # Slice headings look like '### S01: ...' / '### S02a: ...'
    return re.findall(r"^###\s+(S\d+[a-z]?)\s*:", plan_text, flags=re.MULTILINE)

def slice_order_key(sid: str):
    m = re.match(r"S(\d+)([a-z]?)", sid)
    return (int(m.group(1)), m.group(2)) if m else (9999, sid)

def find_features(specs: Path) -> list[Path]:
    if not specs.is_dir():
        return []
    out = []
    for d in sorted(specs.iterdir()):
        if d.is_dir() and (d / "slice-plan.md").exists():
            out.append(d)
    return out

def check_markers(repo: Path):
    # Markers live in specs/.pipeline-state/ (NOT the protected .claude/, where every orchestrator
    # write would trigger a permission prompt). Subagents cannot write there (restrict-writes.sh).
    state = repo / "specs" / ".pipeline-state"
    stage = read_line(state / "current-stage")
    if stage and stage not in ROLE_SLUGS:
        warn(f"current-stage marker is '{stage}', not a known role slug "
             f"(permissive, but check for a typo).")
    # active-slice is allowed to be stale/missing by design; only sanity-check form
    active = read_line(state / "active-slice")
    if active and not re.fullmatch(r"S\d+[a-z]?", active):
        warn(f"active-slice marker '{active}' is not in S0N form (e.g. S01, S02a).")
    return stage, active

def check_feature(feat: Path, active_marker: str | None):
    plan = feat / "slice-plan.md"
    text = plan.read_text(encoding="utf-8", errors="replace")
    ids = slice_ids_in_plan(text)
    if not ids:
        warn(f"{feat.name}: slice-plan.md has no '### S0N:' slice headings yet "
             f"(fine before slice planning completes).")
        return
    if len(ids) != len(set(ids)):
        dupes = sorted({i for i in ids if ids.count(i) > 1})
        err(f"{feat.name}: duplicate slice IDs in slice-plan.md: {', '.join(dupes)}")

    # Ordering invariant: eval-spec must exist once a slice-plan exists.
    if not (feat / "eval-spec.md").exists():
        err(f"{feat.name}: slice-plan.md exists but eval-spec.md does not "
            f"(eval-spec must precede slice planning).")

    ordered = sorted(set(ids), key=slice_order_key)
    # Infer completion from artifacts (ground truth), not a prose status field.
    def done(sid: str) -> bool:
        sd = feat / "slices" / sid
        return (sd / "handoff.md").exists()

    # A 'completed' slice (handoff exists) must also have touched-files.txt.
    for sid in ordered:
        sd = feat / "slices" / sid
        if (sd / "handoff.md").exists() and not (sd / "touched-files.txt").exists():
            err(f"{feat.name}/{sid}: handoff.md exists but touched-files.txt is "
                f"missing (incomplete slice finalization / drift check will break).")

    # No completed slice may sit behind an earlier not-completed one (out-of-order build).
    seen_incomplete = None
    for sid in ordered:
        if done(sid):
            if seen_incomplete is not None:
                err(f"{feat.name}: {sid} is completed (handoff present) but earlier "
                    f"{seen_incomplete} is not — slices built out of order.")
        else:
            if seen_incomplete is None:
                seen_incomplete = sid

    # active-slice, if set, should name a slice that exists in THIS feature's plan
    # (only meaningful when there is a single active feature; otherwise skip).
    if active_marker and active_marker not in set(ids):
        warn(f"active-slice marker '{active_marker}' is not a slice in "
             f"{feat.name}/slice-plan.md (may belong to another feature).")

    # A slice directory that isn't in the plan at all is suspicious.
    sdir = feat / "slices"
    if sdir.is_dir():
        for d in sorted(sdir.iterdir()):
            if d.is_dir() and re.fullmatch(r"S\d+[a-z]?", d.name) and d.name not in set(ids):
                err(f"{feat.name}: slice directory '{d.name}/' exists but is not in "
                    f"slice-plan.md.")

def check_stage_ladder(repo: Path, specs: Path):
    # Deterministic prerequisite ladder for the pre-slice stages (00 -> 03, incl. 02.5 architecture). If a LATER
    # stage's artifacts exist while an EARLIER stage's required outputs are missing, a
    # stage was skipped (the real failure: design.md exists but no schema.md, i.e. Stage 02
    # was skipped). This is the deterministic guard for the case where the orchestrator
    # pattern-matches "done" and advances without producing a stage's outputs. It can only
    # fire when a gap is real: mid-writing an early stage, no later stage is reached yet,
    # so it stays silent.
    #
    # Note: the Stage-01 context maps (context-map.md / domain-context.md) are NOT in the
    # ladder — scope may legitimately set a dimension to `none`, so their absence is not a
    # skip. scope-assessment.md + product-brief.md ARE always produced, so they anchor 01.
    # Stage 02.5 is satisfied once the chosen architecture exists AND the Architect has pinned
    # tech-stack.md (a missing file or one still carrying the `_TBD — pinned at Stage 02.5 by the Architect_` / `_TBD_` placeholder means the stack is not pinned yet).
    def all_exist(*rel: str) -> bool:
        return all((repo / r).exists() for r in rel)

    def any_feature(name: str) -> bool:
        return specs.is_dir() and any(
            (d / name).exists() for d in specs.iterdir() if d.is_dir()
        )

    def stack_pinned() -> bool:
        ts = repo / "tech-stack.md"
        if not ts.is_file():
            return False
        t = ts.read_text(encoding="utf-8", errors="replace")
        return "_TBD_" not in t and "pinned at Stage 02.5 by the Architect" not in t

    ladder = [
        ("00 constitution",    all_exist("specs/constitution.md")),
        ("01 product-brief+scope", all_exist("specs/product-brief.md",
                                             "specs/scope-assessment.md")),
        ("02 schema",          any_feature("schema.md")),
        ("02.5 architecture",  all_exist("specs/architecture/architecture.md") and stack_pinned()),
        ("03 design",          any_feature("design.md")),
    ]
    reached = [i for i, (_, ok) in enumerate(ladder) if ok]
    if not reached:
        return
    top_label = ladder[max(reached)][0]
    for label, ok in ladder[:max(reached)]:
        if not ok:
            err(f"stage ladder: '{top_label}' artifacts exist but earlier '{label}' "
                f"outputs are missing — a stage was skipped. Produce the missing "
                f"stage's outputs before advancing.")

def run_checks(repo: Path, feature: str | None) -> list[Path]:
    specs = repo / "specs"
    active_stage, active_slice = check_markers(repo)
    check_stage_ladder(repo, specs)

    feats = find_features(specs)
    if feature:
        feats = [f for f in feats if f.name == feature]
    # active-slice cross-check only when exactly one feature is present.
    single = active_slice if len(feats) == 1 else None
    for f in feats:
        check_feature(f, single)
    # A `walking-skeleton` marker left behind after slice planning keeps the code-write gate
    # open for the rest of the project. WARN (not ERROR): SubagentStop fires on the slice-planner
    # BEFORE the orchestrator has had a chance to clear the marker.
    if active_stage == "walking-skeleton" and feats:
        warn("current-stage marker is still 'walking-skeleton' but a slice-plan.md exists - "
             "clear it (write 'orchestrator') so the Stage 04.7 code-gate window is closed.")
    return feats


def hook_main(args) -> int:
    """SubagentStop mode: silent when consistent, JSON on errors, always exit 0."""
    payload = {}
    try:
        if not sys.stdin.isatty():
            raw = sys.stdin.read()
            payload = json.loads(raw) if raw.strip() else {}
    except Exception:
        payload = {}
    root = args.repo if args.repo != "." else (os.environ.get("CLAUDE_PROJECT_DIR")
                                               or payload.get("cwd") or ".")
    try:
        run_checks(Path(root).resolve(), args.feature)
    except Exception as e:  # never wedge the pipeline on a checker bug - but say so
        print(json.dumps({"systemMessage": f"validate-state (hook) crashed: {e!r}. "
                                           f"State was NOT checked."}))
        return 0
    if not errors:
        return 0
    who = payload.get("agent_type") or "a subagent"
    body = "\n".join(f"- {e}" for e in errors)
    msg = (f"validate-state: pipeline bookkeeping is inconsistent after {who} finished "
           f"({len(errors)} error(s)):\n{body}\nResolve before advancing to the next stage.")
    out = {"systemMessage": msg}
    if not payload.get("stop_hook_active"):
        out["hookSpecificOutput"] = {"hookEventName": "SubagentStop", "additionalContext": msg}
    print(json.dumps(out))
    return 0


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default=".", help="target project root")
    ap.add_argument("--feature", default=None, help="limit to one feature slug")
    ap.add_argument("--hook", action="store_true",
                    help="SubagentStop mode: JSON on errors, silent otherwise, exit 0")
    args = ap.parse_args()
    if args.hook:
        return hook_main(args)
    repo = Path(args.repo).resolve()

    feats = run_checks(repo, args.feature)
    if not feats:
        # Not an error: pre-slice-plan stages legitimately have no feature yet.
        print("validate-state: no feature with a slice-plan.md found "
              "(fine before stage 05). Markers checked.")

    for w in warns:
        print(f"WARN  {w}")
    for e in errors:
        print(f"ERROR {e}")
    if errors:
        print(f"\nvalidate-state: {len(errors)} error(s), {len(warns)} warning(s). "
              f"State is inconsistent - resolve before continuing.")
        return 1
    print(f"validate-state: ok ({len(warns)} warning(s)). State is consistent.")
    return 0

if __name__ == "__main__":
    sys.exit(main())

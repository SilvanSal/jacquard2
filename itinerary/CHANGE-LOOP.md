# Change loop — scoped changes to existing software

_2026-10-11. Approved by the owner. Evidence: scratch research summarised in the chat (Feathers, Beck, Google small
CLs, Claude Code `/goal`, Ralph loop, Karpathy autoresearch, Anthropic long-running harness, METR reward hacking,
ETH AGENTS.md study). Extends CHANGE.md's structured field edit; that edit stays as a special case._

## Idea
The person says **what and why, what must not change, and how we know it is done**; Claude finds the files. The
selection on the map is a pointer, never a fence. A change runs as a **loop** against checks the agent cannot edit,
inside a budget, with the map showing scope and progress live, and a human gate at the end.

## Flow
1. **Point** — select nodes (code map, pipeline map, problem views) and press **Change…** in the tray. Nothing selected
   is fine (start from the text). If the selection is exactly one recorded intent field, the existing structured
   edit (CHANGE.md) is offered as "Edit this field instead".
2. **Brief** — four fields: *intent* (one sentence), *done when* (existing test files/commands, or "Claude proposes
   checks"), *must not change* (frozen nodes/paths; existing tests read-only by default), *budget* (lines ≈100,
   turns ≈20 by default). Saved as a change record.
3. **Scout** — Send queues a read-only exploration for Claude (next chat message, existing bridge). Claude reads the
   whole repo and writes a **scope proposal**: touch / verify / frozen nodes, estimated diff, untested targets, and an
   ordered **plan** of small steps (`cover` → `tidy` → `change`), each with its check.
4. **Review** — grex paints the scope on the code map (touch: solid ring · verify: outline · frozen: hatched) and
   lists the plan. The person demotes/promotes nodes, edits the budget, keeps or drops "cover first", approves.
5. **Loop** — Approve queues the loop: Claude works step by step under a `/goal`-style completion condition compiled
   from the brief (checks pass, frozen untouched, stop after N turns), appending one progress line per step. A
   PreToolUse hook blocks edits to frozen paths and checks while the change is active. grex colours the map live
   (unknown / red / green / regressed) and shows turns, diff size against budget and any violation as a red banner.
6. **Finish** — a fresh-context reviewer compares the diff with the brief (correctness and requirement gaps only).
   The person approves the commit; the existing reconciliation records what actually changed.

## Records (`specs/changes/<change-id>/`, written only through `changes.py`)
- `change.json` — `{id, title, intent, done_when: [{kind: "command"|"test"|"proposed", value}], frozen: [ids|paths],
  tests_read_only: true, budget: {lines, turns}, pointers: [ids], status, created, updated, revision}`; status ∈
  `draft · scouting · proposed · approved · running · stopped · done · abandoned`.
- `scope.json` — written by Claude in the scout step, validated by `changes.py validate-scope`:
  `{touch: [{id|path, why, evidence}], verify: [...], frozen: [...], estimate: {lines, files}, untested: [ids],
  plan: [{step, kind: "cover"|"tidy"|"change", title, check: {kind, value}, targets: [ids]}], notes}`. Every entry
  carries evidence (path + line) like views; ids must exist in the model or be repo paths.
- `review.json` — the person's adjustments at approval: promoted/demoted ids, final budget, cover kept or dropped.
- `progress.jsonl` — appended by Claude via `python itinerary/changes.py progress <id> …` after each step:
  `{at, step, turn, checks: [{check, status: "pass"|"fail"|"error"}], diff: {lines, files}, touched: [paths],
  frozen_touched: [paths], note}`.
- `specs/changes/active.json` — `{change: <id>, frozen: [paths], checks: [paths]}` while a loop runs; read by the hook.

## Server, state, hook
- `POST /__changes` operations: `create · update · status · review(approve) · abandon` (token-guarded, atomic, like
  `/__problems`). Verbs on `/__action`: `scout` and `loop` with fixed preambles (like `investigate`).
- `state.json` gains `changes: [...]` (record + validated scope + progress summary + per-node status), so the page
  colours the map from the same poll it already does.
- `hooks/change-guard.sh` (PreToolUse on Edit/Write/MultiEdit and Bash writes): while `active.json` exists, deny writes
  to frozen paths and check files with a short reason. Installed like the other hooks (bootstrap docs); for plain
  repositories the scout preamble tells Claude how to enable it, and grex says whether it is active.

## Out of scope for this slice
Automatic launching of Claude (the bridge still reaches Claude with the next chat message), multi-repo changes,
merging/pushing (always the person).

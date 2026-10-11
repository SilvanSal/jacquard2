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
5. **Loop** — Run starts local Claude Code with the subscription; the chat bridge is still available: Claude works step by step under a `/goal`-style completion condition compiled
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
Multi-repo changes, automatic merging/pushing, parallel loops and optimisation engines. Explicit local launching
is now in scope under GREX-LOOP-TASK.md; merely browsing launches nothing.

## Implementation status (backend, 2026-10-11)
Exists, following the contract above (tests: `test_changes.py`, `hooks/test-hooks.sh` with `TEST_FILTER=change-guard`):
- **`changes.py`** — the records (`change.json` with a derived SHA-256 `revision`, `scope.json`, `review.json`,
  `progress.jsonl`, `active.json`), atomic writes under a lock, 409-style `ChangeConflict` on a stale revision.
  Status moves along `draft → scouting → proposed → approved → running → stopped | done`, `abandoned` from anywhere
  open; the page cannot set `approved` (that is `review`) or `running` (that is `activate`). `validate-scope` checks
  every entry's evidence (an existing file and a line in it, as `{path, line, snippet?}` or `"path:line"`), ids against
  the model *and* the code map (`structure`) of the state file — or existing repo paths, `file:`/`region:` ids of
  existing paths — and the plan (steps numbered 1…n, kind `cover|tidy|change`, a `command|test` check, known targets);
  it warns on plan order, untested targets without a cover step, and an estimate over the budget. A valid scope moves
  the change to `proposed`. CLI: `validate-scope`, `activate`, `deactivate [--reason]`, `progress` (computes
  `frozen_touched` from `active.json`, or from the record when the guard is off; exit 3 = STOP: budget reached or a
  frozen path / check file touched), `status`.
- **Review semantics** — `promoted` / `demoted` ids move one level towards touch / frozen (frozen < verify < touch);
  an id outside the scope becomes touch / frozen. The brief's must-not-change ids stay frozen unless promoted.
  `review.json` also stores `scope_hash`; a scope edited after approval blocks the loop until it is approved again.
  `cover: "dropped"` removes the cover steps from the plan the loop runs.
- **Per-node status** (`node_status` in `state.json`): a progress line colours its plan step's targets and the files it
  touched — green when all its current measured checks pass, red otherwise, regressed when the node was green before; a check (named
  by its plan check value, or `step N`) that passed earlier and fails now marks its step's targets regressed.
- **Guard** — `active.json` lists the effective frozen paths (`dir/` for folders), the explicit check files (done-when
  tests, test checks, files named in check commands) and, when `tests_read_only`, every existing test file (by name
  or `tests/`, `test/`, `__tests__/`, `spec/` folder; capped at 1000). A passing cover step's new test is added to
  the checks. `hooks/change-guard.sh` + `change-guard.py` also protect the change's own records.
- **serve.py** — `POST /__changes` and the `scout` / `loop` verbs on `/__action` (frozen preview, `preview_hash` +
  `source_fingerprint`, which includes the record files; 409 on a stale preview or an approval of an older scope).
- **build-state.py** — `changes` and `change_guard` sections (ids checked against this build's model and code map);
  `specs/changes/` is a UI record, never a pipeline artifact or a code-map file.

Small additions to the contract: a scope touch entry may carry `"new": true` for a file the change creates;
`change.json` may carry `scout` / `loop` (`{requested, action_id}` of the queued request) and `stopped`
(`{reason, at}`); `state.json` has a sibling `change_guard` section beside `changes`.

### Measured loop extension (2026-10-11)

Implemented in `loop_checks.py`, `loop_runner.py`, the existing server/panel and feedback panel:

- Saved feedback becomes a prefilled change. A deterministic reproduction must fail before application code
  changes and pass on the final candidate with the same evaluator version. The regression test stays in the repo.
  Intermittent observations remain uncertain, with a separate human confirmation after testing.
- Owner-approved named commands in `.grex/recipe.json`; approval is identified by its content hash across this repo.
  Recipe/evaluator files freeze while active; new preparation checks freeze after measurement. Later evaluator
  changes invalidate earlier receipts. The launcher runs setup/fixtures and owns a start service through readiness,
  cleaning it up at the end. Fixture/server failures are environment trouble.
- Candidates include relevant untracked files using a temporary Git index. Hidden refs preserve them without
  changing the user's index, branch or stash. Grex runtime records are excluded even when tracked.
  `cleanup` removes only the change's hidden refs, leaving all checkout files and records intact.
- `receipts.jsonl` plus raw output hold command, candidate, recipe/evaluator hash, exit, time and category.
  Progress references receipt IDs. Only receipts for current code/evaluator colour the map; older measurements
  stay deeper in review. Legacy claims are labelled reported. Final checks must verify final code before done.
- `resume.json` preserves task, constraints, current/last verified candidate, receipts, hypothesis, failed
  approaches, next action, cumulative budget and stop reason. Three repeated unexpected failures pause with a
  pivot note; Continue acknowledges failures without resetting budget. Transient environment trouble gets one
  retry. Measured STOP conditions terminate the owned CLI if the agent ignores the helper's STOP exit code.
- Explicit Run/Stop, one local process per project, session-ID continuation and real termination of owned
  processes (Windows jobs/handles; Unix process groups). Queued chat work is never called a cancelled process.
  A new server does not claim ownership of an older server's session. Raw logs require the local action token.
- Subscription auth is checked before launch. API/provider environment settings refuse launch; only the explicit
  use-my-subscription choice strips them from the child environment. API-selecting Claude settings also refuse
  launch. Print mode preserves project hooks/settings, with no bare mode, SDK/API calls or permission bypass.
  Provider limits preserve the packet and show a reset time when supplied. Authentication precedence was
  checked against [Claude Code documentation](https://code.claude.com/docs/en/authentication#authentication-precedence).
- The page retains its one status line and map colours. Commands, receipts, logs, diff and resume details unfold
  inside the change panel. Tiny scopes use a one-sentence summary with optional scope details.

Checked with real Git and named commands in disposable dirty checkouts: stale receipts, evaluator changes,
child-process stopping, simulated provider-limit/session recovery and cumulative turns, failed readiness and
owned-service cleanup, HTTP revision/token/log boundaries, API-variable refusal. The actual Grex turn-limit
warning bug (`>` instead of `>=`) is fixed and retained as a JS regression. Its feedback -> failing baseline -> fix
-> passing final check -> disposable integration commit is replayed with measured receipts in `test_loop_runtime.py`.
The browser review was checked with current receipts and on-demand diff/logs.

Live subscription validation is **not yet passed**: the disposable CLI launch captured a session but failed, and
Claude Code subsequently reported no logged-in subscription. `demonstrate_subscription.py` is the explicit
smoke test to rerun after `claude auth login`; it consumes subscription usage, never API credentials. Payload
hook tests pass; a live Claude tool call through the project guard remains unverified. Shell-write heuristics
cannot observe writes inside arbitrary scripts; post-check hashes also detect protected-file changes. Neither
automatic commits nor architecture/skeleton comparisons were added.

Validation: full itinerary Python discovery **310 passed** (including facts/views); JavaScript **99 passed**;
hook suite **295 passed, zero skipped**. Targeted loop/HTTP/change tests were rerun after the final hardening.

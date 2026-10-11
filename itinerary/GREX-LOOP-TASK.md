# Task: make grex's change loop measured, recoverable and launchable

_2026-10-11. The owner's decision after reviewing GPT's [GREX-LOOP-DESIGN.md](GREX-LOOP-DESIGN.md) and Claude's
evaluation of it. This file is the task; GREX-LOOP-DESIGN.md stays as background. Build on what exists — do not
rebuild it._

## Starting point (committed on `graph-mode`, `f2fdc35`)
[CHANGE-LOOP.md](CHANGE-LOOP.md) is implemented: brief (intent · done when · must not change · budget), read-only
scout writing a validated scope, scope review on the code map (touch / verify / frozen), approval, loop request,
`changes.py progress` CLI, live map colouring, `change-guard` PreToolUse hook, reader line jumps. Records live in
`specs/changes/<id>/` (`change.json`, `scope.json`, `review.json`, `progress.jsonl`, `active.json`). Read
CHANGE-LOOP.md's "Implementation status", `changes.py`, `changes-ui.js`, `change-logic.js` first.

## Non-negotiable
- **Intuitive and simple.** The data may separate task, run and verification state; the screen collapses them into
  one plain line plus node colours. No new toolbar, no dashboard, nothing permanent that a newcomer must decode.
  Depth on demand (DESIGN.md). Every addition must remove effort, not add forms.
- **No API costs.** Claude runs only through the owner's Claude subscription. See "Launching Claude" below.
- **Minimal records.** Extend the existing change record; no event-sourcing ledger (see "Records").
- **Scrapped:** walking-skeleton / architecture comparison tasks. Not part of this work.

## Keep from GREX-LOOP-DESIGN.md
The task with executable evidence as the unit · feedback → reproducible case → fix → regression test as the first
workflow · runner-measured checks distinct from agent-reported and human-reviewed · a reusable repository recipe ·
failure categories (environment vs logic vs evaluator vs provider) and honest stop reasons · a resume packet ·
review organised by behaviour with the diff one click deeper · fast checks often, full checks at milestones ·
evaluator versioning when checks legitimately change · skip the scope review for tiny changes ("one-sentence
diff") · optimisation mode later by wrapping an existing engine (e.g. pi-autoresearch), not a homegrown optimiser ·
parallel tasks only after serial recovery works · the acceptance scenarios (minus the skeleton one).

## Records (minimal)
- **Candidate identity:** a Git snapshot of the working tree including untracked files (temporary index +
  `git write-tree` / `commit-tree`), stored on a hidden ref `refs/grex/candidates/<change>/<n>`. Never touches the
  user's branch, index or stash; cleanup removes only grex refs.
- **Receipts:** `receipts.jsonl` in the change folder — `{at, candidate, check, recipe_version, command, cwd,
  exit, duration_ms, output: <file>, category}`; raw output in `receipts/<n>.log`.
- **Progress:** the existing `progress.jsonl`, now referencing receipt ids instead of trusting agent-reported
  pass/fail. Agent-reported results stay visible but are labelled as reported.
- **Resume packet:** `resume.json`, rewritten after each step — task, constraints, current and last verified
  candidate, latest receipts, current hypothesis, failed approaches, consumed/remaining budget, next action,
  stop reason.
- **Repository recipe:** `.grex/recipe.json` (setup, start + readiness, fixtures, fast checks, full checks — each a
  named command, versioned by content hash); frozen while a loop runs.

## Build order
1. **Measured checks.** `changes.py check <change> <name>` runs the named recipe command itself, snapshots the
   candidate, writes a receipt and prints a one-line result; `progress` accepts receipt ids. Map and panel show
   *measured* (receipt) vs *reported*; a receipt for candidate A never colours candidate B. Recipe drafting: the
   scout proposes `.grex/recipe.json` from the repo's existing scripts; the person approves it once.
2. **Feedback → task.** On a saved feedback note (feedback panel / `itinerary/feedback/`): "make this a change".
   The brief is prefilled from the note; the plan's first step writes a reproduction check that must fail on the
   starting candidate (receipt proves it), the last step proves it passes and keeps it as a regression test.
   Intermittent failures keep the observation and uncertainty instead of faking a deterministic repro.
3. **Recovery.** Resume packet, stop reasons (done · budget · turns · no progress · environment trouble · provider
   limit · permission needed · invalid evaluator · stopped by person), failure categories from receipts, bounded
   retry for transient environment failures, a pivot note when the same failure repeats.
4. **Behaviour-first review.** Request → what changed → which receipts prove it (grouped by done-when check) →
   what is still open → the diff and logs one level deeper. Final checks run against the final candidate.
5. **Launching Claude via the subscription (no API costs).** Today a loop only advances when the person sends a
   chat message. Add an explicit "run" that starts Claude Code headless with the owner's logged-in subscription:
   - Use the installed Claude Code CLI in print mode (`claude -p … --output-format stream-json`, resume with the
     session id), run from the project root with the project's own settings/hooks (so `change-guard` applies).
     Do **not** use the Anthropic API or the Agent SDK with an API key.
   - Refuse to launch, with a plain explanation, when `ANTHROPIC_API_KEY` (or another API-billing credential) is
     present in the environment that would be used — it would switch billing to the API. Launch with that variable
     removed only if the person explicitly chooses "use my subscription". Verify on the current Claude Code docs
     which auth the CLI uses in print mode and state it in the UI.
   - Subscription usage limits apply: detect the limit message, stop with reason "provider limit", keep the resume
     packet, and offer "continue after the reset" (time shown if the CLI reports it).
   - One local process at a time per project; stop = actually terminate that process; never claim to stop a
     session grex did not start. The inbox bridge remains for the person's interactive session.
   - Server side only (serve.py spawns and supervises; the page shows status). Record this as an explicit change to
     CHANGE-LOOP.md's former non-goal "automatic launching".

## Acceptance scenarios (end to end, these drive the tests)
- A receipt for candidate A is not shown as B's result after B is edited.
- A feature adds tests during preparation; afterwards they are frozen and versioned; a later evaluator change starts
  a new comparison without mixing results.
- The run hits the subscription limit or is killed mid-step: verified work and the resume packet survive; restart
  keeps the consumed budget and says what is unfinished.
- A server/fixture failure is categorised as environment trouble; the agent does not rewrite application logic for it.
- A dirty checkout before the run: cleanup never removes unrelated work; candidates include relevant untracked files.
- The bridge queued work that nobody consumed: status stays "queued"; stop does not claim a cancelled process.
- `ANTHROPIC_API_KEY` set: launch is refused with an explanation; nothing is billed.
- A real bug in grex itself goes from a feedback note to a merged fix with its regression test, measured by receipts.

## Done means
The full Python/JS/hook suites pass, the scenarios above are exercised (the subscription launch for real at least
once, on a disposable copy), CHANGE-LOOP.md's status section is updated with what is implemented / checked /
demonstrated, and the UI still reads as one quiet line and colours on the map.

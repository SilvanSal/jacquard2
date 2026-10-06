# Stage 08 — Review Cluster

**Run by:** Two subagents in parallel (all fresh context, read-only):
  - `Code-Reviewer`
  - `Security-Reviewer`
**Reads:** see per-reviewer read-lists below
**Produces:** `specs/[feature]/slices/[N]/review.md` (aggregated verdict)

> **Browser-Verifier does NOT run per slice.** UI evaluation happens once, at end-of-feature, after the last UI-touching slice lands. See `## End-of-feature UI verification` below. Per-slice UI sanity is covered by the Coder's own local dev-run and by automated tests named in `eval-spec.md`. Running Chromium per slice is expensive, context-heavy, and its output churns while the UI is still in flux.

## Purpose

Catch problems the Coder missed. Two narrow reviewers with differentiated reads beat one generalist reviewer. They run in parallel in separate contexts — neither can see the other's verdict. The orchestrator aggregates their outputs into one `review.md` and decides whether to advance.

## Review depth scales with the slice's rigor

Which reviewers run is set by the slice's **rigor** (`pipeline/05-plan-slices.md` § "Rigor level per slice") plus a **security floor**:

- **`light` AND no security surface** → **Code-Reviewer only.**
- **`light` WITH a security surface, or `standard`, or `max`** → **Code-Reviewer + Security-Reviewer.**
- **`max`** → both reviewers, instructed to be **maximally adversarial**.

The **security floor** (forces the Security-Reviewer even on a `light` slice): the diff touches authentication, authorization, cryptography, secrets, input parsing/deserialization at a trust boundary, path/file handling, network calls, a new dependency, or an enforcement/verdict path. When unsure, run it. The Code-Reviewer **always** runs.

## Fork-join protocol (orchestrator executes this, not the reviewers)

0. Read this slice's **rigor** (from `step-spec.md` / `slice-plan.md`) and check the **security floor** against the diff. This selects whether the Security-Reviewer runs (see § "Review depth scales with the slice's rigor").
1. *(Optional, fallback only.)* No marker is needed: `restrict-reads.sh` and the Bash/write guards key off the per-call `agent_type` in the hook payload (`code-reviewer` / `security-reviewer`), which distinguishes the two even under parallel dispatch. Only for older Claude Code builds that don't send `agent_type` may you write `specs/.pipeline-state/current-stage` = `reviewer` (one shared slug for both reviewers — correct because their read deny-lists are identical); if you do, reset it to `orchestrator` after both return.
2. Dispatch Code-Reviewer with `run_in_background: true`. Name: `code-review-agent`.
3. **If the Security-Reviewer is selected:** dispatch Security-Reviewer with `run_in_background: true`, name `security-review-agent`. (On a `max` slice, tell both reviewers to be maximally adversarial.)
4. Await completion of the dispatched agent(s) (wait for the Done signal(s) — do not poll).
5. Collect the verdict block(s) the reviewers return. Reviewers are read-only (no `Write` tool; their `Bash` is confined to read-only git by `hooks/guard-bash.sh`), so **you** save each returned block verbatim to `specs/[feature]/slices/[N]/review-code.md`, and `specs/[feature]/slices/[N]/review-security.md` if it ran.
6. Aggregate into `specs/[feature]/slices/[N]/review.md` (see "Aggregation" below). If the Security-Reviewer was intentionally skipped (`light`, no security surface), record that in `review.md` with the reason rather than leaving it blank.
7. If any produced verdict is `block`: halt. Surface blocking findings to user. Do not proceed to Stage 09 until resolved and review re-run.

## Code-Reviewer

**Reads:** `code-style.md`, `best-practices.md`, `specs/[feature]/slices/[N]/step-spec.md`, `specs/[feature]/slices/[N]/test-run.md`, `specs/[feature]/eval-spec.md` (only the `Test name` column rows for criteria this slice owns), the git diff for this slice's commits.
**Does not read:** constitution, design, knowledge.md, any other slice's files.
**Checks:**
- Does the code follow `code-style.md`? Naming, imports, file organization.
- Does it follow `best-practices.md`? Error handling, logging, test coverage.
- Does the diff match the step-spec's file list? Deviations flagged.
- Are there obvious bugs, race conditions, unhandled error paths, or dead code?
- Any `TODO` / `FIXME` / `_removed` / commented-out-code left behind?
- Are tests added for new code? Do they actually test the new behavior?
- **Named-test/eval presence:** every criterion in `eval-spec.md` owned by this slice whose `Test name` is filled must have a test or eval with that exact name in the diff. Missing named test/eval = `block`.
- **TDD commit discipline (rigor-aware — read the step-spec's `Rigor`):** at `standard`/`max`, commits must follow the Red-Green pattern — RED commits (`test:`/`eval:` prefix) contain only test/eval code, GREEN commits (`feat:` prefix) only implementation, each GREEN preceded by a RED whose tests/evals it satisfies; missing or out-of-order pairing = `warn`. At `light`, RED+GREEN may be a **single test-first commit** — do NOT warn for combined commits; instead verify the test is present and the change is genuinely test-first (the test exists alongside the implementation, not bolted on after). A missing test is still `block` at every level.
- **Non-deterministic eval quality:** for `eval:` commits, verify the eval harness includes: evaluator function matching the eval-spec type, pass threshold matching eval-spec, sample size ≥ eval-spec minimum, and pinned judge model (if `llm-as-judge`). Missing any of these = `warn`.
**Output format:** verdict = `pass` / `pass-with-notes` / `block`, followed by a numbered list of issues. Each issue has severity (`block` / `warn` / `nit`) and a file:line reference. `block` and `warn` issues MAY include a **suggested-fix snippet** when the fix is obvious and local — see rules below. Suggestions are text only; the Coder writes the actual patch.

**Suggested-fix rules (Code-Reviewer only):**
- Local: edits one function or one block. No whole-file rewrites.
- Minimal: smallest diff that resolves the issue. No opportunistic cleanup.
- Text only: a fenced code block with the replacement snippet plus a one-line pointer to where it goes. Not an applied patch.
- Omit when not confident — a `warn` without a suggestion is fine.
- Never attach a suggestion to a `nit`.
- The Coder reads suggestions as input, not as authority — they may write a different fix if they see a better one, and must explain the deviation.

## Security-Reviewer

**Reads:** `specs/constitution.md`, the git diff for this slice's commits.
**Does not read:** style/best-practices, step-spec, design, knowledge.
**Checks (diff-scoped only):**
- Injection surfaces introduced (SQL, command, HTML, JSON).
- Secrets or credentials committed.
- Auth / authz changes — are they consistent with the constitution's security posture?
- Input validation at trust boundaries.
- Dependency changes — any added package with known CVEs at the pinned version? (Use WebSearch.)
- Logging of sensitive data.
**Output format:** verdict = `pass` / `block`, followed by numbered findings with CVSS-style severity (`critical` / `high` / `medium` / `low`) and diff location.

## Aggregation

Orchestrator reads the produced verdict(s) and writes `specs/[feature]/slices/[N]/review.md`:

```
## Code-Reviewer: [verdict]
[issues]

## Security-Reviewer: [verdict — or "skipped: light slice, no security surface"]
[findings, or the skip reason]

## Orchestrator decision
- [ ] Advance to stage 09 (Handoff-Writer)
- [ ] Return to stage 07 (Coder) with fixes required
- [ ] Escalate to user (design-level issue surfaced)
```

**Advance only if:** every produced verdict is `pass` or `pass-with-notes` (the Security-Reviewer's verdict is required unless it was intentionally skipped for a `light` slice with no security surface — recorded with a reason in `review.md`). Any `block` or `fail` returns to stage 07 with the specific findings attached.

## End-of-feature UI verification

**Runs once per feature**, after the final UI-touching slice's handoff is written — not per slice. Produces `specs/[feature]/ui-verification.md`. Applies only when the feature has user-visible UI (browser, desktop, or otherwise). Skip entirely for headless features (no user-visible UI).

There are two methods. **The default is the manual checklist** — it costs nothing, needs no setup, and suits the non-developer operator. **Automated browser verification is opt-in** because driving a real browser over the Chrome/Preview MCP connector is one of the most token-expensive things the pipeline can do, and it requires the connector installed, a runnable dev server, and a known URL — setup a non-developer operator will not have. Record which method was used in the artifact's `Method:` field.

### Default: manual guided checklist

The orchestrator turns every UI eval-spec criterion into a plain-language, step-by-step checklist — "do X → you should see Y" — and the operator walks through it in their own running app and reports back. The orchestrator records the results. No subagent, no MCP, no cost.

- **The orchestrator generates the checklist** from `specs/[feature]/eval-spec.md`: one item per UI-evaluator criterion (golden path), plus the 2–3 named edge cases each, plus a short regression pass over earlier slices' UI criteria. Each item is phrased as a concrete action and an expected observation, in the operator's language (per `00-START-HERE.md` § "Operator-facing behavior") — never criterion IDs or stage jargon.
- **The operator reports** pass / fail / unsure per item (a single "all good" is acceptable if they confirm they walked each one). For any fail, the orchestrator asks what they saw.
- **The orchestrator writes `ui-verification.md`** with `Method: manual`, the per-item results in the operator's words mapped back to criterion IDs internally, and a top-line verdict.
- This is a human gate: the pipeline waits for the operator's report before finalizing the feature.

### Opt-in: automated browser verification (Chrome/Preview MCP)

Offered only when ALL of these hold, and only if the operator opts in after being told it is the slower, more expensive option: the feature has user-visible **browser** UI, the Chromium/Preview MCP tools are available, and a runnable dev server exists at a known URL. If any is missing, or the operator declines, use the manual checklist. Do not silently fall back to "skipped."

**Reads:** `specs/[feature]/eval-spec.md` (all UI-evaluator criteria), the running app at its dev URL.
**Does not read:** code, diffs, step-specs, knowledge, handoffs.
**Checks:**
- Golden path for every eval-spec criterion whose evaluator is "browser verifier".
- 2–3 named edge cases per criterion from the eval-spec.
- Cross-slice regression — confirm earlier slices still behave per their criteria.
**Output format (both methods):** `specs/[feature]/ui-verification.md` with a `Method: manual | automated` line, verdict = `pass` / `partial` / `fail` / `inconclusive`, and per-criterion results mapping each eval-spec criterion ID to what was observed. For automated runs, quote the criterion text and observed behavior; flag inconclusives and do not force a verdict. For manual runs, record the operator's observation per item.
**On fail/partial:** orchestrator opens a remediation slice (run stages 05–09 for it). Do not patch code from the verification session.

**Release-gate verdict (only when the product was mapped).** `validate-map.py --gate` returns **Release Ready / Needs Human Review / Blocked** (spec: `product-map/qa/release_gate.yaml`). `Blocked` and `Release Ready` can come **only from deterministic, evidenced results** in `qa-run.yaml` (assertion pass/fail, axe, snapshot diffs, console/network, required workflows executed). The Browser-Verifier's LLM ergonomic judgments in `ergonomic-diff.yaml` are advisory: at most they yield `Needs Human Review`. The orchestrator relays every `Needs Human Review` and `Blocked` result to the operator in plain language (what failed or what needs a human decision) and records the outcome in `ui-verification.md`; a `Blocked` verdict opens a remediation slice like any `fail`.

## End-of-feature system verification (headless)

**Runs once per feature**, after the final slice's handoff is written — not per slice. Produces `specs/[feature]/system-verification.md`. This is the correctness gate for features with **headless** behavior (a computation, transformation, classification, pipeline, rule engine, CLI, or API): per-slice tests prove each unit works in isolation, but only running real inputs through the *assembled* system and checking against known-correct ground truth proves the whole thing produces the right domain answer. For the target audience (compliance engines, financial models, scientific pipelines) this is usually the single most important verification in the pipeline.

**Runs if:** the feature has headless behavior AND `specs/[feature]/eval-spec.md` has a non-empty **End-to-end golden cases** section. If a headless feature has no golden cases and no recorded reason, that is an eval-spec gap — stop and flag it; do not treat the absence as a pass.
**Run by:** the System-Verifier subagent (`agents/system-verifier.md`).
**Reads:** the eval-spec's golden-cases table + the fixtures it points to, and whatever is needed to invoke the system at its real entry point.
**Does not read:** implementation code, diffs, step-specs, per-slice tests, knowledge, handoffs, the context maps. It is an **independent oracle** — checking outputs against upstream-defined ground truth, never against the implementation.
**Checks:**
- Every golden case run through the assembled system's real entry point, actual vs. expected under each case's stated tolerance.
- A smoke check that the documented end-to-end run works at all (so "nothing failed" can't come from nothing running).
**Output format:** `system-verification.md` with verdict (`pass` / `partial` / `fail` / `inconclusive`), the entry point exercised, and per-case `input → expected → actual` with the exact command for any failure. `expected: TBD` cases are reported as blocked, not guessed.
**On fail/partial:** orchestrator opens a remediation slice (run stages 05–09). On inconclusive: surface the blocker to the operator before finalizing. Do not patch code from the verification session.

> **A feature can need both gates.** A system with a UI front end over a non-trivial computation gets the UI verification (manual or opt-in automated) *and* the headless system verification of its core. They are independent and both must pass.

## Rules for this stage

- **Parallel dispatch.** Fire the selected reviewers (per the slice's rigor + security floor) in one message. When both run, do not run them sequentially — you waste latency and they have no dependencies.
- **Reviewers do not talk to each other.** Each writes its own verdict. The orchestrator aggregates.
- **Do not spawn Browser-Verifier or System-Verifier here.** End-of-feature verification (UI checklist/browser, and headless system verification) is deferred to after the final slice — never per slice. If a reviewer or the orchestrator is tempted to run Chromium or the full golden-case suite mid-build, stop and revisit; the pipeline explicitly defers it.
- **Reviewers cannot edit code.** Read-only only. Fixes are the Coder's job in a return-to-07 loop.
- **Reviewers cannot expand scope.** A Code-Reviewer that finds a pre-existing bug outside the diff writes it as a `nit` but does not block.
- **Do not let reviewers auto-fix.** The separation between write (Coder) and review (cluster) is load-bearing. Suggested-fix snippets are text, read by the Coder — they are never applied by the reviewer or by the orchestrator.

## Orchestrator dispatch prompts

**Code-Reviewer (dispatch with `run_in_background: true`, name: `code-review-agent`):**
> You are the Code-Reviewer subagent. Fresh context. Read: `code-style.md`, `best-practices.md`, `specs/[feature]/slices/[N]/step-spec.md`, `specs/[feature]/slices/[N]/test-run.md`, and the git diff for commits `[SHAs]`. You are read-only: return your verdict as your final message (the orchestrator saves it as `specs/[feature]/slices/[N]/review-code.md`). Include a "Test coverage" section based on `test-run.md`: were all named tests present? Any eval-spec criteria untested? Pass rate? For `block` or `warn` issues, you may include a minimal, local suggested-fix snippet (text only — the Coder writes the actual patch). Never for `nit`. Stop.

**Security-Reviewer (dispatch with `run_in_background: true`, name: `security-review-agent`):**
> You are the Security-Reviewer subagent. Fresh context. Read: `specs/constitution.md` and the git diff for commits `[SHAs]`. You may use WebSearch for CVE checks on any added dependencies. You are read-only: return your verdict as your final message (the orchestrator saves it as `specs/[feature]/slices/[N]/review-security.md`). Output format per `pipeline/08-review.md`. Stop.

**End-of-feature UI verification — default is the manual checklist (no dispatch).** The orchestrator generates the plain-language checklist from `eval-spec.md`, the operator walks it, and the orchestrator writes `ui-verification.md` with `Method: manual`. See § "End-of-feature UI verification". Only use the Browser-Verifier below if the operator opts into automated verification and the connector + dev server are present.

**Browser-Verifier (OPT-IN, end-of-feature only — do NOT dispatch per slice, do NOT dispatch without operator opt-in):**
> You are the Browser-Verifier subagent. Fresh context. Read `specs/[feature]/eval-spec.md` (all `browser verifier` criteria) and, **if the product/UI was mapped**, `specs/product-map.md` + `specs/product-map/**` plus `product-map/qa/release_gate.yaml` and `product-map/prompts/evaluator_agent_prompt.md` (per `agents/browser-verifier.md` — do not restrict yourself to eval-spec alone). You have access to the configured browser-automation MCP tools (see `agents/browser-verifier.md`; substitute the real server at bootstrap). The dev server is at `[URL]`. The feature is complete: exercise every UI-evaluator criterion, 2–3 edge cases each, and regression-check earlier criteria. Output `specs/[feature]/ui-verification.md` with `Method: automated`, verdict + per-criterion results. **If a product-map exists**, also emit `specs/[feature]/qa-run.yaml` (schema `product-map/schemas/17_qa_run.schema.yaml`: deterministic results, each with `evidence` under `specs/[feature]/qa-evidence/`) and `specs/[feature]/ergonomic-diff.yaml` (schema `19_ergonomic_diff.schema.yaml`: your judgments — advisory only), then run the gate: `bash .claude/hooks/run-python.sh product-map/validate-map.py --gate specs/[feature]/qa-run.yaml specs/[feature]/ergonomic-diff.yaml` and report its verdict verbatim. Never write `specs/product-map/approvals.yaml`. If anything is inconclusive, say so. Stop.

**System-Verifier (headless features, end-of-feature only — do NOT dispatch per slice):**
> You are the System-Verifier subagent. Fresh context. Read ONLY `specs/[feature]/eval-spec.md` (its End-to-end golden cases) and the fixture files it points to — do NOT read implementation code, per-slice tests, step-specs, or `domain.md`; you are an independent oracle. The feature is complete. Using Bash, invoke the assembled system at its real entry point (the documented run command / API call) and run every golden case, comparing actual output to the expected ground truth under each case's stated tolerance. Do not stub or mock. Output `specs/[feature]/system-verification.md` with verdict + per-case `input → expected → actual` + the exact command for any failure, per `agents/system-verifier.md`. Do not guess `expected: TBD` cases — report them blocked. If anything is inconclusive, say so. Stop.

## Stop condition

`specs/[feature]/slices/[N]/review.md` exists with both reviewer verdicts and an orchestrator decision checked. For UI features, end-of-feature UI verification runs once after the final UI slice lands and produces `specs/[feature]/ui-verification.md` — by default via the manual guided checklist (`Method: manual`), or via the opt-in automated Browser-Verifier (`Method: automated`) when the operator chooses it and the connector + dev server are available. For headless features (or the headless core of a feature), end-of-feature system verification runs once and produces `specs/[feature]/system-verification.md` from the eval-spec's golden cases. A feature with both a UI and a headless core runs both gates.

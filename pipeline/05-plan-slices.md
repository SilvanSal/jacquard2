# Stage 05 — Plan Vertical Slices

**Run by:** `Slice-Planner` subagent (fresh context)
**Reads:** `specs/[feature]/phase-plan.md`, `specs/[feature]/design.md`, `specs/architecture/architecture.md` (slices must follow the chosen architecture's components and boundaries where relevant; a needed deviation is raised to the orchestrator, not decided here), `specs/[feature]/eval-spec.md`, `specs/[feature]/walking-skeleton.md` (the kept skeleton each slice deepens), `tech-stack.md`, `specs/constitution.md`
**Produces:** `specs/[feature]/slice-plan.md`

## Purpose

Break the designed feature into **vertical slices**. A slice is a thin end-to-end piece of user-visible behavior: data model + backend + API + UI + test. A slice must be independently verifiable by automated tests (unit / integration / API). End-of-feature UI verification runs **once at end-of-feature** (see `pipeline/08-review.md`), not per slice — by default a manual guided checklist, with automated browser verification as an opt-in.

**Slice-Planner does NOT break slices into sub-tasks yet.** That happens just-in-time in stage 06/07, one slice ahead. This is deliberate — we don't want a stale task tree for slice 5 when slice 1 teaches us something new.

## What the Slice-Planner produces

Use `templates/slice-plan.md`. The file contains:

1. **Slice list** — ordered, 3 to 8 slices typical. Each slice has:
   - ID (`S01`, `S02`, ...)
   - Title (verb-phrase: "User can sign up and log in", not "Auth module")
   - User-visible outcome (1 sentence — what can a user do after this lands that they couldn't before?)
   - Acceptance evaluator (which `eval-spec.md` criterion this slice satisfies, referenced by ID)
   - Rough size (S / M / L — no hours or story points, just relative)
   - Dependencies (which earlier slices must land first — usually just `S(N-1)`)
   - Rigor (`light` / `standard` / `max`) — how much process this slice earns; default `standard`. See § "Rigor level per slice".
2. **Slice ordering rationale** — 1 paragraph per ordering decision. Why is S01 first? Why not S03?
3. **Known risks** — slices you are least confident about, and why. These get the most careful step-research later.

## Rigor level per slice (risk-proportional process)

Not every slice deserves the same ceremony. The full dual-review cluster and separate RED/GREEN commits are exactly right for a security gate or a novel algorithm, and pure overhead for a YAML schema or a hash round-trip. So each slice carries a **rigor level** that scales process to risk. Assign one per slice, defaulting from its "Known risk":

- **`light`** — low-risk, low-unknown plumbing: config, schema/serialization, pure data round-trips, boilerplate, UI scaffolding with no logic.
  - *TDD:* test-first in **substance** is still required (write the test, watch it fail) — but RED and GREEN may be a **single commit** (no separate RED commit).
  - *Review:* **Code-Reviewer only.** Security-Reviewer is skipped — UNLESS the security floor below trips, in which case it runs anyway.
- **`standard`** (default) — ordinary feature slices.
  - *TDD:* separate RED then GREEN commits per pair (as in `pipeline/07`).
  - *Review:* full cluster — Code-Reviewer + Security-Reviewer.
- **`max`** — high-risk / high-unknown: security or enforcement gates, auth / crypto / money / safety, novel algorithms or geometry, the slices flagged as top risks.
  - *TDD:* separate RED/GREEN; if the slice has a headless core, its golden cases are non-negotiable (System-Verifier, end-of-feature).
  - *Review:* full cluster, reviewers told to be maximally adversarial.

**Security floor (overrides `light`):** if a slice touches authentication, authorization, cryptography, secrets, input parsing/deserialization at a trust boundary, path/file handling, network calls, a new dependency, or an enforcement/verdict path, the **Security-Reviewer runs regardless of rigor**. `light` may drop the security review only when there is genuinely no security surface. When in doubt, it is not `light`.

Test-first substance and "never weaken a test / never lower a threshold" hold at **every** level — what scales is ceremony (commit-splitting) and review breadth, never whether the behaviour is actually tested.

## Phase scoping

Read `specs/[feature]/phase-plan.md` first. The Slice-Planner targets **only the selected phase's requirements**. Each slice must reference at least one requirement from the active phase. Slices that would satisfy requirements from a different phase are out of scope for this planning pass.

If `phase-plan.md` does not exist (small feature with no phase planning), plan against the full requirements set.

## Rules for this stage

- **Scope to the active phase.** Only plan slices for requirements listed in the selected phase of `phase-plan.md`. Requirements from other phases are out of scope.
- **Every slice ships user-visible value.** "Set up database schema" is NOT a slice. "User can create an account and see their name" is a slice (which happens to include schema work). **Exception — the walking skeleton:** Stage 04.7 already built a kept thin end-to-end tracer with stubbed internals. That is the *one* allowed thin scaffold; you do not re-plan it as a slice. Instead, **each slice deepens the skeleton** — it makes one stubbed component real end-to-end (still shipping user-visible value), in dependency order. Reference the skeleton as the starting point, not a blank repo.
- **No backend-first layering.** If you find yourself writing "S01: build all models, S02: build all APIs, S03: build all UI", you are wrong. Restart. (Deepening the skeleton vertically is the opposite of layering: each slice takes one capability from stubbed to real through all the layers the skeleton already wired.)
- **Prefer smaller earlier slices.** S01 should be the smallest slice that ships real behavior. Build momentum, reveal unknowns early.
- **Defer sub-tasks.** Do not expand any slice into a task list. Stages 06 and 07 handle that per-slice, just-in-time.
- **Cap at 8 slices per planning pass.** If the phase's requirements cannot be decomposed into ≤8 slices without each being enormous, do NOT present to the user yourself — record the over-cap situation and the three options at the top of `slice-plan.md` and return: (A) reduce scope for this phase, (B) allow up to 12 slices (user accepts a longer cycle), (C) split the phase into P1a and P1b as separate runs. The orchestrator relays the choice (see `00-START-HERE.md` § "Human-gate relay").
- **Use the eval-spec.** Every slice must satisfy at least one eval-spec criterion. If a slice satisfies none, either it's unnecessary or the eval-spec is incomplete.
- **Assign a rigor level to every slice** (`light` / `standard` / `max`) per § "Rigor level per slice", defaulting from its known risk. Default to `standard`; reserve `light` for genuine low-risk plumbing with no security surface (the floor); use `max` for security/enforcement gates, novel algorithms, and the plan's top risks. When unsure, do not pick `light`.

## When this stage re-runs

Slice-Planner re-runs (not first time) after each slice lands, when the Handoff-Writer's output reveals the remaining plan needs revision. Second-and-later runs take the previous `slice-plan.md` plus the latest handoff as input, and produce a revised plan. Version the file: `slice-plan.md` (current), `slice-plan.v1.md` (before S01 landed), etc.

## Orchestrator dispatch prompt (copy verbatim)

> You are the Slice-Planner subagent. Fresh context. Read: `specs/[feature]/phase-plan.md` (if it exists — note the selected phase), `specs/[feature]/design.md`, `specs/[feature]/eval-spec.md`, `specs/[feature]/walking-skeleton.md` (the kept thin tracer your slices deepen), `tech-stack.md`, `specs/constitution.md`. If `specs/[feature]/slice-plan.md` already exists, also read it and the latest `specs/[feature]/slices/[N]/handoff.md`.
>
> Your job: produce `specs/[feature]/slice-plan.md` using the skeleton in `templates/slice-plan.md`. If a phase-plan exists, scope slices to the selected phase's requirements only — do not plan slices for other phases. Do NOT break slices into sub-tasks. Do NOT pick files or code locations. Do NOT read the context maps (`specs/context-map.md`, `specs/domain-context.md`) or `best-practices.md` — they are not relevant to slice planning.
>
> Verify every slice satisfies at least one eval-spec criterion by ID. If any eval-spec criterion is not covered by any slice, flag it explicitly. Assign each slice a rigor level (`light`/`standard`/`max`) per `pipeline/05-plan-slices.md` § "Rigor level per slice", defaulting from its known risk — security-touching slices are never `light`.
>
> When done, output the file path and the slice list (with each slice's size and rigor). Stop.

## Stop condition

`specs/[feature]/slice-plan.md` exists with 3–8 slices, each mapped to at least one eval-spec criterion, with dependencies declared and a rigor level assigned. The user has approved the slice plan with an explicit "Go" (same gate format as stage 03) — the orchestrator surfaces each slice's rigor at that gate so the operator can bump any slice up or down before building.

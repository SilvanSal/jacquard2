# Pipeline — Flow at a Glance (jacquard_sober)

One-screen map of the stages. For rules, read `pipeline/00-constitution.md` and the root
[README.md](../README.md). For orchestrator behavior, read [00-START-HERE.md](../00-START-HERE.md).

## Stage DAG

```
                          ┌─────────────────────────┐
                          │   the operator's idea   │  (they know what they want to build, from scratch)
                          └───────────┬─────────────┘
                                      ▼
  00  constitution            (orchestrator)        → specs/constitution.md
                                      │                (identity, operator profile, hard locks, non-goals — short;
                                      │                 orchestrator session should run on Opus)
                                      ▼
  00.5 bootstrap — Phase A    (orchestrator)        → .claude/{agents,hooks,settings.json} + specs/.pipeline-state/
                                      │                ◄── RESTART THE SESSION ONCE (agents/hooks load at start)
                                      ▼
  01  intake                  (orchestrator + mappers)
      01.1 product-brief      (orchestrator)        → specs/product-brief.md
      01.0 scope-assessor     (Scope-Assessor)      → specs/scope-assessment.md   ◄── USER GATE (confirm scope)
      01.2 mappers (per scope):
           context-mapper     (Context-Mapper)      → specs/context-map.md (existing assets in input/) + CLAUDE triad skeleton
           domain-context-mapper (Domain-Context-Mapper) → specs/domain-context.md
           product-mapper     (Product-Mapper)      → specs/product-map.md + specs/product-map/** (a reference product to emulate)
                                      │
                                      ▼
  02  schema-definition       (Schema-Drafter ×2 → reconcile ↔ user)
      Round 1: draft A ∥ draft B → reconcile (marks Divergent: entries; skip if trivially small)
      Rounds 2+: elicitation loop (≤5 Qs/round: pick reading A/B/other) → specs/[feature]/schema.md
                                      │                    + specs/[feature]/assumptions.md   ◄── USER GATE (loop → "Go")
                                      ▼
  02.5 architecture           (Architect ↔ user; Stack-Researchers fan out)
      drivers                 (Architect, opus)     → specs/architecture/{drivers,research-agenda}.md
                                      │                ◄── GATE A (optional: ≤3 questions, only if an answer changes the pick)
      landscape research      (Stack-Researcher × N, sonnet, ≤4 parallel) → specs/architecture/landscape/<layer>.md
      candidates              (Architect)           → specs/architecture/candidates.md (≥3 candidates + evidence-cited matrix)
                                      │                ◄── GATE B (always: confirm the best-fit pick; alternatives shown)
      [spike]                 (Coder, throwaway; only if flagged) → spikes/architecture/ (gitignored)
      finalize                (Architect)           → specs/architecture/architecture.md + adr/ADR-NNN-*.md + tech-stack.md
                                      │                → FYI to the operator (not a gate)
                                      ▼
  B   bootstrap — Phase B     (orchestrator)        → pin tech-stack Bash permissions + agent substitutions
                                      │                (no restart; re-run after an architecture amend that changes the stack)
                                      ▼
  03  spec-authoring          (Spec-Author)         → specs/[feature]/requirements.md
                                                      + design.md + eval-spec.md             (conforming to the architecture)
                                                      + specs/[feature]/contracts/**          ◄── USER GATE (fidelity "Go")
                                      │                (needed deviation → specs/[feature]/architecture-deviation.md → 02.5 amend)
                                      ▼
  04.5 phase-planning         (Phase-Planner, opus) → specs/[feature]/phase-plan.md   ◄── USER GATE
                                      │
                                      ▼
  04.7 walking-skeleton       (Coder, kept)         → walking-skeleton.md + thin tracer proving the architecture end to end
                                      │                (incompatible → back to 02.5; fundamental → 02)
                                      ▼
  05  plan-slices             (Slice-Planner)       → specs/[feature]/slice-plan.md   ◄── USER GATE
                                      │
  ╔═══════════════════════════════════╪══════════════════════════════════════════╗
  ║          per-slice loop           ▼            (one slice per session)         ║
  ║  05.5 drift-check          (orchestrator)      halt-and-surface if repo drift  ║
  ║  06  research-step         (Step-Researcher)   → slices/[N]/step-spec.md        ║
  ║  07  execute-step          (Coder, TDD)         → code + commits (RED/GREEN)     ║
  ║       07a eval-harness     (conditional)        + test-run.md + touched-files    ║
  ║  08  review                ┌─ Code-Reviewer ─┐  → review-code.md                ║
  ║                            └─ Security-Rev.  ┘  → review-security.md → review.md ║
  ║  09  write-handoff         (Handoff-Writer)     → slices/[N]/handoff.md          ║
  ║                              ◆ AUTO-ADVANCE ◆   (orchestrator continues N+1)     ║
  ╚════════════════════════════════════════════════════════════════════════════════╝
                                      │
                        (after final slice; end-of-feature verification: UI + system golden cases)
                                      ▼
  10  pipeline-critique       (Pipeline-Critic)     → PIPELINE_IMPROVEMENT_CRITIQUE/[feature]-[date].md
                                      │
                                      ▼
  ╔════════════════════════════════════════════════════════════════════════════════╗
  ║  11  iteration-loop (eternal until "done") — triage each request:              ║
  ║      PATCH (07→08) · ENHANCEMENT (06→09) · NEW FEATURE (re-enter 01 or 02;     ║
  ║      new architectural decision → 02.5 amend mode)                              ║
  ╚════════════════════════════════════════════════════════════════════════════════╝
```

## Gates and stops

| Where | Who blocks | What unblocks |
|---|---|---|
| Before stage 00 | Welcome (new project only) | User says "Ready" |
| After stage 00 | Bootstrap Phase A (agents + hooks installed) | User restarts the session once; orchestrator resumes from `specs/.pipeline-state/continue.md` (also how a new person picks the project up: `00-START-HERE.md` § "Picking up someone else's project") |
| After stage 01.0 | Scope assessment | User confirms/adjusts context depths |
| Stage 02 | Assumption-elicitation loop | User resolves assumptions (≤5 per round, divergent + high-impact first) until convergence, says "Go" |
| Stage 02.5 — Gate A (**optional**) | Architecture drivers | ≤3 recommendation-style questions, only if an answer changes which architecture wins; skipped otherwise (the inferred drivers are shown at Gate B) |
| Stage 02.5 — Gate B (**always**) | Architecture | User confirms the Architect's best-fit pick, shown with the alternatives and why they lose ("go with your recommendation" accepts; naming another candidate overrides) |
| After stage 02.5 | FYI (not a gate) + Bootstrap Phase B | Automatic — operator told what will be built on; pins tech-stack permissions; no restart |
| After stage 03 | Fidelity confirm | User confirms specs capture intent, incl. `provisional` items ("Go") |
| After stage 04.5 | Phase-plan | User approves + selects a phase |
| After stage 05 | Slice-plan | User approves |
| Before stage 06 (N≥2) | Drift check | User picks absorb / ignore / revert |
| After stage 08 | `block` verdict | Return to stage 07 with fixes |
| Iteration loop | User input | User describes change (loops) or says "done" (exits) |

**Operator interaction convention (every gate).** Each question is a recommendation-style choice: short
context, options A/B/C(/D), exactly one `(recommended)` with a one-line reason, "or something else". The
operator can say **"go with your recommendations"** to accept all recommended options in the current gate
(recorded per item as `accepted-recommendation`). Stage 02 keeps its reading-A/B format (A = recommended).
Plain language for non-technical operators. Details: `00-START-HERE.md` § "Operator interaction convention".

## Artifacts by location

```
input/
├── README.md
├── [operator materials — notes, mockups, exports, a reference-product map]
└── domain/                              ← optional domain-source dump (fallback adapter)

specs/
├── constitution.md                      ← stage 00
├── product-brief.md                     ← stage 01.1
├── scope-assessment.md                  ← stage 01.0 (+ operator-confirmed depths)
├── context-map.md                       ← stage 01.2 (if code = reference: existing assets in input/)
├── domain-context.md                    ← stage 01.2 (if domain scope > none)
├── product-map.md + product-map/        ← stage 01.2 (if product = reference-product; via product-map/)
├── architecture/                        ← stage 02.5 (project-level; every feature inherits it)
│   ├── drivers.md · research-agenda.md  ← Architect, phase 1 (drivers.md: compact, + Gate-A answers if any)
│   ├── landscape/<layer>.md             ← Stack-Researchers (sourced evidence, one per layer)
│   ├── candidates.md                    ← Architect, phase 2 (≥3 candidates, matrix, recommendation, Gate-B decision record)
│   ├── architecture.md                  ← Architect, finalize (the chosen system architecture)
│   └── adr/ADR-NNN-<slug>.md            ← one per significant decision (superseded, never edited, on amend)
├── error-registry.md                    ← seeded 01, appended at 07
├── research/hallucination-traps.md      ← optional, appended at 07
└── [feature]/
    ├── schema.md                        ← stage 02 (HAVE + PERFORM)
    ├── assumptions.md                   ← stage 02 (the elicitation ledger)
    ├── drafts/{a,b}/                   ← stage 02 (independent drafts, audit trail)
    ├── requirements.md · design.md · eval-spec.md   ← stage 03
    ├── contracts/**                     ← stage 03 (formal layer; each links its A-NN, provisional flagged)
    ├── architecture-deviation.md        ← stage 03, only if the Spec-Author needs to deviate → 02.5 amend
    ├── phase-plan.md                    ← stage 04.5
    ├── walking-skeleton.md              ← stage 04.7
    ├── slice-plan.md                    ← stage 05
    ├── session-log.md                   ← stage 09 (append-only)
    └── slices/[N]/
        ├── step-spec.md · knowledge.md  ← stage 06
        ├── test-run.md · touched-files.txt   ← stage 07
        ├── review-code.md · review-security.md · review.md   ← stage 08
        └── handoff.md                   ← stage 09

spikes/architecture/                     ← stage 02.5 optional throwaway spike (gitignored; nothing kept)

specs/.pipeline-state/                   ← orchestrator-only (subagents cannot write it)
├── current-stage                        ← `walking-skeleton` during 04.7 (REQUIRED); role slug otherwise (optional fallback)
├── active-slice                         ← `S0N` during slice execution (REQUIRED)
└── continue.md                          ← TRACKED resume pointer, always current (every transition/gate/answer batch; template `templates/continue.md`)

project root/
├── CLAUDE.md · code-style.md · best-practices.md   ← stage 01 (skeletons)
├── tech-stack.md                        ← `_TBD_` skeleton at 01; pinned by the Architect at 02.5 (sourced rationale per choice; unused layers `n/a`)
├── .env.example                         ← tracked, env var NAMES only (Phase A; updated in Phase B); real `.env` is git-ignored
├── .claude/{agents,hooks,settings.json} ← bootstrap Phase A (settings permissions pinned in Phase B)
├── product-map/                         ← bootstrap Phase A (copied from the pipeline repo)
└── reports/                             ← plain-language milestone reports
```

## Invariants (if you only remember five)

1. **Fidelity, not discovery.** Trust the operator's intent; complete it — never challenge or redirect it. (Architecture is the one place directions are offered — how to build, never what to build.)
2. **The elicitation loop and the architecture confirmation are the point.** Never skip Stage 02's assumption surfacing (under-specified briefs are the failure this pipeline fixes) or Stage 02.5's Gate B.
3. **Context, schema, architecture & specs before code.** No `Write`/`Edit` on application code until stages 00–06 are done for the current slice (walking skeleton and throwaway spikes excepted).
4. **Fresh context per stage.** No subagent inherits prior history; it reads a narrow named list.
5. **Reviewers don't edit.** They write verdicts; the Coder patches. Nothing advances on a `block`.

## Read-access lists

Each subagent's read-list lives in its own `agents/[name].md` (`Reads` / `Does not read` /
`Writes` sections). The load-bearing "must not read" rules are backed at runtime by
`hooks/restrict-reads.sh`, keyed on the payload's `agent_type` (the optional
`specs/.pipeline-state/current-stage` marker is only a fallback) — a guardrail on the `Read` tool, not
a hard sandbox (`Grep`/`Glob`/shell reads bypass it). The two Stage-08 reviewers share the `reviewer`
slug in the fallback marker; by `agent_type` they are `code-reviewer` / `security-reviewer`.

Write-side, the hooks are hard gates (they fail closed): application code needs a plan + the active
slice's step-spec (`require-plan.sh`, `require-step-spec.sh`; exemptions match only at the repo root);
subagents cannot write the pipeline's control files — markers, hooks, settings, agents, the
approvals ledger (`restrict-writes.sh`, plus the heuristic `guard-bash.sh`), and the Architect / Stack-Researcher are confined to `specs/architecture/**` (minus `landscape/**`) + root `tech-stack.md` / `specs/architecture/landscape/**` respectively; no command may bypass git
hooks (`no-bypass-hooks.sh`). Details and honest limits: `bootstrap/generate-claude-scaffolding.md`.

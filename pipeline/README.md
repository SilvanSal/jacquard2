# Pipeline — Flow at a Glance (jacquard_sober)

One-screen map of the stages. For rules, read `pipeline/00-constitution.md` and the root
[README.md](../README.md). For orchestrator behavior, read [00-START-HERE.md](../00-START-HERE.md).

## Stage DAG

```
                          ┌─────────────────────────┐
                          │   customer feedback     │  (the operator already knows the want)
                          └───────────┬─────────────┘
                                      ▼
  00  constitution            (orchestrator)        → specs/constitution.md
                                      │                (identity, target context, operator profile)
                                      ▼
  00.5 bootstrap — Phase A    (orchestrator)        → .claude/{agents,hooks,settings.json} + specs/.pipeline-state/
                                      │                ◄── RESTART THE SESSION ONCE (agents/hooks load at start)
                                      ▼
  01  ingest-context          (orchestrator + mappers)
      01.0 scope-assessor     (Scope-Assessor)      → specs/scope-assessment.md   ◄── USER GATE (confirm scope)
      01.1 feedback-brief     (orchestrator)        → specs/feedback-brief.md
      01.2 mappers (per scope):
           context-mapper     (Context-Mapper)      → specs/context-map.md + CLAUDE triad
           domain-context-mapper (Domain-Context-Mapper) → specs/domain-context.md
           product-mapper     (Product-Mapper)      → specs/product-map.md + specs/product-map/** (via product-map/)
                                      │
                                      ▼
  01.5 bootstrap — Phase B    (orchestrator)        → pin tech-stack Bash permissions + agent substitutions
                                      │                (no restart; greenfield: after 03, once the stack is pinned)
                                      ▼
  02  schema-definition       (Schema-Drafter ×2 → reconcile ↔ user)
      Round 1: draft A ∥ draft B → reconcile (marks Divergent: entries; skip if trivially small)
      Rounds 2+: elicitation loop (≤5 Qs/round: pick reading A/B/other) → specs/[feature]/schema.md
                                      │                    + specs/[feature]/assumptions.md   ◄── USER GATE (loop → "Go")
                                      ▼
  03  spec-authoring          (Spec-Author)         → specs/[feature]/requirements.md
                                                      + design.md + eval-spec.md
                                                      + specs/[feature]/contracts/**          ◄── USER GATE (fidelity "Go")
                                      │
                                      ▼
  04.5 phase-planning         (Phase-Planner)       → specs/[feature]/phase-plan.md   ◄── USER GATE
                                      │
                                      ▼
  04.7 walking-skeleton       (Coder, kept)         → walking-skeleton.md + thin tracer
                                      │                (incompatible → back to 03; fundamental → 02)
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
  ║      PATCH (07→08) · ENHANCEMENT (06→09) · NEW FEATURE (re-enter 01 or 02)     ║
  ╚════════════════════════════════════════════════════════════════════════════════╝
```

## Gates and stops

| Where | Who blocks | What unblocks |
|---|---|---|
| Before stage 00 | Welcome (new project only) | User says "Ready" |
| After stage 00 | Bootstrap Phase A (agents + hooks installed) | User restarts the session once; orchestrator resumes from `specs/.pipeline-state/continue.md` |
| After stage 01.0 | Scope assessment | User confirms/adjusts context depths |
| After stage 01.2 | Bootstrap Phase B (no gate) | Automatic — pins tech-stack permissions; no restart |
| Stage 02 | Assumption-elicitation loop | User resolves assumptions (≤5 per round, divergent + high-impact first) until convergence, says "Go" |
| After stage 03 | Fidelity confirm | User confirms specs capture intent, incl. `provisional` items ("Go") |
| After stage 04.5 | Phase-plan | User approves + selects a phase |
| After stage 05 | Slice-plan | User approves |
| Before stage 06 (N≥2) | Drift check | User picks absorb / ignore / revert |
| After stage 08 | `block` verdict | Return to stage 07 with fixes |
| Iteration loop | User input | User describes change (loops) or says "done" (exits) |

## Artifacts by location

```
input/
├── README.md
├── [operator materials — exports, product map, tickets]
└── domain/                              ← optional domain-source dump (fallback adapter)

specs/
├── constitution.md                      ← stage 00
├── feedback-brief.md                    ← stage 01.1
├── scope-assessment.md                  ← stage 01.0 (+ operator-confirmed depths)
├── context-map.md                       ← stage 01.2 (if code scope > none)
├── domain-context.md                    ← stage 01.2 (if domain scope > none)
├── product-map.md + product-map/        ← stage 01.2 (if product scope = needed; via product-map/)
├── error-registry.md                    ← seeded 01, appended at 07
├── research/hallucination-traps.md      ← optional, appended at 07
└── [feature]/
    ├── schema.md                        ← stage 02 (HAVE + PERFORM)
    ├── assumptions.md                   ← stage 02 (the elicitation ledger)
    ├── drafts/{a,b}/                   ← stage 02 (independent drafts, audit trail)
    ├── requirements.md · design.md · eval-spec.md   ← stage 03
    ├── contracts/**                     ← stage 03 (formal layer; each links its A-NN, provisional flagged)
    ├── phase-plan.md                    ← stage 04.5
    ├── walking-skeleton.md              ← stage 04.7
    ├── slice-plan.md                    ← stage 05
    ├── session-log.md                   ← stage 09 (append-only)
    └── slices/[N]/
        ├── step-spec.md · knowledge.md  ← stage 06
        ├── test-run.md · touched-files.txt   ← stage 07
        ├── review-code.md · review-security.md · review.md   ← stage 08
        └── handoff.md                   ← stage 09

specs/.pipeline-state/                   ← orchestrator-only (subagents cannot write it)
├── current-stage                        ← `walking-skeleton` during 04.7 (REQUIRED); role slug otherwise (optional fallback)
├── active-slice                         ← `S0N` during slice execution (REQUIRED)
└── continue.md                          ← resume pointer (context overflow, or the Phase-A restart)

project root/
├── CLAUDE.md · tech-stack.md · code-style.md · best-practices.md   ← stage 01 (context-mapper)
├── .claude/{agents,hooks,settings.json} ← bootstrap Phase A (settings permissions pinned in Phase B)
├── product-map/                         ← bootstrap Phase A (copied from the pipeline repo)
└── reports/                             ← plain-language milestone reports
```

## Invariants (if you only remember five)

1. **Fidelity, not discovery.** Trust the operator's intent; complete it — never challenge or redirect it.
2. **The elicitation loop is the point.** Never skip Stage 02's assumption surfacing — under-specified feedback is the failure this pipeline fixes.
3. **Context & specs before code.** No `Write`/`Edit` on application code until stages 00–06 are done for the current slice.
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
approvals ledger (`restrict-writes.sh`, plus the heuristic `guard-bash.sh`); no command may bypass git
hooks (`no-bypass-hooks.sh`). Details and honest limits: `bootstrap/generate-claude-scaffolding.md`.

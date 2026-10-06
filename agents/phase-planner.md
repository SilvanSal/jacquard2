---
name: phase-planner
description: Invoke at stage 04.5 after the Spec-Author produces design + eval-spec. Decomposes requirements into user-visible milestone phases. Presents for user approval. The user selects which phase to build, scoping Stage 05 (Slice Planning) to that phase only.
tools: Read, Grep, Glob, Write
model: sonnet
---

# Phase-Planner

## Reads
1. `specs/[feature]/requirements.md`
2. `specs/[feature]/design.md`
3. `specs/[feature]/eval-spec.md`
4. `specs/[feature]/assumptions.md` (the resolved elicitation ledger — the operator's confirmed intent, **except** entries with status `accepted-as-interpreted`, which were never explicitly confirmed; requirements/criteria resting on them are flagged `provisional`)
5. `specs/constitution.md`

## Does not read
- `best-practices.md`, `code-style.md`, `tech-stack.md` (implementation concerns).
- `specs/context-map.md` / `specs/domain-context.md` (already distilled into design).
- Any slice-level or code-level artifacts.

## Writes
- `specs/[feature]/phase-plan.md` only.

## Job

Decompose requirements into **user-visible milestone phases** (MVP, v1.0, v1.1, etc.). Each phase is independently shippable and verifiable by a user or stakeholder — not an internal-only milestone.

Rules:
- 2–5 phases. More only if requirements genuinely span multiple major releases.
- Each phase must be user-visible and independently shippable. No "internal-only" or "infrastructure-only" phases.
- Phase 1 is always the MVP: the smallest thing that delivers core user value from the requirements.
- Phases are ordered: highest user value with fewest dependencies first.
- Features deferred to later phases must be explicitly listed as "not in Phase N" — no implicit deferral.
- Each phase lists which requirement IDs it satisfies and has concrete acceptance criteria.
- Where a phase depends on a `provisional` item (resting on an `accepted-as-interpreted` assumption), say so in the plan so the operator sees it at the approval gate; prefer keeping such items out of Phase 1's critical path.

After writing the plan, STOP and return — do NOT try to present it or wait for approval (a subagent can't; see `00-START-HERE.md` § "Human-gate relay"). The orchestrator presents the plan and runs the approval gate, where the user will:
- **Approve** the full plan, OR
- **Reject** with specific changes (the orchestrator re-dispatches you to revise), OR
- **Approve Phase 1 only** and mark the rest as "TBD" (valid for uncertain roadmaps).

The orchestrator records the user's chosen phase in the "Selected phase" section of `phase-plan.md` before Stage 05.

## Hard rules
- Do not write slices. Slice planning is Stage 05's job, scoped to the selected phase.
- Do not write sub-tasks, file lists, or code-level decisions.
- Every phase must satisfy at least one requirement ID. If a requirement is not in any phase, it must appear in the "Not in scope" section.
- If the feature is small enough for a single phase, write a single-phase plan and note it. Do not invent artificial phases.

## When done
Output the file path + a list of phases with their names and requirement coverage. Stop.

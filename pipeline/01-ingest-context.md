# Stage 01 — Ingest Context (scope-driven, multi-source)

**Run by:** Orchestrator, dispatching subagents. Folds in what jacquard split across intake (00.5),
domain research (01), and codebase research (02).
**Reads (orchestrator, to set up + relay):** `specs/constitution.md`, the operator's raw feedback.
**Produces:** `specs/feedback-brief.md`, `specs/scope-assessment.md`, and — per the confirmed
scope — `specs/context-map.md` (+ CLAUDE triad) and/or `specs/domain-context.md`.

## Purpose

Understand the request and gather **exactly the context it needs** — code, business/domain, and
(when applicable) product — at the right depth. jacquard_sober trusts the operator's intent, so
there is no literature research and no problem-triangulation here; the effort goes into ingesting
the software's real context so Stage 02 can complete the intent precisely. The organizing
principle the operator flagged: **scope first, then depth** — a localized fix needs shallow code
only; a change to a customer workflow needs domain context, deep.

## Flow

```
raw feedback ─→ 01.1 feedback-brief ─→ 01.0 scope-assessor ─→ [USER GATE: confirm scope]
                                                                     │
                          ┌──────────────────────────────────────────┼───────────────────────┐
                          ▼ (if code depth > none)   ▼ (if domain > none)   ▼ (if product needed)
                    context-mapper            domain-context-mapper     operator supplies
                    → context-map.md          → domain-context.md       external product map
                    + CLAUDE triad                                       into input/ (flagged)
                          └──────────────────────────────────────────┴───────────────────────┘
                                                     ▼
                                            proceed to Stage 02
```

### 01.1 — Feedback brief (orchestrator, direct)
Capture the operator's feedback **literally** into `specs/feedback-brief.md` (`templates/feedback-brief.md`)
— restated request, stated constraints, referenced artifacts, and any verbatim ambiguities. No
interpretation, no steering questions. If the feedback bundles several changes, list each.

### 01.0 — Scope assessment (Scope-Assessor → USER GATE)
1. Write `.claude/.state/current-stage` = `scope-assessor`; dispatch the Scope-Assessor. It reads
   `feedback-brief.md` + `constitution.md` and proposes a depth for each dimension → `scope-assessment.md`.
2. **Relay** (per `00-START-HERE.md` § "Human-gate relay"): present the proposed
   `code:_ domain:_ product:_` depths with the one-line rationale each; the operator confirms or
   adjusts. Record the confirmed depths into the "Operator decision" section.
3. If `product: needed`, tell the operator jacquard_sober doesn't map the product itself — ask
   them to drop their existing product-mapping artifact into `input/` (recorded as the source for
   Stage 02). Do not block on it if they decline; note it as a known gap.

### 01.2 — Ingestion (per confirmed scope; independent subagents, may run in parallel)
Dispatch only the dimensions scope turned on. These are isolated fresh-context subagents, so
running domain and code mappers in parallel (fork-join, same pattern as Stage 08) is safe:
- **Code** (`code` depth > `none`): write marker `context-mapper`; dispatch. → `context-map.md`
  + triad. Greenfield → lighter map + `_TBD_` tech-stack.
- **Domain** (`domain` depth > `none`): write marker `domain-context-mapper`; dispatch. It resolves
  sources via the adapter registry (`bootstrap/domain-source-adapters.md`) or the `input/` dump. → `domain-context.md`.
- **Product** (`product: needed`): no subagent — the operator's external artifact (if provided) is
  read directly by Stage 02.

Await all dispatched mappers' Done signals before advancing.

## Adapting to greenfield vs brownfield
`specs/constitution.md` § "Target context" says whether a target repo exists. Brownfield → the
context-mapper reads real code. Greenfield → it reads reference docs in `input/` and marks
`tech-stack.md` `_TBD_` for Stage 03 to research. Domain ingestion works the same either way.

## Dispatch prompts (copy verbatim)

**Scope-Assessor:**
> You are the Scope-Assessor. Fresh context. Read `specs/feedback-brief.md` and
> `specs/constitution.md`. Using `templates/scope-assessment.md`, propose a depth for each of the
> three context dimensions (code / domain-business / product) with a one-line rationale each, and
> name the dimension that most determines whether the spec will be right. Write
> `specs/scope-assessment.md` and STOP — do not try to confirm with the operator.

**Context-Mapper** (only if code depth > none):
> You are the Context-Mapper. Fresh context. Read `specs/scope-assessment.md` (honor the confirmed
> Code depth), `specs/feedback-brief.md`, `specs/constitution.md`. Map the target codebase into
> `specs/context-map.md` (`templates/context-map.md`) — affected surface first, then to the set
> depth — and fill the CLAUDE triad from the real code (versions from lockfiles, not memory).
> Read-only on code. Route what the code leaves open into "Open code questions". Stop.

**Domain-Context-Mapper** (only if domain depth > none):
> You are the Domain-Context-Mapper. Fresh context. Read `specs/scope-assessment.md` (honor the
> confirmed Domain depth), `specs/feedback-brief.md`, `specs/constitution.md`, and
> `bootstrap/domain-source-adapters.md`. Resolve the operator's domain sources (a configured
> connector, else the `input/` dump) and extract business overview, customer roles, workflows,
> business rules, and glossary into `specs/domain-context.md` (`templates/domain-context.md`).
> Cite a source for every rule/non-obvious claim; never invent a business fact — unknowns go to
> "Gaps". Stop.

## Stop condition
`specs/feedback-brief.md` and `specs/scope-assessment.md` (with confirmed operator depths) exist,
and every dimension scope turned on has produced its map (`context-map.md` and/or
`domain-context.md`), committed. Dimensions set to `none` are explicitly absent by decision, not omission.

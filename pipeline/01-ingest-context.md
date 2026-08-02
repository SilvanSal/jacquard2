# Stage 01 — Ingest Context (scope-driven, multi-source)

**Run by:** Orchestrator, dispatching subagents. Folds in what jacquard split across intake (00.5),
domain research (01), and codebase research (02).
**Reads (orchestrator, to set up + relay):** `specs/constitution.md`, the operator's raw feedback.
**Produces:** `specs/feedback-brief.md`, `specs/scope-assessment.md`, and — per the confirmed
scope — `specs/context-map.md` (+ CLAUDE triad), `specs/domain-context.md`, and/or
`specs/product-map.md` (+ `specs/product-map/**`).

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
                    context-mapper            domain-context-mapper     product-mapper
                    → context-map.md          → domain-context.md       → product-map.md (+ records)
                    + CLAUDE triad                                       (or normalize input/product/**)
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
3. If `product: needed`, the `product-mapper` will map it in 01.2 using the `product-map/` module.
   If the operator already has a product map from their own tooling, tell them to drop it in
   `input/product/` and the mapper will normalize it instead of crawling from scratch.

### 01.2 — Ingestion (per confirmed scope; fresh-context subagents, partly parallel)
Dispatch only the dimensions scope turned on. Read-isolation is safe under parallel dispatch
because `restrict-reads.sh` keys each read off the **`agent_type`** in the hook payload (the
mapper's own identity, per call) — not off the shared `.claude/.state/current-stage` marker, which
would be last-write-wins and check each mapper against the wrong deny-map. Still write the marker
before each dispatch (fallback for older Claude Code); it just is not the thing that makes the
fan-out correct.

**Dispatch order — one real data dependency:** the **Product-Mapper reads `specs/context-map.md`**
to link mapped pages/components back to real source files, so it must NOT start before the
Context-Mapper has produced it. Therefore:
- **Code** and **Domain** have no dependency on each other → run them in parallel (fork-join, same
  pattern as Stage 08).
- **Product** runs **after** the Context-Mapper returns (when `code` depth > `none`). If `code` is
  `none`, there is no code map to wait for and the Product-Mapper links what source it can.

Dispatch bullets:
- **Code** (`code` depth > `none`): write marker `context-mapper`; dispatch. → `context-map.md`
  + triad. Greenfield → lighter map + `_TBD_` tech-stack.
- **Domain** (`domain` depth > `none`): write marker `domain-context-mapper`; dispatch (parallel
  with Code). It resolves sources via the adapter registry (`bootstrap/domain-source-adapters.md`)
  or the `input/` dump. → `domain-context.md`.
- **Product** (`product: needed`): **after `context-map.md` exists** (or immediately if `code:none`),
  write marker `product-mapper`; dispatch. It maps the product's docs/pages/workflows/patterns via
  the `product-map/` module → `specs/product-map.md` + `specs/product-map/**`, or normalizes an
  operator-provided map from `input/product/**`. Its pattern rules + verification assertions feed
  Stage 03 and end-of-feature UI verification.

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

**Product-Mapper** (only if product depth is `needed`):
> You are the Product-Mapper. Fresh context. Read `specs/scope-assessment.md`, `specs/feedback-brief.md`,
> `specs/constitution.md` § "Target context", `product-map/prompts/mapping_agent_prompt.md`, and the
> `product-map/schemas/**`. If the operator supplied a map in `input/product/**`, normalize it;
> otherwise run the mapping phase in `product-map/README.md`, scoped to the change — crawl the
> relevant docs, match to app routes, and (browser capability permitting, same opt-in as the
> Browser-Verifier) capture the affected pages. Write `specs/product-map.md` + `specs/product-map/**`
> using the schema shapes. Only *propose* new pattern rules (approval is a human act); cite a source
> for each workflow/pattern; capture no PII per `product-map/governance/privacy_and_staleness_policy.yaml`. Stop.

## Stop condition
`specs/feedback-brief.md` and `specs/scope-assessment.md` (with confirmed operator depths) exist,
and every dimension scope turned on has produced its map (`context-map.md`, `domain-context.md`,
and/or `product-map.md`), committed. Dimensions set to `none` are explicitly absent by decision, not omission.

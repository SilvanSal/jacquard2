# Architecture: [Project Name]

_Written by the Architect (Stage 02.5, Phase 3) · Chosen candidate: [name] (`candidates.md`) · Version: [N] · Last amended: [YYYY-MM-DD]_
_Every feature's `design.md` conforms to this file. A feature that needs something not here does **not** decide it locally — it raises it (Stage 02.5 amend mode)._

> No code. Each diagram is Mermaid and is followed by a plain-language paragraph for a non-technical reader. Link, don't copy: drivers → `drivers.md`, rationale → the ADRs, stack versions → `tech-stack.md`.

## 1. System context

```mermaid
%% C4 level 1: the system as one box, its users/roles, and every external system (from the constitution's integration context)
graph TD
    U[User / role] --> S[System]
    S -->|protocol/format| X[External system]
```

[Plain-language paragraph: who uses it, what it talks to, where its boundary is.]

## 2. Components and boundaries

A planned Itinerary view accompanies this architecture at `specs/architecture/views/`. It is a navigable companion to these source-of-truth sections, not a substitute for the Mermaid diagram, component table, deployment plan, ADRs or constraint traceability. Keep its evidence tied to cited lines in this document.

```mermaid
%% Major components grouped in subgraphs; edges labeled with protocol/format
graph TD
    subgraph Backend
        A[Component]
    end
```

[Plain-language paragraph.]

| Component | Responsibility (one phrase) | Owns (data / behavior) | May call | Must NOT |
|---|---|---|---|---|
| | | | | |

## 3. Deployment

```mermaid
%% Where each component runs; environments; network/trust boundaries
graph TD
    subgraph Hosting
        N[Node]
    end
```

[Plain-language paragraph: where it runs, how a change gets live.]

## 4. System-level data model

Core entities, ownership and relationships across components — **not** field-level (features own that; their `design.md` must be consistent with this).

```mermaid
erDiagram
    ENTITY_A ||--o{ ENTITY_B : has
```

| Entity | Owned by component | Source of truth | Lifecycle / retention | Notes (A-NN / schema ref) |
|---|---|---|---|---|

Migration approach: [how schema/data changes ship; versioning; zero-downtime need or none]

## 5. Cross-cutting concerns

| Concern | Decision (link ADR) |
|---|---|
| Authentication / authorization | |
| Error handling (taxonomy, user-facing vs logged, retry policy) | |
| Logging / observability | |
| Configuration and secrets | |
| **Testing and verification strategy** — unit/integration/contract-test layout; how schema §2.3 golden cases run **headless** (separable core, real entry point for the System-Verifier); eval harness for any non-deterministic (LLM) behavior; fixtures | |
| CI / build / run commands (the exact commands the walking skeleton must prove) | |
| Migration / data seeding | |
| **Agent-friendliness conventions** — directory layout, typed module boundaries, one deterministic test command, no generated code outside named dirs | |

## 6. How features plug in

[The extension recipe: where a new feature's code lives, which component owns it, how it registers (routes/jobs/UI), what it may add without an ADR (new tables/endpoints/screens inside an existing component) and what always needs an ADR (new component, datastore, external service, auth mechanism, dependency not in `tech-stack.md`).]

## 7. Constraint traceability

Every relevant rule/constraint from `domain-context.md`, the product brief and the constitution is **incorporated** (where) or **N/A** (why). None is silently dropped.

| Constraint (ID / source § ) | Incorporated / N/A | Where / why |
|---|---|---|
| | | |

| Constitution lock / non-negotiable | Honored by |
|---|---|
| | |

| Driver (D-NN) | How the architecture serves it |
|---|---|
| | |

## 8. Technology summary

| Layer | Choice (pinned version → `tech-stack.md`) | ADR |
|---|---|---|
| | | ADR-001 |

## 9. Deliberately deferred

- [Decision not made now — why it can wait — the trigger that forces it]

## 10. Risks and open items

- [Residual risk — mitigation — owner stage (04.7 skeleton / slice N)]

## 11. Decision log

| ADR | Title | Status |
|---|---|---|
| ADR-001 | Overall architecture | accepted |

## 12. Change log

| Date | Version | Change | ADR |
|---|---|---|---|

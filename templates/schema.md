# Schema: [Feature Name]

_Feature ID: [feature-slug] · Defined: [YYYY-MM-DD]_

> The synthesized output of Stage 02 (Schema Definition), after the assumption-elicitation loop
> converged. The precise, operator-confirmed definition of what the software must **HAVE**
> (structure) and **PERFORM** (behavior), grounded in the ingested code + domain context. The
> `spec-author` (Stage 03) builds the executable triad + formal contracts directly from this —
> so anything left implicit here re-surfaces as a coding-agent guess. Every element that required
> an assumption to pin down links its resolved entry in `assumptions.md` (A-NN); the Stage-03
> contracts/criteria inherit those links, and anything resting on an `accepted-as-interpreted`
> entry is marked `provisional` there.

## 0. Intent (one paragraph)

[What this change delivers and for whom, in the operator's confirmed terms. The single source of
truth the triad must not drift from.]

## 1. HAVE — structural schema

What must exist. Expressed against the real contracts in `context-map.md` (extend, don't
reinvent). The typable parts of this section become formal files under `contracts/` at Stage 03.

### 1.1 Data / entities

| Entity | New or existing | Fields (name: type, constraints) | Invariants | Assump. |
|---|---|---|---|---|
| [name] | new / extends `X` | [field: type — constraint] | [what must always hold] | [A-NN] |

### 1.2 Interfaces / API / CLI surface

| Operation | Shape (input → output) | Auth / preconditions | Errors | Assump. |
|---|---|---|---|---|
| [METHOD /path or command] | [request → response] | [who / what must hold] | [failure cases] | [A-NN] |

### 1.3 Invariants & contracts

Properties that must hold across the change — the machine-checkable "have". Each becomes a
`contract-test` or `schema-check` criterion at Stage 03.

- **INV-1:** [property, stated precisely] — [scope where it must hold] — [A-NN]

## 2. PERFORM — behavioral schema

What the software must do. These become user stories + acceptance criteria + evaluators.

### 2.1 Operations / behaviors

| ID | Behavior (observable) | Trigger | Expected result | Role/workflow (from domain-context) | Assump. |
|---|---|---|---|---|---|
| B-1 | [what it does] | [when] | [outcome] | [role · W-n] | [A-NN] |

### 2.2 Edge cases & failure behavior

| Case | Input / condition | Required behavior | Assump. |
|---|---|---|---|
| [edge] | [condition] | [what must happen] | [A-NN] |

### 2.3 End-to-end golden cases

Real, representative inputs with known-correct outputs — the whole-behavior correctness gate
(checked at end-of-feature by the System-Verifier). Confirmed by the operator (domain expert).
Never derive expected outputs from an implementation.

| ID | Input (or fixture pointer) | Expected output / ground truth | Tolerance | Source of truth | Assump. |
|---|---|---|---|---|---|
| G-01 | [input] | [expected] | [exact / ± / invariant] | [expert / rule B-id / reference] | [A-NN] |

## 3. Non-functional expectations

Only those the change actually implicates (each ideally traceable to an assumption or a stated
constraint).

- **Performance:** [target + how measured] — [A-NN]
- **Security:** [trust boundaries, authz, data handling] — [A-NN]
- **Accessibility / i18n / other:** [if applicable]

## 4. Explicit non-scope

What this change deliberately does NOT do (operator-confirmed — prevents scope creep in the triad).

- [out of scope]

## 5. Carried into spec authoring

- **Contracts to formalize (Stage 03 → `contracts/`):** [list the HAVE elements that get a formal file]
- **Highest-impact confirmed assumptions the design must honor:** [A-NN references]
- **Accepted-as-interpreted (never explicitly confirmed — dependents become `provisional`):** [A-NN references, or none]
- **Domain constraints the design must respect:** [business-rule refs from `domain-context.md`]

## Go gate

- **Feature slug:** `[feature-slug]`
- **Assumption loop converged:** ≥1 answered round and no `impact: high` assumption left `unconfirmed` (see `assumptions.md`)
- **Operator "Go":** received on [YYYY-MM-DD]

## Links

- Assumptions ledger: `specs/[feature]/assumptions.md` (independent drafts: `specs/[feature]/drafts/{a,b}/`)
- Code context: `specs/context-map.md` · Domain context: `specs/domain-context.md`
- Downstream: `specs/[feature]/{requirements,design,eval-spec}.md` + `specs/[feature]/contracts/`

# Scope Assessment

_Run: [YYYY-MM-DD] · Feedback: [one-line summary of the request]_

> Produced by the `scope-assessor` at Stage 01.0, **before** any ingestion. It proposes which
> context dimensions this run needs and how deep to read each, so the pipeline gathers exactly
> the context the change requires — no more, no less. The operator confirms or adjusts before
> ingestion runs (the light gate). Depth is a cost/quality dial, not a quality ceiling: under-scope
> and the schema misses constraints; over-scope and the run burns tokens on irrelevant context.

## Request in scope

[2–4 sentences: what the operator is asking for, restated from the feedback. If the request
bundles several changes, list them — scope may differ per change.]

## Proposed context dimensions

Depth scale per dimension: `none` (skip) · `shallow` (targeted read of the directly-affected
surface) · `deep` (thorough map of the surrounding structure and its constraints).

| Dimension | Proposed depth | Why this depth | Source |
|---|---|---|---|
| **Code** — the codebase the change lands in | none / shallow / deep | [what in the request drives this] | [repo path, or "greenfield → reference docs"] |
| **Domain / business** — business, customer roles, workflows, rules | none / shallow / deep | [does the change touch a customer-facing workflow or business rule?] | [Notion / Confluence / Docs adapter, or `input/` dump] |
| **Product / functionality** — how the SaaS product actually works | none / needed | [does understanding the change require knowing existing product flows?] | `product-mapper` (built-in, via `product-map/`) — or an operator-provided map in `input/product/`; see below |

> **Product dimension.** When `product` is `needed`, the `product-mapper` maps it via the
> `product-map/` module (UX Intelligence Map schemas) → `specs/product-map.md`. If the operator
> already has a product map from their own tooling, they drop it in `input/product/` and the mapper
> normalizes it instead of crawling. Deep browser capture uses the same opt-in browser capability
> as the Browser-Verifier; without it, the mapper works from docs + any provided map.

## Rationale summary

[3–5 sentences the operator reads to sanity-check the scope: the shape of the change, the
riskiest unknown, and the one dimension that most determines whether the spec is right.]

## Operator decision

- **Confirmed depths:** Code: `___` · Domain: `___` · Product: `___`
- **Adjustments / notes:** [operator's verbatim changes, or "confirmed as proposed"]
- **Product artifact provided:** [path in `input/`, or "n/a"]
- **Confirmed on:** [YYYY-MM-DD]

## Links

- Feedback brief: `specs/feedback-brief.md`
- Downstream ingestion outputs: `specs/context-map.md`, `specs/domain-context.md`

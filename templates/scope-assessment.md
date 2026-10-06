# Scope Assessment

_Run: [YYYY-MM-DD] · Product: [one-line summary of what is to be built]_

> Produced by the `scope-assessor` at Stage 01.0, **before** any ingestion. It proposes which
> context dimensions this run needs and how deep to read each, so the pipeline gathers exactly
> the context the product requires — no more, no less. The operator confirms or adjusts before
> ingestion runs (the light gate). Depth is a cost/quality dial, not a quality ceiling: under-scope
> and the schema misses constraints; over-scope and the run burns tokens on irrelevant context.
> Greenfield: there is no target codebase to map, so the Code and Product dimensions cover only
> what the operator points at in `input/` (existing assets/APIs to use, a reference product to emulate).

## Product in scope

[2–4 sentences: what the operator wants to build, restated from the product brief. If the brief
bundles several independent products/features, list them — scope may differ per item.]

## Proposed context dimensions

Depth scale — **Code:** `none` · `reference`. **Domain:** `none` · `shallow` · `deep`.
**Product:** `none` · `reference-product`.

| Dimension | Proposed depth | Why this depth | Source |
|---|---|---|---|
| **Code** — existing assets the product must use (libraries, APIs, specs, data files, an existing codebase to build against) | none / reference | [does the product have to integrate with or reuse something that already exists in `input/`?] | [`input/` paths, or "none — truly from scratch"] |
| **Domain / business** — business, user roles, workflows, rules | none / shallow / deep | [does correctness depend on knowing the business/field rather than on general software knowledge?] | [Notion / Confluence / Docs adapter, or `input/` dump] |
| **Product / functionality** — an existing product whose workflows the new one should emulate | none / reference-product | [did the operator name a product to model it on, whose flows must be understood to specify this one?] | `product-mapper` (built-in, via `product-map/`) — or an operator-provided map in `input/product/`; see below |

> **Product dimension.** When `product` is `reference-product`, the `product-mapper` maps that
> reference product via the `product-map/` module (UX Intelligence Map schemas) →
> `specs/product-map.md`. If the operator already has a product map from their own tooling, they drop
> it in `input/product/` and the mapper normalizes it instead of crawling. Deep browser capture uses
> the same opt-in browser capability as the Browser-Verifier; without it, the mapper works from docs +
> any provided map.

## Rationale summary

[3–5 sentences the operator reads to sanity-check the scope: the shape of the product, the
riskiest unknown, and the one dimension that most determines whether the spec is right.]

## Operator decision

- **Confirmed depths:** Code: `___` · Domain: `___` · Product: `___`
- **Adjustments / notes:** [operator's verbatim changes, or "confirmed as proposed"]
- **Product artifact provided:** [path in `input/`, or "n/a"]
- **Confirmed on:** [YYYY-MM-DD]

## Links

- Product brief: `specs/product-brief.md`
- Downstream ingestion outputs: `specs/context-map.md`, `specs/domain-context.md`, `specs/product-map.md`

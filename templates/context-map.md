# Context Map — Code

_Run: [YYYY-MM-DD] · Sources: [`input/` paths mapped] · Depth: reference_

> Produced by the `context-mapper` at Stage 01.2, **only** when scope set Code to `reference`.
> Greenfield: there is no target codebase. This is the structured map of the **existing assets the
> new product must use or interoperate with** — reference docs, API specs, schemas, data files, a
> library or codebase snapshot in `input/` — with their real contracts and constraints, so Stage 02
> derives a schema grounded in what already exists. Mark unknowns `_TBD_`; the tech stack is NOT
> chosen here (Stage 02.5 does that).

## Overview

[2–4 sentences: what the existing assets are (API / library / dataset / spec / legacy system), their
entry points, and how the new product is meant to use them.]

## Assets the product uses

| Asset | Source (`input/…` / URL) | Responsibility | How the new product uses it |
|---|---|---|---|
| [asset] | `input/…` | [one phrase] | [consume / extend / replace / emulate] |

## Data models / entities

| Entity | Defined in | Key fields | Invariants / constraints |
|---|---|---|---|
| [name] | `path` | [fields] | [what must always hold] |

## Public interfaces & contracts

The existing contracts the new product must honor or consume — the "have" surface Stage 02 builds on.

- **API / CLI surface:** [endpoints or commands, request/response shapes, auth model] — `path`
- **Internal interfaces / types:** [key interfaces, signatures the new product plugs into] — `path`
- **Events / messages / schemas:** [queues, payloads, JSON/proto schemas] — `path`

## Conventions & idioms

[Conventions the reference assets impose (naming, formats, error handling, auth) that new code must
match when it talks to them. Point at exemplar files/pages.]

## Extension points

[Where the new product attaches to the existing assets — APIs, plugin points, import/export
formats, config.]

## Constraints the product must respect

- [invariant / backward-compat requirement / performance budget / security boundary]
- [dependency or version pin that limits options]

## Integration context

[Upstream sources, downstream consumers, external systems, data formats the product interacts
with.]

## Open code questions

Things the reference material alone doesn't settle — routed into the Stage 02 assumptions ledger.

- [question, and why the reference material doesn't answer it]

## Links

- Scope assessment: `specs/scope-assessment.md`
- Triad (written alongside this map): `tech-stack.md` (`_TBD — pinned at Stage 02.5 by the Architect_`), `code-style.md`, `best-practices.md`

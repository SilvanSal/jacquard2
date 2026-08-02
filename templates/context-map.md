# Context Map — Code

_Run: [YYYY-MM-DD] · Target: [repo path, or "greenfield"] · Depth: shallow / deep_

> Produced by the `context-mapper` at Stage 01.2. The structured map of the **software the
> change lands in** — its real contracts, conventions, and constraints — so Stage 02 can derive
> a schema grounded in what already exists, not invented from scratch. Read at the depth the
> scope assessment set. Greenfield: fill from reference docs + intended contracts and mark the
> unknowns `_TBD_`.

## System overview

[2–4 sentences: what the software is, its entry points (CLI / API / UI / library / job), and
where the requested change sits within it.]

## Directly-affected surface

The modules/files the change most likely touches, from the feedback. This is the `shallow`-depth
core; `deep` adds the surrounding structure below.

| Area | Path(s) | Responsibility | How the change touches it |
|---|---|---|---|
| [area] | `path/…` | [one phrase] | [create / modify / extend] |

## Data models / entities

| Entity | Defined in | Key fields | Invariants / constraints |
|---|---|---|---|
| [name] | `path` | [fields] | [what must always hold] |

## Public interfaces & contracts

The existing contracts the change must honor or extend — the "have" surface Stage 02 builds on.

- **API / CLI surface:** [endpoints or commands, request/response shapes, auth model] — `path`
- **Internal interfaces / types:** [key interfaces, signatures the change plugs into] — `path`
- **Events / messages / schemas:** [queues, payloads, JSON/proto schemas] — `path`

## Conventions & idioms

[How this codebase does things — naming, error handling, layering, test style — so generated
code reads like the surrounding code. Point at exemplar files.]

## Extension points

[Where new behavior is meant to attach — plugin registries, hook points, service interfaces,
config. If the change should extend rather than modify, name the seam.]

## Constraints the change must respect

- [invariant / backward-compat requirement / performance budget / security boundary]
- [dependency or version pin that limits options]

## Integration context

[Upstream sources, downstream consumers, external systems, data formats the change interacts
with.]

## Open code questions

Things the code alone doesn't settle — routed into the Stage 02 assumptions ledger.

- [question, and why the code doesn't answer it]

## Links

- Scope assessment: `specs/scope-assessment.md`
- Triad (written alongside this map): `tech-stack.md`, `code-style.md`, `best-practices.md`

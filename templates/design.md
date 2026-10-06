# Design: [Feature Name]

_Feature ID: [feature-slug] · Created: [YYYY-MM-DD]_

> **Provenance:** a design element (entity, endpoint, flow) that rests on an assumptions-ledger entry cites its `A-NN`; if that entry is `accepted-as-interpreted` (never explicitly confirmed), mark the element `provisional` — it is listed at the Stage-03 fidelity gate.
>
> **This design lives inside the system architecture** (`specs/architecture/architecture.md` + ADRs, decided at Stage 02.5). It references them instead of re-deciding them: components, stack, hosting, auth, cross-cutting concerns and the feature-plug-in recipe are inherited. **A needed deviation is never decided here** — stop and write `specs/[feature]/architecture-deviation.md` (Stage 02.5 amend mode).

## Architecture conformance

| Architecture component (from `architecture.md` § 2) | Role in this feature |
|---|---|
| [component] | [what this feature adds/uses there] |

- **ADRs relied on:** [ADR-NNN, …]
- **Plug-in recipe followed:** `architecture.md` § 6 — [where this feature's code lives; what it registers]
- **Deviations:** none _(if any: STOP — raise via `architecture-deviation.md`; do not proceed)_

## Approach

_Approach:_ [2–4 sentences + one-line rationale: how this feature realizes `schema.md` most directly **within** the architecture above.]

<details><summary>Feature-internal fork (optional — only for a real fork INSIDE one component)</summary>

Use only when two genuinely different ways to build a piece of this feature remain after the schema **and** both fit the architecture (same stack, same components, same boundaries). Never to re-open a system-level decision (stack, datastore, hosting, auth, component boundaries — those are ADRs; raise them instead).

### Option 1: [Name]
**Description:** [2 sentences] · **Tradeoffs:** [key dimensions that matter here] · **Verdict:** Selected / Rejected — [one-sentence reason]

### Option 2: [Name]
**Description:** [2 sentences] · **Tradeoffs:** [..] · **Verdict:** Selected / Rejected — [one-sentence reason]

</details>

---

## Feature view

```mermaid
%% ONLY the components this feature touches (names exactly as in architecture.md), plus the
%% feature's own new modules inside them. Label edges with protocol/format.
graph TD
    A[Existing component] -->|format| B[New module in component]
```

[1 paragraph narrating the diagram for a non-technical reader: what the boxes are, what the arrows mean, where data enters and leaves.]

```mermaid
%% Data-flow for the 1-2 most complex user actions of THIS feature.
sequenceDiagram
    participant User
    participant UI
    participant API
    participant DB
    User->>UI: [action]
    UI->>API: [call]
    API->>DB: [query]
    DB-->>API: [result]
    API-->>UI: [response]
```

[1 paragraph explaining the sequence to a non-technical reader.]

## Technology used

Only pinned entries from `tech-stack.md` — name the ones this feature uses. **No new technology here.** A needed library/service not in `tech-stack.md` is an architecture deviation (raise it), not a design choice.

| Concern | Used (from tech-stack.md) | Why this feature needs it |
|---|---|---|
| | | |

## Data model (feature level)

Consistent with the system-level data model in `architecture.md` § 4 (entity ownership); this section adds fields and constraints.

### Entity: [Name] _(owned by: [component])_

| Field | Type | Constraints | Notes |
|---|---|---|---|
| id | | PK, NOT NULL | |
| | | | |

Relationships:
- [Entity] has many [Entity] via [column]

Migration path (per `architecture.md` § 4 migration approach):
- [If existing schema, how this ships without downtime]

## API surface

### [METHOD] [/path]

**Purpose:** [one sentence]
**Auth:** [per the architecture's auth decision — required / none / specific role]
**Request:**
```
{ ... }
```
**Response (200):**
```
{ ... }
```
**Errors:** [4xx/5xx cases, using the architecture's error conventions]

## Key sequence flows

### [User action name]

```
1. User clicks X in UI
2. UI sends [METHOD] [/path] with [payload]
3. API validates [...]
4. API writes [...]
5. API returns [...]
6. UI renders [...]
```

## Open questions deferred to Slice-Planner

- [Any implementation detail not decided here because it depends on slice order]

## Links

- System architecture: `specs/architecture/architecture.md` · ADRs: `specs/architecture/adr/` · Stack: `tech-stack.md`
- Schema + ledger: `specs/[feature]/schema.md` · `specs/[feature]/assumptions.md`
- Requirements: `specs/[feature]/requirements.md`
- Eval spec: `specs/[feature]/eval-spec.md`
- Slice plan: `specs/[feature]/slice-plan.md`

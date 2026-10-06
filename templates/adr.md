# ADR-[NNN]: [Short title of the decision]

_Status: proposed / accepted / deprecated / superseded by ADR-[MMM] · Date: [YYYY-MM-DD] · File: `specs/architecture/adr/ADR-[NNN]-[slug].md`_
_Decision source: operator choice (Gate B) / accepted-recommendation / forced by constitution lock / architect decision within the chosen architecture (operator informed)_

> One ADR per significant decision: hard or costly to reverse, affects more than one feature, or a
> non-obvious pick among real options. Always one for the overall architecture (ADR-001), each major
> stack layer, data storage, auth, deployment target, testing/eval approach. **Never edit an accepted
> ADR to change the decision** — write a new ADR that supersedes it and set the old one's status.

## Context and problem

[2–5 sentences: the situation and the question this decision answers. Cite schema/assumption IDs (A-NN) or domain constraints that force it.]

## Decision drivers

- [D-NN / hard constraint — one line each, only those that matter for THIS decision]

## Considered options

1. **[Option 1 — chosen]** — [one-line description]
   - Good: [..] — evidence: [landscape ref / URL + date]
   - Bad: [..]
2. **[Option 2 — rejected]** — [..]
   - Good: [..] · Bad: [..] — evidence: [..]
3. **[Option 3 — rejected]** — [..]

## Decision

Chosen: **[Option 1]**, because [justification tied to the drivers]. [Why each rejected option lost, one clause each.]

## Consequences

- **Good:** [..]
- **Bad / accepted trade-offs:** [..]
- **Follow-ups / what this constrains:** [e.g. "features must not add a second datastore without a superseding ADR"]
- **How we will know it works:** [e.g. "walking skeleton connects end-to-end", "spike result in candidates.md"]

## Supersedes / Superseded by

- **Supersedes:** ADR-[NNN] / none
- **Superseded by:** ADR-[MMM] / none

## Links

- Candidates: `specs/architecture/candidates.md` § [Candidate X / AM-NN]
- Landscape: `specs/architecture/landscape/[layer].md` (#[option])
- Architecture: `specs/architecture/architecture.md` § [section]
- Related ADRs: [..]

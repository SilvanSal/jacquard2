# Architecture Drivers: [Project Name]

_Written by the Architect (Stage 02.5, Phase 1) · Created: [YYYY-MM-DD] · Gate A: skipped (nothing uncertain) / open / closed — [date]_

> **Keep this short (≈5–8 lines).** Only what changes which architecture wins. The Architect infers every
> line from the constitution, product brief, schema and assumptions — the operator is not asked to supply
> it. Not drivers (do not list): cost, build effort, speed to ship, who maintains it, generic "quality" wishes.
> The Architect's objective is the **best** architecture for what the product must do and be — not the
> cheapest or simplest. A hard budget **lock** in the constitution is the only cost item: record it under D-06
> as a constraint (pass/fail), never as a criterion.
> **AI-agent suitability** (stable, well-documented, strongly-typed, widely-used tech; no bleeding-edge
> APIs unless a driver demands it) is a standing *internal* criterion of the matrix — never a question.
> `locked`/hard lines are pass/fail (a violating candidate is disqualified); ranked lines become matrix weights.
> **Status:** `locked` (constitution, literal) · `stated` (brief/schema, cite) · `inferred` (shown for correction) ·
> `asked` (see Q-NN) → `answered` · `accepted-recommendation` · `custom`.

## Blockers (only if Phase 1 cannot proceed)

- _[constitution lock contradicts the schema / an element cannot be realized under any architecture — with evidence. Empty = none.]_

## Drivers

| ID | Driver | Value | Source | Status |
|---|---|---|---|---|
| D-01 | **Top priority** (e.g. correctness of results) | | | inferred |
| D-02 | Priority 2 | | | inferred |
| D-03 | Priority 3 (optional) | | | inferred |
| D-04 | Scale / load (users, data volume) | | | inferred |
| D-05 | Platform — where it runs / delivery shape (web, mobile, desktop, CLI, API, batch; local vs hosted) | | | |
| D-06 | Hard integrations / constitution locks | | | locked |
| D-07 | Compliance / data residency — only if any | | | |
| D-08 | Non-goals (what we will NOT optimize for) | | | |

_Delete rows that do not apply. Cite the source (constitution § / brief / A-NN). A driver resting on an
`accepted-as-interpreted` assumption is marked `provisional`._

## Questions (Gate A) — 0 to 3

> Ask **only** where the answer would change which candidate wins and the inputs cannot settle it. Never
> about features/UX (that is the schema), never about cost or maintainers. Plain language in the
> operator's vocabulary; options A/B/C(/D); **exactly one `(recommended)` + one-line reason**; others by
> outcome. If no question qualifies: write "none" — Gate A is skipped and these drivers are shown to the
> operator inside the candidates summary at Gate B.

### Q-01 — [short title] _(drives: D-NN; would change the pick between: [candidates/options])_
- **Context:** [1–2 sentences, plain language]
- **A (recommended) —** [option]. _Why:_ [one line]
- **B —** [option]. _Outcome:_ [one line]
- **C —** [option]. _Outcome:_ [one line]
- **Status:** unanswered
- **Answer:** _[verbatim; blank until answered. Shortcut ⇒ write the recommended option and set Status: accepted-recommendation]_

### Q-02 — [title]
- **Context:**
- **A (recommended) —** … _Why:_
- **B —** … _Outcome:_
- **Status:** unanswered
- **Answer:** _______

## Resolved values (Architect fills at the start of Phase 2, after Gate A)

[`D-04: ~50 users, single site — answered (Q-01 = A)`. Questions above stay as the audit trail.]

## Change log (amend mode)

| Date | Change | Reason | Related ADR |
|---|---|---|---|

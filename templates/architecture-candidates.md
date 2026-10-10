# Architecture Candidates: [Project Name]

_Written by the Architect (Stage 02.5, Phase 2) · Created: [YYYY-MM-DD] · Gate B: open / closed — [date]_
_Operator technical profile: [non-technical / some-scripting / developer] — the "In plain words" fields are written in that vocabulary and are what the orchestrator relays._

> **What this is.** ≥3 (max 4) **genuinely different, serious contenders for "best"** — each one you would
> recommend under some plausible reading of the drivers; never a cheap/medium/expensive ladder or a strawman —
> a small weighted matrix, and **one firm best-fit recommendation** for the operator to confirm. Objective:
> the architecture that best realizes what the product must do and be (fitness to schema HAVE/PERFORM,
> correctness/robustness, required quality attributes, evolvability, AI-agent buildability) — **not** the
> cheapest, simplest or fastest. Candidates differ on **at least two** of:
> system shape (monolith / modular monolith / services / serverless / local-first), where it runs and who
> operates it (self-run / managed / platform / user's machine), primary data approach, primary
> language-runtime family — never three variants of one default. Every candidate satisfies every hard
> driver (a violator is replaced, not down-scored).
> Stack claims cite `landscape/<layer>.md` (with option) or a URL + date.

## Drivers in play (shown to the operator at Gate B — plain language)

[Copy the resolved drivers from `drivers.md` as 3–6 short lines: "What I optimized for: …; Where it runs: …; Hard limits: …; Not optimizing for: …". Mark each `inferred` / `answered` so the operator can correct.]

## Candidates

After this document is complete, provide one **planned** Itinerary C4 view for each serious candidate as separate JSON files under `specs/architecture/views/`. These are optional explanatory companions to the detailed candidate sections below and their Mermaid sketches. The Gate B recommendation and operator decision remain here and in the decision record.

### Candidate A: [Name] — (recommended) / not recommended

- **In plain words (≤4 sentences, no jargon; what it is, what you get, what it's like to live with):** [...]
- **At a glance:** Good at: [..] · Weaker at: [..] · Main risk: [..] · Lock-in / how hard to change later: [..]
  _(no cost / effort line: not a criterion; a hard budget lock only disqualifies)_
- **Technical summary:** [component sketch below + stack per layer]
- **Distinctness:** [how it differs from the other candidates — which of the ≥2 axes]

```mermaid
%% component sketch: major components, data flow, external systems; edges labeled with protocol/format
graph TD
    A[Component] -->|format| B[Component]
```

| Layer | Choice (version) | Evidence |
|---|---|---|
| language-runtime | | `landscape/language-runtime.md#[option]` |
| data-store | | |

- **How it serves each driver:** D-01 [..] · D-02 [..] · D-05 [..]
- **Risks / unknowns:** [list; mark the single highest-risk unknown **(spike candidate)** if it is one]
- **Sub-choice if this candidate is picked (optional, max 1):** [question, options, one `(recommended)` + why — asked at Gate B only if this candidate is chosen]

### Candidate B: [Name]
_(same structure)_

### Candidate C: [Name]
_(same structure)_

## Weighted decision matrix (3–5 criteria)

Criteria: **fitness to the schema's HAVE/PERFORM** (always; includes correctness/robustness) · the product's **required quality attributes** (1–2, from `drivers.md`) · **long-term evolvability** · **AI-agent suitability** (always; internal, never asked about). **No cost, effort or time-to-ship criterion** — a hard budget lock in the constitution is a constraint that disqualifies, not a score. Weight 1–5 (top priority = 5). Score 1–5 per cell; **every score cites evidence** (`L:` landscape ref, URL, or `reasoning:` with the premise). A cell without evidence is `~` and listed under Unknowns.

| Criterion | Weight | A | B | C | Evidence (A / B / C) |
|---|---|---|---|---|---|
| Fitness to schema HAVE/PERFORM (+ correctness/robustness) | 5 | 4 | 3 | 5 | [L:… / L:… / URL] |
| [required quality attribute, D-NN] | 4 | | | | |
| Long-term evolvability | 3 | | | | |
| AI-agent suitability | 3 | | | | |
| **Weighted total** | | | | | |

- **Reading the totals:** differences ≤10% are a tie — break it on fit to PERFORM/HAVE and evolvability, never on convenience.
- **Unknowns / unscored cells (`~`):** [..]

## Recommendation

**Recommended: [Candidate X] — this is the best fit because** [firm rationale tied to the weighted drivers and the schema; no hedging; if the highest total is not the recommendation, say so and why].

**Why the others lose:** B — [one line]; C — [one line]. **Would change the pick only if:** [at most one concrete, checkable fact].

## Spike

- **Spike warranted:** yes / no
- **Question (exactly one — the top unknown of the recommended candidate):** [e.g. "Can [library X] at version Y parse [file format Z] from schema §1 under [constraint]?"]
- **Why a spike (can't be settled by docs; failure would change the pick; testable in a throwaway):** [..]
- **Pass criterion / fail signal:** [..]
- **Time-box:** [stop at the first definitive answer; no feature code]

## Operator decision record (the orchestrator fills this at Gate B)

- **Chosen candidate:** [A / B / C / "something else": verbatim]
- **Status:** answered · accepted-recommendation · custom
- **Sub-choice (if asked):** [answer · status]
- **Operator's words (verbatim):** _______
- **Date:** [YYYY-MM-DD]

## Spike result (the orchestrator appends the Coder's result verbatim)

- **Verdict:** resolved-ok / resolved-fails / inconclusive · **Evidence:** [command/output summary] · **Date:** 
- _(fails / inconclusive → return to Phase 2 with this as a finding)_

## Findings from build / earlier rounds (append-only; the orchestrator adds walking-skeleton or spike findings here)

| Date | Source (spike / 04.7 skeleton / Stage 03 deviation) | Finding | Implicated layer / ADR | Effect |
|---|---|---|---|---|

## Amendments (amend mode; append-only — one block per change)

### AM-01 — [decision being changed] _(requested by: [iteration-loop request / Stage-03 deviation] · date)_
- **Options (≥2 genuinely different serious contenders; ≥3 where they exist):** [..] · **Recommended (best fit because …):** [..] · **Why the others lose:** [..]
- **Operator decision:** [verbatim · status] · **Resulting ADR:** ADR-NNN (supersedes ADR-MMM)

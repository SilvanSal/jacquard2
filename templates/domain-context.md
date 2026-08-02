# Context Map — Domain / Business

_Run: [YYYY-MM-DD] · Depth: shallow / deep · Sources: [Notion / Confluence / Docs / `input/` dump]_

> Produced by the `domain-context-mapper` at Stage 01.2. The structured extraction of **what the
> business is, who the customers are, and how their work flows** — the knowledge the code does
> not contain and that a customer feedback is almost always written against implicitly. Usually
> this already exists but is scattered (e.g. across many Notion pages); this artifact consolidates
> it into one structured, sourced map. Every non-obvious claim cites its source page so it can be
> re-checked. Read at the depth the scope assessment set.

## Sources ingested

| Source | Adapter / location | Pages / docs read | Coverage note |
|---|---|---|---|
| [Notion workspace] | [connector / `input/…`] | [count or list] | [complete / partial / stale?] |

> If a needed area of knowledge was NOT found in any source, say so under "Gaps" below rather
> than inventing it — a confidently-wrong business fact is worse than a flagged gap.

## Business overview

[3–6 sentences: what the business does, its product, how it makes money, the market it serves.
Enough that a fresh coding agent understands the *purpose* the change serves.]

## Customer roles / personas

The distinct kinds of user, and what each is trying to accomplish. These drive whose workflow
the change affects.

| Role | Who they are | Primary goals | Key pain points |
|---|---|---|---|
| [role] | [description] | [what they want to achieve] | [what frustrates them] |

## Workflows

The end-to-end processes customers actually run. Name the ones the change touches; summarize the
rest. A workflow is a sequence of steps a role performs to reach an outcome.

### W1: [workflow name] — role: [role]

1. [step] → 2. [step] → 3. [outcome]
- **Trigger:** [what starts it]
- **Success outcome:** [what "done" looks like for the customer]
- **Where the requested change lands in this workflow:** [step N, or "new step between 2 and 3"]

### W2: [workflow name]

[…]

## Business rules & policies

Domain rules that constrain behavior — the things that must be true for the business to be
correct, independent of any code. These often become invariants or golden cases in the schema.

| Rule | Statement | Source | Consequence if violated |
|---|---|---|---|
| [id] | [the rule, precisely] | [page] | [business impact] |

## Glossary / ubiquitous language

The domain terms the feedback and specs must use consistently. Mismatched vocabulary between
customer, operator, and code is a top source of the wrong thing getting built.

| Term | Meaning in this business | Notes / synonyms |
|---|---|---|

## Gaps

Knowledge the change plausibly needs that the sources did NOT provide — routed into the Stage 02
assumptions ledger (the operator, as domain expert, fills them there).

- [missing knowledge, and why the change likely needs it]

## Links

- Scope assessment: `specs/scope-assessment.md`
- Feedback brief: `specs/feedback-brief.md`
- Source adapters: `bootstrap/domain-source-adapters.md`

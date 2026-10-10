# Stage 03 — Spec Authoring (triad + formal contracts)

**Run by:** `spec-author` subagent (fresh context; Write for the triad and `contracts/`; `WebSearch`/`WebFetch`
only to verify a contract format or a pinned library's documented behavior — never to choose or change technology).
Designs the feature **inside** the system architecture decided at Stage 02.5.
**Reads:** `specs/[feature]/schema.md`, `specs/[feature]/assumptions.md`, `specs/architecture/architecture.md`
+ `specs/architecture/adr/*`, `tech-stack.md` (pinned by 02.5), `specs/context-map.md`,
`specs/domain-context.md`, `specs/product-map.md` (if mapped), `specs/constitution.md`.
**Produces:** `specs/[feature]/requirements.md`, `design.md`, `eval-spec.md`, and
`specs/[feature]/contracts/**` (or, on a needed deviation, only `specs/[feature]/architecture-deviation.md`).

**Precondition (orchestrator checks before dispatch):** `specs/architecture/architecture.md` exists and
`tech-stack.md` is not `_TBD_`. If not, Stage 02.5 was skipped — **stop and report**; do not let the
Spec-Author research or pin a stack.

## Purpose

Turn the operator-confirmed schema into the **executable specs coding agents consume** — the same
three reader-specific artifacts jacquard's Stage 04 produces (so every downstream stage works
unchanged), **plus** the formal `contracts/` layer that makes the schema's typable "have"
machine-checkable. This is "deriving very detailed specs for coding agents": the schema is settled;
this stage makes it precise and gate-able, it does not re-decide it.

## Feature design conforms to the system architecture

The schema is operator-confirmed (Stage 02) and the **system architecture** is operator-chosen (Stage 02.5).
This stage designs one feature inside both:
- **Conform, don't re-decide.** The feature's components, stack, hosting, auth, error/logging/config conventions and
  plug-in recipe come from `architecture.md` + ADRs; `design.md` references them (its "Architecture conformance"
  block) instead of re-describing or re-choosing them.
- **A needed deviation is raised, never decided locally.** If the feature cannot be designed within the
  architecture (new component, datastore, external service, auth mechanism, a dependency not in `tech-stack.md`,
  a contradicted ADR), STOP: write `specs/[feature]/architecture-deviation.md` (what is needed, which
  `architecture.md` section/ADR blocks it, why, the smallest change you see) and return. The orchestrator runs
  Stage 02.5 **amend mode**, then re-dispatches you.
- **No technology research or pinning here.** The Architect owns `tech-stack.md`.
- **No steering Q&A.** The only questions allowed are narrow **fidelity** clarifications where the schema is
  ambiguous — routed back through Stage 02's ledger/relay (a new `A-NN`: readings A/B + example + justified
  impact). A feature-internal fork (two ways to build one piece *inside* one component, same stack) may be
  recorded in `design.md`'s optional block with a one-line choice; it never touches system-level decisions.

Reader-specific triad, named tests (not bodies), golden cases, regression + security criteria carry over unchanged.

## The four outputs

- **`requirements.md`** (`templates/requirements.md`) — user stories + testable acceptance criteria
  (PERFORM facet, human sign-off).
- **`design.md`** (`templates/design.md`) — architecture-conformance block, feature view, data model,
  API/CLI surface, sequence flows (HAVE facet), Mermaid + plain-language paragraphs. Link the system
  architecture/ADRs and existing contracts from `context-map.md`; do not re-describe them. The
  feature-internal fork block is optional (see above).
- **`eval-spec.md`** (`templates/eval-spec.md`) — per-criterion evaluator + threshold + named test
  signature; regression criteria; golden cases carried from `schema.md` §2.3; security checks.
  **Contract-bound criteria use `schema-check` or the new `contract-test` evaluator and name the
  contract file they gate.**
- **`contracts/`** (`templates/contracts/README.md`) — one real contract file per typable HAVE
  element in `schema.md` §1 (JSON Schema / OpenAPI / CLI / types / invariants). Empty is allowed
  only when the change has no typable surface (say why in `design.md`).

## Formal contracts → red/green

The `contracts/` files are gates, not documentation: each is referenced by ≥1 `eval-spec.md`
criterion, and Stage 07's TDD produces a `contract-test` (or `schema-check`) per contract-bound
criterion — RED = the implementation violates the contract, GREEN = it conforms. Stage 08's
existing "every named test/eval exists in the diff" check absorbs contract-tests with no new gate.

## Provenance — every contract and criterion traces to the ledger
- **Every contract file and every `eval-spec.md` criterion links the ledger entries (`A-NN`) it
  depends on** (contract header `# assumptions: A-04, A-07`; eval-spec `Assump.` column). Also link
  the confirming `A-NN` for each requirements acceptance criterion that rests on one.
- **`provisional`:** a contract/criterion that depends on any entry resolved
  `accepted-as-interpreted` (never explicitly confirmed by the operator) is marked `provisional`
  and names that entry. Confirmed/corrected/filled entries never make anything provisional.
- **Tests and golden cases are authored from the confirmed spec** (schema, resolved ledger,
  operator/domain sources) — never from the implementation or from what the code currently does.

## Feature design view (Itinerary companion)

Itinerary offers views from `specs/{feature}/views/design/*.json` while this stage is selected. After the triad and contracts are drafted, compose a small planned view only when it answers a concrete question about this feature's design (for example, a sequence for one important use case or a state machine for a lifecycle). Use `itinerary/prompts/stage-view-composer.md`; ground it in the confirmed schema, `design.md`, contracts and the chosen system architecture. This is an explanatory companion: the triad/contracts remain the source of truth, and the view cannot resolve ambiguity, change architecture, or bypass the operator's existing fidelity gate. If the design is stopped for a fidelity question or architecture deviation, do not publish a view that implies the design is settled. Cite exact lines from planned documents; do not claim implementation. The orchestrator stamps and validates the view before it is offered.

## Fidelity gate ("is this really what we want?")
After the four outputs exist, the orchestrator presents a plain-language summary of the triad and
contracts **and a "provisional" list** — every contract/criterion resting on an
`accepted-as-interpreted` assumption, each with the interpretation taken — and asks the operator to
confirm (or confirm/correct those specifically) before any planning/code. A correction to a
provisional item is a schema change (→ Stage 02, then re-derive the dependents). On "Go", auto-advance to
Stage 04.5 (Phase-Planning). If the operator corrects intent here, that is a schema change → return
to Stage 02, not a redesign in place. If what the operator wants cannot be accommodated by the architecture,
that is an architecture change → Stage 02.5 amend mode, not a local redesign.

## Dispatch prompt (copy verbatim)
> You are the Spec-Author. Fresh context. Read in order: `specs/[feature]/schema.md`,
> `specs/[feature]/assumptions.md` (respect every operator resolution literally),
> `specs/architecture/architecture.md` and every `specs/architecture/adr/*` (the system architecture your
> design must conform to), `tech-stack.md` (pinned; if it is `_TBD_` or `architecture.md` is missing, STOP
> and report that Stage 02.5 was skipped), `specs/context-map.md`, `specs/domain-context.md`,
> `specs/product-map.md` (if it exists), `specs/constitution.md`.
>
> Produce under `specs/[feature]/`: `requirements.md`, `design.md`, `eval-spec.md` (from the
> `templates/`), and `contracts/**` (one contract file per typable HAVE element in `schema.md` §1,
> per `templates/contracts/README.md`). Wire contract-bound eval criteria to the `schema-check` or
> `contract-test` evaluator and name the contract file. **Provenance:** every contract file and
> every eval criterion lists the `A-NN` entries it depends on; any that depends on an entry with
> status `accepted-as-interpreted` is marked `provisional` — end your output with the list of
> provisional items. Author golden cases/tests from the confirmed schema and operator resolutions,
> never from the implementation.
>
> Do NOT run a steering Q&A and do NOT research, choose or pin technology — the schema is settled and
> the architecture is decided. Design the feature inside it: fill `design.md`'s Architecture-conformance
> block (components touched, ADRs relied on, plug-in recipe), use only pinned `tech-stack.md` entries, and
> follow the architecture's conventions. If the feature cannot be designed within the architecture, do NOT
> decide it locally: write `specs/[feature]/architecture-deviation.md` (what is needed, the blocking
> `architecture.md` section/ADR, why, smallest change) and STOP — produce no triad. If the schema is
> genuinely ambiguous about something you must decide, do NOT invent it: add a narrow `A-NN` to
> `specs/[feature]/assumptions.md` (standard entry: readings A/B, example, justified impact), STOP, and let the orchestrator relay it via Stage 02.
>
> Name tests, don't write them. Output the file paths + a 3-bullet design summary + the contracts
> written (or the deviation file). Stop.

Before offering these views, the orchestrator runs the stage composer prompt's `stage_views.py check` command for this stage folder after stamping and notation validation. The collection must be valid and current, including comparison references and coverage; JSON validation alone is insufficient. If the check fails, repair or regenerate the views before offering them, without advancing or changing any existing gate.

## Stop condition
All of `requirements.md`, `design.md`, `eval-spec.md` exist and are committed; `contracts/` exists
(populated, or empty with a stated reason); every schema §1 typable element has a contract or an
explicit note why not; every contract and eval criterion lists its `A-NN` dependencies and
`provisional` ones are flagged and were shown to the operator; `design.md`'s Architecture-conformance block
shows no deviations (or Stage 02.5 amend mode ran and the design was re-derived); `tech-stack.md` was not
modified by this stage; the operator has confirmed ("Go").

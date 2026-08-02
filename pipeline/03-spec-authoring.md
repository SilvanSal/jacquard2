# Stage 03 — Spec Authoring (triad + formal contracts)

**Run by:** `spec-author` subagent (fresh context; read-only + `WebSearch`/`WebFetch` for
greenfield tech-stack research + Write for the triad, `contracts/`, and `tech-stack.md`). Replaces
jacquard's Architect stage (04) with the steering machinery removed.
**Reads:** `specs/[feature]/schema.md`, `specs/[feature]/assumptions.md`, `specs/context-map.md`,
`specs/domain-context.md`, `specs/constitution.md`, `tech-stack.md` (if filled).
**Produces:** `specs/[feature]/requirements.md`, `design.md`, `eval-spec.md`, and
`specs/[feature]/contracts/**`.

## Purpose

Turn the operator-confirmed schema into the **executable specs coding agents consume** — the same
three reader-specific artifacts jacquard's Stage 04 produces (so every downstream stage works
unchanged), **plus** the formal `contracts/` layer that makes the schema's typable "have"
machine-checkable. This is "deriving very detailed specs for coding agents": the schema is settled;
this stage makes it precise and gate-able, it does not re-decide it.

## What's different from jacquard's Architect

The schema is already operator-confirmed and its assumptions resolved, so the discovery machinery
is **removed**:
- **No "≥3 architecture candidates considered" bake-off.** Pick the approach that most directly
  realizes the schema against the existing code; record a one-line "approach + why" in `design.md`.
- **No Architect Q&A steering gate.** The only questions allowed are narrow **fidelity**
  clarifications where the schema is genuinely ambiguous about something the design must pin down —
  and those are routed back through Stage 02's ledger/relay (a new `A-NN`), not asked as new
  direction-setting choices.

Everything else jacquard's Stage 04 does — reader-specific triad, named tests (not bodies), golden
cases, regression + security criteria, greenfield tech-stack research — carries over.

## The four outputs

- **`requirements.md`** (`templates/requirements.md`) — user stories + testable acceptance criteria
  (PERFORM facet, human sign-off).
- **`design.md`** (`templates/design.md`) — data model, API/CLI surface, sequence flows (HAVE
  facet), Mermaid + plain-language paragraphs. Link existing contracts from `context-map.md`; do
  not re-describe them. The "Architecture candidates" section is optional/omitted (see above).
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

## Fidelity gate ("is this really what we want?")
After the four outputs exist, the orchestrator presents a plain-language summary of the triad and
contracts and asks the operator to confirm before any planning/code. On "Go", auto-advance to
Stage 04.5 (Phase-Planning). If the operator corrects intent here, that is a schema change → return
to Stage 02, not a redesign in place.

## Dispatch prompt (copy verbatim)
> You are the Spec-Author. Fresh context. Read in order: `specs/[feature]/schema.md`,
> `specs/[feature]/assumptions.md` (respect every operator resolution literally), `specs/context-map.md`,
> `specs/domain-context.md`, `specs/constitution.md`, `tech-stack.md` (if not `_TBD_`).
>
> Produce under `specs/[feature]/`: `requirements.md`, `design.md`, `eval-spec.md` (from the
> `templates/`), and `contracts/**` (one contract file per typable HAVE element in `schema.md` §1,
> per `templates/contracts/README.md`). Wire contract-bound eval criteria to the `schema-check` or
> `contract-test` evaluator and name the contract file.
>
> Do NOT enumerate architecture candidates or run a steering Q&A — the schema is settled; implement
> it the most direct way against the existing code and record a one-line rationale. If the schema is
> genuinely ambiguous about something you must decide, do NOT invent it: add a narrow `A-NN` to
> `specs/[feature]/assumptions.md`, STOP, and let the orchestrator relay it via Stage 02.
>
> If `tech-stack.md` is `_TBD_`, research and pin the stack (honor constitution locks; verify
> current versions/breaking changes). Name tests, don't write them. Output the file paths + a
> 3-bullet design summary + the contracts written. Stop.

## Stop condition
All of `requirements.md`, `design.md`, `eval-spec.md` exist and are committed; `contracts/` exists
(populated, or empty with a stated reason); every schema §1 typable element has a contract or an
explicit note why not; `tech-stack.md` is no longer `_TBD_`; the operator has confirmed ("Go").

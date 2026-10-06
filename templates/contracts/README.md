# Formal Contracts — conventions

_Template for `specs/[feature]/contracts/` · authored at Stage 03 by the `spec-author`_

> The **formal, machine-checkable half of the hybrid schema.** Where the schema's HAVE facet has
> a typable shape, it is written here as a real contract file — not prose — so it can gate
> execution directly. Each contract is referenced by one or more `eval-spec.md` criteria via the
> `schema-check` or `contract-test` evaluator, and the Coder's TDD RED→GREEN makes the
> implementation conform. Prose (requirements/design) still carries everything that can't be
> typed; contracts carry what can. Neither is complete alone — that is the point of "hybrid".

## What belongs here

| Contract kind | File form | Gates via |
|---|---|---|
| Data shapes / payloads | `*.schema.json` (JSON Schema) | `schema-check` |
| HTTP API surface | `openapi.yaml` (or `*.api.yaml`) | `contract-test` |
| CLI surface | `*.cli.md` (command/flags/exit-codes contract) | `contract-test` |
| Types / interfaces | `*.d.ts` / `*.pyi` / language-native stub | `contract-test` |
| Invariants / properties | `invariants.md` (each with an ID + testable statement) | `contract-test` (property test) |

Ship only the contracts the change actually implicates. A change with no typable surface may
legitimately have an empty `contracts/` (note why in `design.md`).

## Rules

- **Derived from `schema.md` §1 (HAVE), not from code.** A contract written from the
  implementation only tests that the code agrees with itself.
- **Each contract file names the eval criteria that bind it** (a header comment: `# gates: E-02.1, E-03.2`)
  **and the ledger entries it depends on** (`# assumptions: A-04, A-07`).
- **`provisional`.** If any listed assumption was resolved `accepted-as-interpreted` (never explicitly
  confirmed by the operator), mark the contract `# provisional: A-07 (interpreted as …)`. Provisional
  contracts are listed in the Stage-03 fidelity-gate summary so the operator sees them; confirmed/
  corrected/filled entries never make a contract provisional.
- **Versioned with the feature.** Extending an existing system contract → show the delta and the
  backward-compat obligation (tie to the relevant `backward-compat` assumption in `assumptions.md`).
- **Naming.** `<entity-or-surface>.<kind>` — e.g. `report-export.schema.json`, `reports.api.yaml`,
  `export.cli.md`, `pricing.invariants.md`.

## Index (fill in per feature)

| Contract file | Kind | Schema element (schema.md ref) | Gated by (eval IDs) | Depends on (A-NN) | Provisional? |
|---|---|---|---|---|---|
| `[name]` | [kind] | [§1.x] | [E-…] | [A-…] | no / yes — [A-NN as interpreted] |

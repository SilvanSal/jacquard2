# Research Agenda: [Project Name]

_Written by the Architect (Stage 02.5, Phase 1) beside `drivers.md` · Created: [YYYY-MM-DD]_

> **What this is.** The list of technology layers that need a decision, with the plausible options per
> layer, so the orchestrator can fan out one `stack-researcher` per layer (≤4 in parallel). Only layers
> the schema/drivers actually implicate belong here; layers locked by the constitution are listed as
> `locked` and are **not** researched. A researcher reads `drivers.md` + its own item below — nothing else.

## Layers

| Layer slug (= landscape file) | Decision to make | Why it is needed (schema / driver refs) | Options to study (2–4; add a better fit if you find one) | Locked? | Priority |
|---|---|---|---|---|---|
| `language-runtime` | [e.g. "Primary language + runtime"] | [A-NN / D-NN] | [A, B, C] | no | high |
| `web-framework` | | | | | |
| `data-store` | | | | | |
| `auth` | | | | | |
| `hosting-deploy` | | | | | |
| `ui` | | | | | |
| `jobs-queue` | | | | | |
| `ai-llm-provider` | | | | | |

_Typical layers — keep only what applies; add others the schema implicates (search, file/blob storage,
payments, maps/geo, real-time, notifications, integrations with named external systems)._

## Per-layer research questions

For each non-locked layer, the 1–3 questions the researcher must answer with evidence (beyond the standard
evidence fields in `templates/landscape.md`), e.g.:

- `data-store`: [Which options handle [specific data shape from schema §1] without a workaround, and hold up at [D-04 scale]?]
- `hosting-deploy`: [Which options satisfy [D-07 data residency] and [D-05 platform]?]

## Reference architectures to study (`landscape/reference-architectures.md`)

How comparable products are built — structure, stack, hard-won lessons. Cap 3.

| Reference (product / open-source project / published case study) | Why comparable | What to learn (drivers it informs) |
|---|---|---|
| | | |

## Notes for the fan-out

- Total layers: [N] (+ reference architectures). Waves of ≤4: [wave 1: …; wave 2: …].
- Today's date for source dating: supplied in each dispatch prompt.

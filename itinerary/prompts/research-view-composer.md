# Research view composer

Give each saved view a short `title` for the switcher; keep its full question in `question`.

Make saved research understandable with the shared viewer. Read only the selected research and relevant recorded decision. Follow `stage-view-composer.md` for paths, exact local citations, source stamping and collection checks. This is a provenance view, not UML, a truth assessment or permission to start another research pass.

Use `notation: research.network`, `perspective: research`. One question per view: **what was investigated and recorded?** or **which findings informed this decision?** These show different aspects of the research. Start from one topic or slice; at most 12 cards and 40 links. Split larger topics into separate named views and record omissions in `excluded`. Use short, plain labels and optional `summary` detail inside cards.

Card kinds: `question`, `option`, `finding`, `source`, `decision`. Findings require a status: `recorded` means only that the document says it, `unverified` preserves explicitly missing verification, `reasoning` identifies the author's reasoning. `selected` belongs only on an option or decision supported by a recorded choice. A researcher's lean is not a selection. Never upgrade an unverified claim because a URL appears nearby. Every card carries exact local document evidence. Sources may include their recorded `url` (http/https) and `accessed` date (YYYY-MM-DD); omit absent dates.

| Link kind | Direction | Meaning |
|---|---|---|
| `investigates` | question → option | The option was considered for this question. |
| `records` | option → finding | The document records this finding about the option. |
| `cites` | finding / option / decision → source | The document cites this source here. Never “proves”. |
| `informs` | finding / option → decision | The recorded decision names this rationale. |
| `selects` | decision → option | The recorded decision chooses this option. |

Each link needs a plain label and exact evidence for that relationship. If an ADR lists sources collectively, link the decision to those sources; do not invent individual claim-to-source links. Interpretations retain evidence and use `inferred`, `reason`, `confidence` from the shared schema. Unsupported relationships belong in `uncertainties`.

Architecture: save `specs/architecture/views/research-<topic>.json` after landscape research exists, before Gate B; add decision provenance only after the choice is recorded. The orchestrator composes these after the restricted Stack-Researcher returns; preserve that agent's single-landscape write scope.

Stage 06: save `specs/[feature]/slices/[slice]/views/research/[slice-lowercase]-<topic>.json` after `knowledge.md` exists. Include the slice ID in `view_id` because the viewer collects the feature's slices into one collection. The orchestrator composes the companion after the Step-Researcher returns; preserve its access/write scope.

The browser reads saved views and never fetches external sources. Cards open local evidence and feed the existing context basket/Brief. Caramel is reserved for an explicit optional research check on underlying domain claims (CARAMEL.md); it does not extend to later pipeline stages. The opt-in preference and explicit export are handled separately by `research-assessment.md`; runtime badges are added only by the checked state loader. Do not fabricate assessment fields, invoke Caramel while composing, or reinterpret `recorded` as checked. A graph does not make a claim sound.

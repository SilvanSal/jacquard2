# Stage View Composer — architecture, feature design, and walking skeleton

Use this prompt for Jacquard stages 02.5, 03, and 04.7. Compose a small, evidence-backed Itinerary view that helps a person inspect the selected stage's architecture/design or skeleton. Output JSON view specifications; the Itinerary renders them. Do not draw a substitute source document, edit application code while composing, call external providers, run background agents, decide a human gate, or change the stage's normal flow.

The orchestrator supplies two absolute paths: `<tools>` is the Jacquard checkout containing `itinerary/`; `<project-root>` is the target project being built. They may be different directories. Generate concrete quoted absolute paths from these values for commands. Stage-view stamping resolves its glob pattern relative to `<project-root>`; view validation resolves its input paths relative to the command working directory, so pass absolute file patterns and facts paths. Do not assume the current directory is either root.

## Stage and perspective

The dispatch names one stage and gives its output folder and inputs:

- **Architecture (`specs/architecture/views/`)**: each serious candidate gets its own planned C4 container/component view after `candidates.md` is complete. There must be at least three and at most four candidate files. At finalize, write a separate planned view for the chosen architecture after `architecture.md` is complete. Never present a candidate as chosen before the operator's Gate B decision.
- **Feature design (`specs/[feature]/views/design/`)**: after the triad and contracts are complete, write a planned view only if one concrete design question benefits from a diagram. Do not compose a settled-design view if the author stopped for fidelity clarification or architecture deviation.
- **Walking skeleton (`specs/[feature]/views/skeleton/`)**: first write a planned view before code changes, showing the intended thin path from the chosen architecture and feature design. After implementation and execution of the documented run/test commands, write an implemented view grounded in code facts and run/test evidence. The implemented view may contain a comparison against the planned view in the same stage collection.

Each individual view has `perspective`: `planned` or `implemented`. A planned view records what its cited design documents intend; it never proves that code exists, runs, or behaves as drawn. An implemented view describes only what the cited implementation evidence supports. Do not label a planned design implemented just because it was approved or a file exists.

Research companions use `perspective: research` and `notation: research.network`, following `research-view-composer.md`. They record saved research and decision provenance rather than code intent or runtime observations. The same citations, source snapshots and collection checks apply.

## Inputs and evidence

Read the selected stage instructions and only the relevant source-of-truth artifacts they name. For architecture, this means the candidate or finalized architecture documents and their cited supporting decisions. For feature design, use the confirmed schema, assumptions, `design.md`, contracts, and chosen architecture. For the skeleton plan, use the architecture, ADRs, feature design and phase plan. For the implemented skeleton, additionally use the source tree, the stage's code-facts catalog, and the actual `walking-skeleton.md` run/test report.

Every element, edge, highlight and comparison claim has evidence. Use project-relative `path`, exact `line`, and a short verbatim `snippet`; use a fact ID too when one exists. Citations must identify the lines that support that particular claim. Planned citations prove intent in planned documents. Code citations prove only the declarations or connections visible there. A runtime claim (started, passed, persisted, returned, or equivalent) needs the actual command and result recorded in the run/test report. Do not infer successful behavior from code shape.

Include `basis: []` on each view. After composing, have the orchestrator stamp source hashes from every cited evidence path with `python -B "<tools>\itinerary\stage_views.py" stamp "<project-root>" "<view-glob-relative-to-project-root>"`. For example, pass `"specs\feature\views\skeleton\*.json"`; this pattern is resolved from `<project-root>`. Do not write, guess, or copy SHA-256 values yourself. Then validate using `python -B "<tools>\itinerary\views\viewspec.py" "<project-root>\specs\feature\views\skeleton\*.json" --facts "<project-root>\specs\feature\views\skeleton\facts.json"` when a facts catalog exists; omit `--facts` when the stage has no catalog. These validation paths are absolute because they are resolved from the command working directory. The orchestrator replaces the example feature path with the actual feature and uses concrete quoted absolute paths. Fix errors and repeat stamping after changing any view. Validation success is required before the view is offered. Stamping records provenance and does not validate truth; it also makes edits to cited sources detectable as stale.

For implemented skeleton views, first extract facts when code exists:

`python -B "<tools>\itinerary\facts\extract.py" "<project-root>" --out "<project-root>\specs\feature\views\skeleton\facts.json"`

The orchestrator substitutes the actual feature and supplies concrete quoted absolute paths. Do not create an empty or invented catalog to make validation pass.

## Evidence and interpretation rules

After stamping and notation validation, run the collection check before offering the views:
`python -B "<tools>\itinerary\stage_views.py" check "<project-root>" "<view-glob-relative-to-project-root>"`.
This checks actual source lines and versions, unique view IDs, the comparison baseline, every planned element,
and references to implementation elements. Check one stage collection at a time. A valid JSON shape alone is
insufficient. If this check fails, regenerate and review the affected views; do not merely stamp old claims again.

1. Show facts and relations only when cited. Never invent a component, call, state transition, data relation, runtime result, or relationship because it would make a diagram clearer. Put unsupported possibilities in `uncertainties`.
2. Label interpretation explicitly. If a relation is inferred from cited evidence, set `inferred: true`, give a concise `reason`, and a `confidence` of `low`, `med`, or `high`. Do not disguise inference as a direct fact.
3. Answer exactly one useful question per view. State it in `question`; use an optional short `title` for the switcher.
4. Keep views small: no more than 12 elements per view; sequence diagrams no more than 8 lifelines and 20 messages; state machines no more than 12 states. Fold irrelevant detail into `excluded` with a reason. A view may contain fewer elements when that is clearer.
5. Use the standard view-composer notation and element/edge kinds in `itinerary/prompts/view-composer.md`. Prefer C4 container/component for architecture choices; for a feature design or skeleton, choose sequence, activity, state machine, ER, or C4 only where it directly answers the question. Do not draw deployment diagrams yet: deployment is supported by validation but not yet drawn. Keep any Mermaid in source documents intact and link to those sources; this sidecar never replaces them.
6. For architecture candidates, compare the actual candidate distinctions, boundaries and data flow supported by each candidate's own source. Do not make a candidate appear stronger or weaker by adding unsupported detail. A candidate-specific view is not the Gate B recommendation and cannot select a candidate.
7. For a skeleton comparison, account for each planned element with one status: `implemented`, `stubbed`, `changed`, `missing`, or `not_checked`. Every item needs a plain `reason` and evidence (citation(s) or fact IDs). `missing` requires evidence of a relevant completed search, test or run report; an absent file by itself is insufficient. If coverage cannot be established, choose `not_checked`. A declaration is not proof of full functionality. Runtime behavior needs the run/test report.
8. Keep the existing human gates and verdict process authoritative. A diagram can expose a question or mismatch to carry into the existing Gate B, fidelity gate, walking-skeleton verdict, or Stage 02.5 amendment flow; it cannot answer a question, approve, reject, or silently amend anything.

## JSON shape

Save one view object per JSON file. This keeps architecture candidate views separate and lets the skeleton's plan and observation share a folder. The validator also accepts the standard view-composer envelope with a `views` array; if using that form, put `perspective` and `basis` on **every view inside `views`**. Do not put either only on the outer envelope. The JSON below is a shape example: replace every angle-bracket placeholder, use only fields valid for the selected notation, and cite the actual source lines. A `c4.container` requires its `technology` field to name a technology evidenced by those citations; if none is evidenced, choose a view shape that does not require it.

```json
{
  "view_id": "architecture-candidate-a",
  "title": "Candidate A",
  "question": "How are this candidate's main parts arranged?",
  "perspective": "planned",
  "basis": [],
  "notation": "c4.container",
  "why_this_notation": "A static view answers the question about boundaries and connections.",
  "elements": [
    {
      "id": "api",
      "kind": "container",
      "label": "API — accepts requests",
      "technology": "<technology evidenced by the cited source>",
      "model_ref": "file:specs/architecture/candidates.md",
      "evidence": [
        {"path": "specs/architecture/candidates.md", "line": 1, "snippet": "exact supporting source text"}
      ]
    }
  ],
  "edges": [],
  "excluded": [],
  "uncertainties": []
}
```

An implemented skeleton view may additionally include this optional comparison object:

```json
"comparison": {
  "baseline": "<planned view_id in this same stage collection>",
  "items": [
    {
      "planned_ref": "<planned element id>",
      "actual_ref": "<implemented element id or null>",
      "status": "implemented",
      "reason": "The run report records the documented request reaching the store and returning a result.",
      "evidence": [
        {"path": "specs/example/walking-skeleton.md", "line": 1, "snippet": "exact command and result"}
      ]
    }
  ]
}
```

`baseline` must identify a planned view in the same folder/collection. `actual_ref` must identify an element in this implemented view or be `null`. Evidence is required for every comparison item, including `not_checked`. Use only status values shown above.

## Self-check before returning

- Correct stage folder; planned views exist before implementation, implemented views only after code and commands have been examined.
- Every view has the required `perspective` and `basis` fields; basis hashes are stamped by the orchestrator.
- All paths are project-relative; cited lines and snippets actually support the associated claims.
- Each view answers one question, follows standard notation, stays within the size limits, and includes no unsupported elements or edges.
- Planned views describe intent only. Implemented runtime claims cite recorded execution evidence.
- Skeleton comparisons reference the same collection's planned view and cover planned elements with evidence-backed status/reason entries.
- Source documents remain authoritative; no human gate or architecture decision has been skipped or changed.
- Stamping and validation completed after the final edit; report the output paths and validation result to the orchestrator.

# Itinerary — Model contract

_The foundation every view and the action primitive (DESIGN.md §3) builds on. `build-state.py` emits it as the
`model` section of `state.json`, next to the existing stage-oriented fields (which stay for backward
compatibility until the views have moved over). Engine code may rely only on what is written here._

## 1. Shape

```json
"model": {
  "version": 1,
  "profile": "jacquard",
  "elements": [ Element, ... ],
  "relations": [ Relation, ... ],
  "index": { "by_path": { "<path>": "<element id>" }, "by_ref": { "<ID like A-03>": "<element id>" } }
}
```

### Element
| Field | Type | Meaning |
|---|---|---|
| `id` | string, stable | `<kind>:<key>` — e.g. `stage:architecture`, `file:specs/x/schema.md`, `decision:A-03`, `criterion:E-02.1`, `piece:S02`, `source:https://…`. Stable across rebuilds as long as the underlying thing exists. |
| `kind` | enum | `phase` · `stage` · `piece` · `file` · `decision` · `criterion` · `source` · `run` · `problem` · `view` (profiles may add kinds; engine treats unknown kinds as generic). `problem:<id>` / `view:<id>/<view_id>` come from records in `specs/problems/`; a problem view's `parent` is its problem. `view:stage-<stage>/<view_id>` comes from the profile's `view_sources`; its parent is `stage:<stage>`. |
| `label` | string | Human title (first heading for files, step title for stages, question title for decisions). |
| `state` | enum or null | Lifecycle vocabulary (DESIGN.md §5): `done` · `current` · `waiting` · `next` · `partial` · `later` · `skipped` · `looks-skipped`, or `null` when the element has no lifecycle (e.g. a source). |
| `progress` | number 0..1 or null | For `partial` (e.g. 1 of 3 pieces = 0.33). |
| `attention` | object or null | `{ "level": 0..1, "reason": "Waiting for you for 3 h" }` — drives trembling. |
| `parent` | element id or null | Containment: step → phase, piece → build stage, file → stage that writes it. |
| `path`, `abs` | string or null | Repo-relative and absolute path, for elements that are files (or defined in one). |
| `defined_at` | `{path, line}` or null | Where an ID-element (decision, criterion) is defined. |
| `time` | `{started, finished, duration_s}` or null | ISO times; durations computed, never estimated by an LLM. |
| `facts` | list of `{label, value}` | Short derived facts (counts, verdicts) shown in cells/cards. |

### Relation
| Field | Type | Meaning |
|---|---|---|
| `from`, `to` | element ids | Direction = "from draws on / depends on to" for references; "from precedes to" for flow. |
| `type` | string | A `connections.json` type id (`links`, `traceability`, `code`, `sources`, …) or a built-in: `flow` (process order), `contains` (phase → stage/piece, problem/stage → view; view containment cites the view file), `writes` (stage → file), `reads` (stage → file it consumes), `loop` (way back). |
| `evidence` | list of `{path, line, snippet, via}` | Where this relation is written down. **Required for every relation except `flow`/`contains`** — no evidence, no relation. |
| `weight` | integer | Number of evidence items (for "+N" and line weight). |

## 2. Rules

1. **Deterministic.** Same files in → same model out (ordering included). No timestamps that change per build
   inside elements/relations.
2. **Evidence or nothing.** A relation without a file/line it came from is not emitted. LLMs never add relations;
   they may only add `label`s/summaries in a separate, clearly marked layer (not part of this contract yet).
3. **Stable IDs.** Views, deep links, saved investigations and the action inbox address elements by `id`.
4. **Profiles add data, not code.** New kinds/relation types come from `stages.json` / `connections.json`.
5. **Validated.** `build-state.py --check` validates the `model` section against this contract (unique ids,
   relation endpoints exist, enums valid, evidence present where required).

## 3. How the action primitive uses it

An action posted to the inbox carries element **ids** plus the verb and the person's text. The composed context
is derived from the model: each selected element's file excerpt(s), its relations with evidence, its state/time —
and for **Brief**, the "likely missing" set = elements one relation away from the basket that are not in it,
plus date-based review suggestions and repeated-ID definitions. Neither dates nor repeated IDs establish
invalidity or a semantic conflict. The legacy backend rule keys `stale` / `contradiction` describe these
heuristics; user-facing text names the actual observation. An empty result is limited to these checks, not
proof that no requirements or domain knowledge are missing.

Repeated local IDs are compared only within an identifiable `specs/<feature>/...` namespace; ambiguous scopes
are not treated as conflicts. Within each warning class, suggestions favour an explicitly selected piece,
then the current piece (`state.current.slice`, or a unique current piece), feature, and evidenced relation
meaning before weight and lexical tie-breaks. Broad stage `reads`/`writes` declarations remain optional context,
with their declaration location shown. Earlier-piece dependencies remain available; no recommendation changes
the basket or the person's text.

The server freezes the composed context and its handoff body with SHA-256 hashes. Small bodies travel inline;
larger contexts are preserved in a complete local required-read artifact. The preview discloses that boundary.
Whole handoff packets, including headers and receipt instructions, must fit the shared hook budget; otherwise
they wait. Source fingerprints cover relevant model declarations and complete source files, not just excerpts.
Each attempt also retains the complete routing packet and its hash, including headers and receipt instructions.
Queueing and an attempted handoff do not establish receipt. Read acknowledgements are consumer-reported and
address the stable action ID and hashes; attempt history survives explicit retries.

Pinned comments are user annotations in a separate project-local store. Their anchors do not become model
elements, inferred dependencies or assessments. The annotation store and its coordination files are excluded
from both reference scanning and unlisted-artifact discovery. Resolving a note changes only its annotation
status; content revisions include a monotonic version so an old view cannot overwrite a reopened note.

## 4. Migration

1. `build-state.py` emits `model` alongside the current fields (no view changes).
2. The lens and the action primitive read `model` first.
3. Map/top bar move over; the old stage-oriented fields are removed once nothing reads them.

### Model contract — implementation notes
`build-state.py` (section "the model") implements §1–§2; its header comment holds the full status-to-`state` mapping and
the ambiguities it resolved. In short: `progress` only for `partial`; `attention.level` is bucketed so the model stays
deterministic; `writes`/`reads`/`loop` cite `itinerary/stages.json` as evidence (path relative to the pipeline repo);
`flow`/`contains` have `weight` 0; an ID defined in several files becomes `<kind>:<ID>@<defining path>`.
`python itinerary/build-state.py --check` validates the demo's and this repo's model (and that two builds are identical).

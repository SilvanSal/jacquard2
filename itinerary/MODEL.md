# Grex — Model contract

_The foundation every view and the action primitive (DESIGN.md §3) builds on. `build-state.py` emits it as the
`model` section of `state.json`, next to the existing stage-oriented fields (which stay for backward
compatibility until the views have moved over). Engine code may rely only on what is written here._

## 1. Shape

```json
"model": {
  "version": 1,
  "profile": "jacquard",            // "plain" for a project not run through Jacquard (§5)
  "elements": [ Element, ... ],
  "relations": [ Relation, ... ],
  "index": { "by_path": { "<path>": "<element id>" }, "by_ref": { "<ID like A-03>": "<element id>" } }
}
```

### Element
| Field | Type | Meaning |
|---|---|---|
| `id` | string, stable | `<kind>:<key>` — e.g. `stage:architecture`, `file:specs/x/schema.md`, `decision:A-03`, `criterion:E-02.1`, `piece:S02`, `source:https://…`. Stable across rebuilds as long as the underlying thing exists. |
| `kind` | enum | `phase` · `stage` · `piece` · `file` · `decision` · `criterion` · `source` · `run` · `problem` · `view` · `region` (profiles may add kinds; engine treats unknown kinds as generic). `region:<folder>` is a top-level folder of the project's structure (§5; `region:.` = the files at the top level). `problem:<id>` / `view:<id>/<view_id>` come from records in `specs/problems/`; a problem view's `parent` is its problem. `view:stage-<stage>/<view_id>` comes from the profile's `view_sources`; its parent is `stage:<stage>`. |
| `label` | string | Human title (first heading for files, step title for stages, question title for decisions). |
| `state` | enum or null | Lifecycle vocabulary (DESIGN.md §5): `done` · `current` · `waiting` · `next` · `partial` · `later` · `skipped` · `looks-skipped`, or `null` when the element has no lifecycle (e.g. a source). |
| `progress` | number 0..1 or null | For `partial` (e.g. 1 of 3 pieces = 0.33). |
| `attention` | object or null | `{ "level": 0..1, "reason": "Waiting for you for 3 h" }` — drives trembling. |
| `parent` | element id or null | Containment: step → phase, piece → build stage, file → stage that writes it (in the structure: file → its region). |
| `path`, `abs` | string or null | Repo-relative and absolute path, for elements that are files (or defined in one). |
| `defined_at` | `{path, line}` or null | Where an ID-element (decision, criterion) is defined. |
| `time` | `{started, finished, duration_s}` or null | ISO times; durations computed, never estimated by an LLM. |
| `facts` | list of `{label, value}` | Short derived facts (counts, verdicts) shown in cells/cards. |
| `centrality`, `recent`, `file_count` | int, bool, int | Structure elements only (§5): distinct neighbours over `imports`/`calls`/`references` (for a region: distinct neighbouring regions); last change within `RECENT_DAYS`; a region's number of files. `time.finished` is the last change. |

### Relation
| Field | Type | Meaning |
|---|---|---|
| `from`, `to` | element ids | Direction = "from draws on / depends on to" for references; "from precedes to" for flow. |
| `type` | string | A `connections.json` type id (`links`, `traceability`, `code`, `sources`, …) or a built-in: `flow` (process order), `contains` (phase → stage/piece, problem/stage → view, region → file; view containment cites the view file), `writes` (stage → file), `reads` (stage → file it consumes), `loop` (way back), `imports` / `calls` (file → file, from the code facts; §5), `references` (file → file: a text file names another; §5). |
| `evidence` | list of `{path, line, snippet, via}` | Where this relation is written down. **Required for every relation except `flow`/`contains`** — no evidence, no relation. |
| `weight` | integer | Number of evidence items (for "+N" and line weight). |
| `evidence_total` | integer | `imports` / `calls` / `references` only: how many places were found; `evidence` keeps the first `STRUCT_MAX_EVIDENCE` (6) of them, sorted by path and line. |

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
`python itinerary/build-state.py --check` validates the demo's and this repo's model and `structure` (and that two builds
are identical), and that both are in Jacquard mode.

## 5. Mode and the structure

`state.json` carries `mode` (`"jacquard"` | `"plain"`) and `mode_reason`. A project is a Jacquard project when it holds
a stage result as `stages.json`'s `done` rules define it, the orchestrator's state in `specs/.pipeline-state/`
(`continue.md`, `events.jsonl`, `current-stage`, `active-slice` — not the page's own `inbox.jsonl`), or is the pipeline
repository itself. Otherwise it is **plain**: `stages` is `{}`, `slices` / `runs` are empty, `current` is all null, and
`model` has profile `plain` with no phase / stage / piece / run elements — only the structure below plus problem / view
elements.

`structure` is emitted in **both** modes (in Jacquard mode beside the pipeline model, which it does not change):

```json
"structure": {
  "version": 1, "recent_days": 14, "last_change": "<ISO>",
  "stats": { "regions": 5, "files": 37, "code_files": 31, "parsed": 31, "imports": 22, "calls": 16, "references": 40,
             "skipped_large": 0, "fact_errors": 0 },
  "truncated": null | { "files": {"total", "kept"}, "regions": {"total", "kept"}, "relations": {"total", "kept"},
                        "evidence": {"relations", "kept_per_relation"}, "walk": {"stopped_after"}, "limits": {…} },
  "fact_errors": [ …first 20 extractor errors… ],
  "elements": [ region and file elements (§1 shape + centrality, recent, file_count) ],
  "relations": [ contains (region → file, no evidence), imports, calls, references ]
}
```

- **Regions**: top-level folders; a conventional container (`src`, `packages`, `apps`, `libs`, `services`, `modules`,
  `crates`, `plugins`) is split one level deeper. Left out: hidden folders, `node_modules`, `__pycache__`, virtual
  environments, `dist` / `build` / `vendor` / … output, media and binary files, lock files, files over 2 MB, the root
  `.gitignore`'s common patterns (negations ignored), the page's own records, the state file being written, and the
  viewer's folder (unless this is the pipeline repository).
- **imports**: a resolved import or re-export fact (`resolved_path`) from one kept file to another. **calls**: a
  resolved call fact whose target (a qualified name) is defined in exactly one other kept file. Evidence =
  `{path, line, snippet, via}` of the import / call; deduplicated per (path, line). Same-file calls are not relations.
- **references**: a kept text file names another kept file — a Markdown link `[x](path)`, a `[[wikilink]]` (also by its
  unique file name), a path in backticks or plain text, a YAML / JSON path value (`$ref: …`), an HTML `src` / `href`.
  A mention resolves relative to the citing file, or (a path with a folder) to the project root; URLs, anchors and
  paths that do not exist are ignored, and so is a line already read as an import or call. Evidence = `{path, line,
  snippet, via}` (`via`: `link …`, `wikilink …`, `names …`, `src/href …`); one per (line, target); at most 400 mentions
  read per file. They share the connection cap and count for centrality like imports and calls.
- **Bounded, deterministic**: at most 500 files (round-robin across regions in path order, code first), 2,500
  connections (the best-evidenced first), 6 evidence items per connection, 20,000 directory entries walked; each cut is
  named in `truncated`. Same files and clock in → same structure out. Code files over 400 KB are kept but not parsed
  (a `Note` fact says so). Extraction is memoised in-process on file sizes and modification times.
- **Recency**: `time.started` / `time.finished` = first / last change (commit times from the one `git log -n 400`,
  else the file time); `recent` = last change within `recent_days` of the build's clock. A region takes the earliest
  first and the latest last change of its files.

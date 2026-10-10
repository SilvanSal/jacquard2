# Itinerary — continuation

_2026-10-09. Read DESIGN.md first. This note continues the saved Ask/Brief work from `ba22b50` and the progressive-disclosure rule from `79de7de`._

## Coordination for Claude — 2026-10-10, 19:09 Europe/Berlin

**Codex implementation is finished in `3a80a15` on `graph-mode`.** The only current work is saving this handoff and pushing both commits to `origin/graph-mode`; there is no active implementation or subagent assignment remaining. Check Git status before starting: after synchronization this entry is a completed handoff, not an ongoing file lock. The test viewer is running at <http://127.0.0.1:8780/itinerary/>. Reload an already-open page to receive the updated controls.

Completed ownership: research-network views and Jacquard stage integration; optional research-only Caramel adapter, preference, stage instructions and assessment details; visible diagram closure; C4/UML deployment rendering; browser and regression checks; competitor research and a manual test guide. The latest completion entry below records the exact checks and limitations. All delegated work has returned; do not restart those tasks or build another Caramel integration. Caramel's original competitor documents were read, and `CARAMEL-COMPETITORS.md` records the updated primary-source comparison. No replacement was installed or benchmarked, and no Caramel source was changed.

**Claude can pick up these separate aspects, in order:**

1. Run the existing stage/view workflow through one real Jacquard build in a disposable project: inspect architecture candidates before approval, feature design before coding, and skeleton plan versus observed result. Record generated-view validation, unsupported claims and stale-source behavior. Follow existing human gates; a diagram never approves a stage.
2. Exercise one real reviewed Change through the Claude consumer, `check-base`, Stage 11 and reconciliation. Local bridge tests already pass, but they do not establish real Claude execution. The earlier external-service dry run was not performed: its specific source-transfer approval is still unresolved; do not treat this handoff as that approval.
3. Use `USER-TESTING.md` for actual comprehension, keyboard and narrow-pane testing. Record specific problems before changing the surface. `CLUTTER-REVIEW.md` contains proposals, not approved blanket UI changes; preserve **Simple surface, depth on demand**.

For optional competitor work later, use the bounded comparison protocol in `CARAMEL-COMPETITORS.md`; DEFAME and Ethos are trial candidates, not proven replacements. Keep this behind real-use validation. There is intentionally no Caramel binding for Pantry Pal's research: switching on the demo shows **No bound results yet**. No fresh provider-driven build, live Claude Change or first-time user comprehension study is claimed complete.

Update this coordination entry when claiming a task, and record its result below when finished so Claude and Codex do not edit the same area concurrently.

## Completed in this continuation

### Latest: 2026-10-10 — Optional research checks and user-test readiness

Owner authorized the small research-only Caramel integration and asked for a testable baseline today. `research_checks.py` provides default-off stage preferences, an explicit offline export in Caramel's own interpreter and a defensive read-only projection. The architecture and Stage 06 orchestrator instructions follow `prompts/research-assessment.md`; restricted researcher scopes stay unchanged. No checker runs on browser refresh or checkbox changes, and there is no downstream Caramel workflow.

The checkbox lives under **Scope and open questions** on a saved research network; configure CLI can set it before the first view. Badges attach only to exactly bound finding statements and preserve ordinary recorded/unverified statuses. Evidence details include current failures, source passages and recorded entailment, reviewer independence, task/scope, conditions, assumptions and freshness. Provider/corpus/source/checker/adapter snapshots and binding identity are checked. The local provider configuration and snapshots are ignored by Git and hidden from the static server. No runtime dependency is added to normal Itinerary, and no Caramel source was modified.

A real stored MCU claim was exported and displayed in a disposable stage-view project: it failed the current gate despite stored `verified`, and its revision-A scope excluded task revision B. This is adapter verification, not hardware truth or an independent review. Pantry Pal research intentionally has no Caramel binding; enabled means **No bound results yet**. See CARAMEL.md for setup/limits and CARAMEL-COMPETITORS.md for the primary-source comparison; the latter is research, not a benchmark or provider migration.

The user's diagram-close issue is fixed: every sheet has **Back to map** and guarded Escape dismisses evidence before closing. Deep links update and map focus/viewport are preserved. C4 and UML deployment are now drawn with nested hosts, instances/artifacts and notation-specific links; synthetic fixture and geometry diagnostics are available. Browser QA caught and fixed missing native SVG dimensions that had caused a blank deployment preview.

The full Python regression passed 233 tests; the final adapter/bridge/stage changes were rechecked with 32 passing tests. All 78 JavaScript renderer/UI checks passed after the deployment dimensions fix. Model checks passed. Browser verification covered the saved research option, honest empty state, actual bound check details and a changed binding becoming stale, diagram closure/Escape and deployment fixtures. These remain functional checks, not first-time comprehension or a live provider build. USER-TESTING.md gives the next practical sequence.

### Completed: 2026-10-10 — Research networks in the shared viewer

The owner requested an Obsidian-like research network with richer elements and different aspects/views.
`research.network` now draws question, option, finding, source and decision cards, with summaries, status,
source hosts and recorded dates. Connections show recorded investigates/records/cites/informs/selects relations;
they never imply a source proves truth. Findings retain recorded/unverified/reasoning; a lean is not a decision.
`perspective: research` is separate from planned architecture and implementation evidence.

Three demo companions are integrated: recipe options/findings/sources, accepted-decision provenance, and S02's
expiry-query research. Architecture uses its existing collection; Stage 06 declares
`specs/{feature}/slices/*/views/research/*.json`, with slice-qualified view IDs. Profile-reserved folders remain
excluded from pipeline completion and feature choice. Stage instructions tell the orchestrator to compose,
stamp and check the companion after the restricted researcher returns, preserving that agent's existing scope.
See DESIGN.md §3.5 and `prompts/research-view-composer.md`.

The same sheet, evidence panel, source reader and context basket apply. Model-backed diagram cards now expose
the existing hover/focus + / Shift-click / B selection; the selected context is the underlying model document,
not a new persistent claim entity. Research-only stages offer **Explore research**. The network is bounded and
deterministically laid out, not a whole-repository physics graph. Wide views pan or Fit; on a small panel a fit
overview can have small text, so zoom and local evidence provide the reading detail. Some relation labels are
available only through focus/inspection when there is no clear space to draw them.

Verification: 75 affected Python tests, the HTTP workflow rehearsal and all 65 renderer tests passed;
repository/demo model checks and all new collection checks passed. Ten renderer tests cover research semantics,
malformed input, long text, geometry, selection/accessibility and the actual demo views; six new Python checks
cover the schema and discovered slice research/source staleness. Browser checks confirmed the two architecture
facets, source evidence, keyboard basket selection and no measured card/label layout diagnostics. No real
provider was run; the earlier external Claude transfer approval remains pending.

### Completed: 2026-10-10 — Jacquard stages share the software viewer

The facts-layer commits are integrated into `graph-mode`: Python, JS/TS and SQL/ORM catalogs now merge through
`facts/extract.py`. The pending investigation fixes are finished: evidenced likely-missing items, exact model-ID
allow-lists (including requirements/decisions), fact-ID preference, lineage rules, per-view errors and a referenced
fixed prompt. An investigation explicitly reports when the code contradicts the problem statement.

Architecture, feature design and walking skeleton stages now use `prompts/stage-view-composer.md` in their normal
stage/agent instructions. Architecture produces separate planned candidate and chosen views; feature design
produces a useful planned view; skeleton produces a plan before code and an implementation view after execution.
`stage_views.py` shares the existing loader/validator, checks exact citations and source snapshots, and checks
comparison baseline/references/coverage. `stamp` records source versions; `check` validates the collection.
`stages.json` declares dedicated `view_sources` folders. Their artifacts never count as pipeline outputs or choose
the active feature. `build-state.py` emits read-only `design_views` and model views attached to their stage.

The stage cell and list step offer **Explore design** and reuse the existing switcher, sheet, evidence and model navigation.
From the list step, the link opens the shared graph viewer so the sheet is visible instead of hidden by the detail page.
Planned and implementation badges remain explicit. Comparisons appear under **Scope and open questions**;
unsupported coverage is **not checked**. Resizing a fitted sheet keeps it fitted, including disclosure changes.
No view approves a gate, changes a verdict, or launches a provider on browser refresh. See DESIGN.md §3.4 and README.

The demo has seven stage views (three candidates, chosen architecture, feature design, skeleton plan/comparison).
The saved skeleton report claims a browser tracer, while the supplied code only establishes models, storage and
expiry logic. The comparison preserves the claim as a report citation and leaves unsupported paths unchecked.

Verification: 211 Python tests and 55 renderer tests passed; repository `build-state.py --check`, stage collection
checks, JavaScript syntax and diff checks passed. After excluding sidecars from pipeline artifacts, the 25 affected
stage/problem/relevance tests and both model checks passed again. `test_workflow.py` rehearses reviewed HTTP
Investigate → complete frozen delivery/read receipt → fact extraction/view validation → Brief → reviewed Change
base check → fixture intent edit/reconciliation → stale planned view → regenerated view. The consumer is the test
runner, not Claude; it does not simulate human gate decisions. The missing-date guard was actually executed and
rejected None, so the fixture report does not authorize inventing a missing-date fix.

A real read-only Sonnet first-attempt composer check was prepared against a disposable demo, but automatic
approval review rejected sending the handoff/source to the external Claude service without specific transfer
authorization. Approval was requested; the provider was not run. No first-attempt Claude validity or real
Stage 11 execution is claimed. Keep that live check separate from local transport and refresh verification.

Browser checks covered architecture choices, graph/list **Explore design**, implementation comparison and exact
source evidence (including opening the cited document), map return, deep-link reload, and the fitted sheet/expanded notes at 600 px. An isolated copy's
changed candidate document correctly showed stale-source errors instead of drawing the old diagrams, while its
unaffected chosen-architecture view remained available. No script errors were observed. These are functional
checks, not human comprehension or exhaustive accessibility testing.

The saved Ask/Brief UI, reliable handoff, task relevance and pinned Comment are finished and verified. Do not
add a new subsystem merely because it was discussed. The
owner retained the full software-understanding/intent-steering ambition and manual context selection.

- Empty basket: no tray or hint; selection available through hover/focus **+**, **Shift+click** and **B**.
- Selected context: one slim count / Ask / Brief / Clear line; chips disclosed through the count.
- Composer: one primary field and Send; proposal, context, suggested additions and copy/keep options on demand.
- Suggestions describe multiple definitions, related context and date-based review signals. They do not assert
  semantic contradictions, invalidity or complete requirements coverage. Legacy rule keys remain compatible.
- Success records queueing for the next Claude chat message, not confirmed receipt or autonomous execution.
- Preview cancellation and changes must not leave a stuck loading state or let Copy use old field contents.
- Context and delivery bodies are frozen and hashed. Large contexts use full required-read local attachments;
  whole routing packets fit the shared budget or wait for another chat message. Each attempted routing packet
  is retained with its hash, including headers and receipt instructions. No silent handoff truncation.
- Send revalidates relevant model declarations and complete source files. Source changes require a refreshed
  preview and another explicit Send; drafts and selections survive. Copy prepares current complete context.
- Messages exposes original bodies, routing attempts, hashes, uncertain handoffs, consumer-reported read
  receipts and deliberate stable-ID retry. A reported read receipt is not independent proof of execution.
- Suggested context favours selected/current piece and feature before weight. Earlier dependencies remain
  optional with evidence. Repeated IDs compare only within identifiable feature namespaces.
- Notes persist in `specs/itinerary-comments.jsonl`, separately from the deterministic model. Pinning never
  queues feedback. Resolve/reopen uses versioned revisions; orphaned notes remain inspectable through All notes.
  Send as feedback prepares a Brief while preserving the current request, proposal and selection.
- [CHANGE.md](CHANGE.md) completes the required Change intent / impact preview design round, grounded in the
  pipeline's intent formats and iteration gates.

## Completed 2026-10-10: Change intent, first vertical slice

Implemented per CHANGE.md (details and limits in its "Implementation status"):
`intent.py` (targets, side-effect-free patch preview, two-hop evidence-bearing impact narrowed to defined IDs,
reconciliation, `check-base` CLI), verb `change` on `POST /__action` plus `POST /__change` (targets, reconcile)
in `serve.py`, the conditional tray action **Change…** and its panel in `actions-ui.js`, and a delimited
Change-intent block in `style.css`. The page never writes project files. A Send needs the reviewed preview, source
fingerprint and target base hash; a stale target or changed impact evidence returns a refreshed preview (409).
Claude checks the base version again before applying under Stage 11 triage and the normal gates. **Check what
changed** in the receipt reconciles the request against the actual files, relations and test/review artifacts.
`serve.py --demo-root <copy>` (tests) serves the demo from a project copy so browser checks never touch the bundled demo.

Verification: `python -B -m unittest discover` passed 64 tests (23 new in `test_intent.py`), `build-state.py --check` passed,
`TEST_FILTER=itinerary bash hooks/test-hooks.sh` 76 passed / 0 failed (its unknown-verb probe now uses `delete`),
`node --check actions-ui.js` and `git diff --check` passed. In-browser checks against an isolated copy and inbox
covered: A-02 change with impact and diff; Send (isolated inbox only); a stale send refused after a file edit, with the
refreshed value and draft retained; a simulated Claude apply reconciled as *changed exactly as reviewed* (REQ-03
changed, test-run result quoted); and an ambiguous A-04 explained with **Use Brief instead**. Checked at 1280 and
600 px widths, with no script errors.

The surrounding chrome has a separate source-based [clutter review](CLUTTER-REVIEW.md). These are proposals,
not a mandate to move every control. Preserve visible project identity, current/waiting status and accessible
navigation; consider layout, legend and appearance changes only with a focused design decision.

## Completed 2026-10-10: problem-scoped views in the page (layer C)

`problems.py` (records in `specs/problems/<id>/`, read-only view loading validated with `views/viewspec.py`,
investigate instructions), `POST /__problems` and verb `investigate` in `serve.py`, `problems` in `state.json` and
`problem` / `view` model elements with `contains` relations (`build-state.py`; problem folders are excluded from the
pipeline's files and folders), and `problems-ui.js`: the header control **Problems ▾**, the view row under the header
while a problem is active, the white view sheet (zoom/Fit, evidence, `model_ref` → cell/lens, Read file, scope), the
New problem / About / Investigate dialogs, and **Investigate…** in the basket tray. The renderer `views/` is used as-is.
Demo: `demo/specs/problems/items-saved-without-best-before/` with the two example views (both validate) — see README
"Problems and their views" for the URL. Tests: `test_problems.py` (records, guards, confinement, atomic and
concurrent writes, valid/invalid/single-view specs, build-state listing and model, investigate through the bridge).

Sequence, state machine, BPMN, C4 container/component, ER, class, activity and lineage are now drawn. Deployment
rendering is now implemented (see the latest entry). The live composer check remains outstanding as described in the latest entry above;
offering "regenerate after the fix" for a resolved problem is a later extension.

## Next build, in order

1. **Prove Change in real use, then widen it.** Run one actual change through Claude end to end (hook delivery,
   `check-base`, Stage 11 triage, gates) and record what reconciliation got right or missed. Then consider, one at
   a time: a "Change…" entry in the lens/cell (smallest hook into lens.js, owned by the map chrome), showing
   Claude's **proposed** effects beside recorded impact, a superseding-ADR request flow (Stage 02.5 amend), and
   further intent formats through explicit edit contracts. Keep the default surface unchanged.
2. **Exercise the new stage integration in a real Jacquard build.** Check candidate inspection before Gate B,
   feature comprehension before coding, skeleton plan/result comparison, and a source change that requires
   regeneration. The rules and viewer are wired; no fresh provider-driven build has been run in this continuation.
3. Continue **human legibility evaluation (R4)** with actual reading, navigation and context-review tasks. The
   browser checks below establish functionality and fit, not first-time comprehension or exhaustive accessibility.

## Caramel decision

Caramel is optional during **research only**, for underlying domain assertions that merit assessment. The owner authorized the bounded adapter above; the rest of the pipeline keeps its existing workflow. Ordinary repository dependency evidence stays in Itinerary. Default off, no permanent chrome, no default provider dependency or autonomous research service. See CARAMEL.md for the exact supported boundary, setup and limits.

## Verification and working state

- `build-state.py --check` passed for the demo and repository model.
- `node --check actions-ui.js` and `git diff --check` passed.
- `python -B -m unittest discover` covers frozen delivery, batching/deferral, legacy migration, corruption,
  acknowledgements, stable-ID retry, HTTP review/source-change/guard boundaries, comment persistence/concurrency,
  stale and cyclic revisions, orphan preservation, and annotations excluded from the deterministic model.
  The final run passed **41 tests**, with no skips. Both JavaScript syntax checks and the model checks passed.
- `test_hook_bridge.py` runs the 29 existing composer/server cases plus the real shell bridge against disposable
  data, checking exact frozen bodies and complete attachments across successive prompts. The parent hook suite
  now uses feature-scoped definition fixtures, non-queued preview summaries and whole-packet deferral. Its other
  gate sections were not changed or rerun as part of this continuation.
- Browser verification uses `serve.py --inbox <temporary-file> --comments-root <temporary-directory>` so test
  actions and notes never enter live stores.
  Checked List and Graph at 1280 × 720 and 600 × 800: empty/selected tray, count disclosure and keyboard Escape,
  Shift+click and B selection, separate Ask/Brief drafts, proposal retention, optional additions, refreshed copies,
  preview cancellation/reopening, Send and Ctrl+Enter, and retaining the basket after sending. Both verbs reached
  the isolated inbox with their selected IDs and text; the Brief included its proposal. No console errors were
  observed. These are functional checks, not a claim of first-time user legibility testing.
- Further browser checks cover exact inline/large-attachment preview, working View receipt, uncertain handoff and
  deliberate retry, pinned notes across reload, resolve/reopen, and feedback preserving drafts and multiple
  selections. Notes and receipt details fit the narrow pane. An isolated project-copy browser check also
  confirmed that a changed source stops the first Send, reveals new context and retains the draft; only the
  next explicit Send queues that request. Selected IDs removed from a rebuilt model remain in the basket for
  explicit removal. Recheck these boundaries whenever modifying preview caching or state refresh behaviour.
- Frozen inbox context, attachments and annotation locks/replacement files are excluded from git. Actual notes
  are normal project records. Runtime inboxes/attachments are not served as public static files.
- Earlier verification entries predate the bounded Caramel adapter. No external model/provider call or sibling-project modification has been made; local offline checker export is now tested as described above.

The next task is proving **Change intent** in a real session (see Next build). Keep the R1/R2/R3 contracts
intact while extending the workflow; Caramel stays optional and limited to research claims.

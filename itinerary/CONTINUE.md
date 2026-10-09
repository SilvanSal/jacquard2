# Itinerary — continuation

_2026-10-09. Read DESIGN.md first. This note continues the saved Ask/Brief work from `ba22b50` and the progressive-disclosure rule from `79de7de`._

## Completed in this continuation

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
  pipeline's intent formats and iteration gates. Its runtime remains unimplemented.

The surrounding chrome has a separate source-based [clutter review](CLUTTER-REVIEW.md). These are proposals,
not a mandate to move every control. Preserve visible project identity, current/waiting status and accessible
navigation; consider layout, legend and appearance changes only with a focused design decision.

## Next build, in order

1. **Change intent / impact preview implementation**, using CHANGE.md. Start with an unambiguous assumption
   answer or identified requirement/criterion parser, then a side-effect-free complete patch preview and
   evidence-bearing impact paths. Preserve full before/after content and hashes; ambiguous targets use Brief.
   Send change requests through the existing reviewed bridge; Claude applies under normal gates and checks the
   target version again. Add reconciliation against actual files/results before claiming the layer complete.
2. **Problem-scoped C4/UML product views**, as in DESIGN.md and prompts/view-composer.md, after Change proves
   itself. Full scope retained; one view answers one question. Interpretations stay separate from file facts.
3. Continue **human legibility evaluation (R4)** with actual reading, navigation and context-review tasks. The
   browser checks below establish functionality and fit, not first-time comprehension or exhaustive accessibility.

## Caramel decision

Keep Caramel only for **assessing underlying domain claims**: whether a formula, rule or external assertion
behind the software is sound and applies here. Ordinary repository evidence and dependency tracking stay in
Itinerary. [CARAMEL.md](CARAMEL.md) preserves the investigation and conditional design, including observed gate
and transport prerequisites. No runtime integration has been built.

A concrete domain task can pull it forward. First record the claim, task conditions and unresolved judgment;
demonstrate what the existing lens/Brief cannot adequately assess or carry. Build the smallest boundary that
closes that actual gap. No permanent Caramel chrome, provider dependency by default or automatic research.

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
- No Caramel runtime integration, provider call or sibling-project modification has been made.

The next implementation task is **Change intent**, following its recorded design. Keep the R1/R2/R3 contracts
intact while extending the workflow; Caramel remains conditional on a concrete underlying domain-claim need.

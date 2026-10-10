# Change intent and impact preview — design round

_Status: design 2026-10-09; first vertical slice implemented 2026-10-10 (see below). Itinerary still has no write path: Claude applies a reviewed request under the normal pipeline gates._

## Implementation status (2026-10-10)

Implemented, following the design below:

- **Targets (`intent.py`).** Three edit contracts. An assumption answer is the single `**Operator resolution:**` / `**Answer:**` field inside an `A-NN` heading section of an `assumptions.md`. A requirement or criterion is the statement after a leading `REQ-NN` / `US-NN` / `E-NN.N` on its `defined_at` heading or list line; trailing `_(A-02)_` / `— REQ-01` references are kept. A contract is a JSON Schema property addressed by a JSON Pointer; the replacement must be strict JSON. The model's `defined_at` must agree with the file. Accepted ADRs, code, tests, other files, control files and hidden or secret-looking paths fail closed. The explanation is plain and offers **Use Brief instead**. Change applies to exactly one selected element.
- **Patch preview.** Side-effect free and deterministic, with the complete before/after field value and full file (up to 64 KB), a unified diff, and SHA-256 hashes of the base file, patch and result. Line endings and every other byte are preserved. Caps: a value or reason may have up to 4,000 characters, a target file up to 256 KB, a request body up to 32 KB, and the impact list up to 100 items.
- **Recorded impact.** Reverse, evidence-bearing relations up to two hops (`flow`/`contains`/`loop` and producer-only `writes` are not dependencies). A relation from a whole file is narrowed to the requirement, criterion or decision defined at its evidence line or heading section; for example, A-02 reaches `REQ-03` via `requirements.md:5`. Every step carries `path:line`. The summary groups items by category ("Touches 1 contract, 2 requirements, 2 criteria, …"). Coverage limits name what was checked, deterministic findings such as "No test file cites E-03.1", and that an empty result is not proof of no effect. The impact is visible before editing and is recomputed with the patch.
- **Bridge.** `POST /__action {verb: "change", elements: [id], target_id, replacement, reason?}` goes through the same guards (localhost Host/Origin, token, JSON, size), freezing, hashing, inline/required-read artifacts, hook delivery, receipts and stable-ID retry as Ask/Brief. A Send must carry the reviewed `preview_hash`, `source_fingerprint` (the selected element's complete-source fingerprint plus target and impact-evidence hashes) and `base_hash`. Changes return **409** with a refreshed preview (`stale: true` when the target changed), and nothing is queued. The frozen context tells Claude to run `python itinerary/intent.py check-base … --sha256 <base>` first and stop on a mismatch. It also covers applying only the reviewed field, Stage 11 triage with all six questions, the normal track and gates (a superseding ADR, never an in-place edit), labelling interpretations as **proposed**, and reporting per item. The server never writes the target.
- **Reconciliation.** The inbox entry keeps a snapshot: target, requested value, base/result hashes, per-item fingerprints (an ID's definition text, a file's bytes) and hashes of test-run/review/verification artifacts. `POST /__change {operation: "reconcile", id}` rebuilds the model and reports the target as one of: applied exactly / applied with other edits / not applied / old value with other file edits / changed differently / unresolved. It marks each predicted item changed, unchanged, not checked (not file-backed) or unresolved, and lists newly surfaced relations. Updated test/review artifacts are quoted as result lines with `path:line`; when none changed, the report says "tests and reviews are not checked".
- **UI (`actions-ui.js`, Change-intent block in `style.css`).** **Change…** appears in the tray only while the basket holds exactly one supported element. The panel shows the current value with `path:line` and status, a new-value field and an optional reason. The impact is a one-line summary that opens into evidence paths and limits; the patch is collapsed, with versions/hashes and the complete result file one level deeper. **Send change** is enabled only for a current, reviewed preview. Stale sends show the refreshed current value and patch and keep the draft. The basket is kept after sending. The receipt (Messages → View details) offers **Check what changed** for reconciliation.

Verification: `test_intent.py` (23 tests on a disposable demo copy) covers targets and fail-closed cases, patch/hash determinism, CRLF preservation, JSON Pointer patches, impact paths and coverage gaps, the `check-base` CLI, the HTTP change verb (guards, review requirement, stale target, changed evidence, bad requests, hook delivery) and reconciliation states. In-browser verification used an isolated server (`serve.py --demo-root <copy> --inbox <tmp> --comments-root <tmp>`). It changed A-02 in the copy, showed impact and diff, sent (queued in the isolated inbox only), refused a stale send after a file edit, simulated Claude's edit on the copy and reconciled it, then exercised the Brief fallback for an ambiguous target at 1280 and 600 px widths.

Not yet implemented: **Possible effects** written by Claude remain in Claude's reply and are not shown in the panel. There is no "Change…" entry point inside the lens or cell, because those files belong to the map chrome; the tray action covers the selection. JSON Schema targets are rewritten as 2-space JSON, and the diff may show formatting changes, as disclosed. Multi-field changes, ADR supersession requests and other intent formats still go through Brief.

## Purpose and boundary

Change lets a person revise a piece of recorded intent from the selected element, inspect the likely effects, and send an explicit change request into the normal Claude session. The person remains in control of the selection, the proposed wording, and whether the request is sent. Itinerary prepares and explains the change; Claude and Jacquard perform it under the existing permissions, iteration-loop triage, and review gates.

The Change flow does not edit application code in the page, run agents in the background, commit, or bypass a gate. A preview is a proposal against a particular set of file versions. The existing action bridge already freezes and hashes the reviewed delivery and asks for a fresh review when project inputs change; Change should reuse that boundary for its request and add target-file revalidation at application time.

The first implementation can support the well-formed formats below as a vertical slice. Other intent kinds and formats remain part of Layer B's product scope; they should be added through explicit edit contracts rather than arbitrary text replacement.

## Initial editable intent

The first edit surface is limited to a selected, unambiguous field in a tracked source file:

| Intent kind | Initial target | Edit contract |
|---|---|---|
| Assumption answer | `specs/<feature>/assumptions.md`, one `A-NN` entry | Change the answer and its resolution status. Preserve the ID, question, impact, provenance, and round log. If the answer reveals new assumptions, the normal schema/assumption loop records them. |
| Requirement or acceptance criterion | `specs/<feature>/requirements.md`, an identified `REQ-NN` or `US-NN` criterion; `eval-spec.md`, an identified `E-NN` criterion | Change one identified statement or expected result. Keep its identifier and adjacent references. A change to a golden expected value remains subject to the existing authoring and verification process. |
| Contract | A tracked JSON Schema file (`*.schema.json`) | Change a selected property or constraint addressed by a JSON Pointer. Preview the parsed, formatted JSON diff and reject invalid JSON. The pipeline's normal tests and reviews decide whether the contract change is sound. |
| Architecture decision | An accepted ADR is not edited in place | A change request that conflicts with an accepted ADR enters iteration-loop triage. When architecture must change, use Stage 02.5 amend mode and append a superseding ADR; preserve the accepted record and its history. |

The target must resolve to one file, one stable element ID, and one field or JSON Pointer. If the parser cannot identify that target uniquely, Change offers Ask/Brief with the evidence instead of guessing a span. Code, tests, generated state, `stages.json`, `connections.json`, and `.pipeline-state` control data are not editable intent targets.

## Flow

1. The person selects an intent element and opens **Change**. The current field is shown with its source path and ID; the person enters the replacement intent and an optional reason. The current basket remains intact.
2. Itinerary rebuilds the deterministic model and prepares an impact preview. The proposed wording is never silently substituted for the source or for the person's other selections.
3. The preview shows the exact base text and a reversible patch preview, with each targeted line or JSON Pointer identified. It also shows the target and impact evidence versions used to prepare the result.
4. The person reviews the patch and selects **Send change to Claude**. That sends the frozen request through the existing local action bridge. It is queued for the person's next Claude message, not executed by the page.
5. Claude checks that the target version still matches, then applies the requested intent edit in its normal session. The Stage 11 orchestrator triages it as Patch, Enhancement, or New Feature using all six questions in `../pipeline/11-iteration-loop.md`. It retains the selected track's normal research, step-spec, test, review, handoff, architecture amendment, and human gates.
6. After the pipeline work, the model is rebuilt from files. Itinerary presents the actual change and reconciles the predicted impacts against the resulting file diff, relations, test/review results, and unresolved items.

The UI does not promise that an intent edit is a one-file patch: the iteration loop decides how much work and which gates the request requires. A request touching an accepted architecture decision must take the documented amend path. If any gate blocks, the view says so and keeps the request and preview available for follow-up.

## Impact preview: evidence and interpretation

The preview has separate areas so the graph does not overstate what its evidence proves.

**Recorded impact** contains only deterministic model facts: the selected element and target location; evidence-bearing relations to requirements, criteria, contracts, files, tests, or code; relation direction and type; and the cited source path, line, and snippet. Each item explains the recorded relation in plain language. For example, a criterion is *linked from* a requirement at a cited line, or a stage *declares it reads* a file in `stages.json`. A `reads`, `writes`, `trace`, or `code` relation is evidence of that recorded link; it does not alone prove runtime causation, applicability, or that a downstream artifact must change.

**Possible effects** may contain Claude's proposed interpretation of the new value: which behavior might change, which decisions may need reconsideration, or which test may no longer express the intent. Each entry is visibly labelled **proposed**, includes the reasoning and uncertainty, and is not inserted into the deterministic model. It cannot become a relation, confirmed impact, or assessment without file-backed evidence or an explicit, separately evidenced review.

**Coverage and gaps** identify relevant elements with no recorded path, unresolved applicability, and areas not checked. “No linked impact found” means only that no impact was found in the checked model and file set. It does not establish that nothing else is affected. A user can add any element to the basket manually; suggestions never do so for them.

The preview orders direct, evidenced impacts before longer or proposed effects. It exposes relation paths on demand and keeps the relation evidence available in the lens. It does not collapse a multi-hop chain into an unexplained claim.

## Version checks and conflicts

At preview time, record content hashes for the exact target file and every source file used to explain impact, plus the model/source fingerprint and proposed patch hash. Hashes identify the bytes reviewed; they do not make the preview a lock on those files.

Before queueing, rebuild and recompose. If the target, cited impact evidence, or source fingerprint changed since preview, return a refreshed preview and require the person to review it and send again. Never apply a patch calculated against a stale base. The existing delivery hash and source-fingerprint check in `serve.py` is the precedent for this review boundary.

When Claude is ready to apply the edit, it rechecks the target's base hash. A mismatch stops the write and returns the request for a refreshed impact/patch review; it is not automatically rebased or merged. If an unrelated evidence file changed, rebuild the impact preview too. If a conflict is detected after the user approved the previous version, keep both the old review and the new proposal identifiable, but only the newly reviewed patch can proceed.

After application, rebuild `state.json` and capture the actual target hash and diff. Report any predicted downstream items that changed, stayed unchanged, were not rechecked, or surfaced newly. A passing test or review is reported only from its pipeline artifact. An absent test/review result remains **not checked**.

## Reversibility and normal gates

The preview displays the complete before/after field and a unified patch, with a clear cancel path. Previewing and editing the draft have no filesystem side effect. The page's send action queues an immutable, hashed change request; only the normal Claude session writes the target file.

The patch remains an ordinary version-controlled change. Undo means a new reviewed change or the project's normal git revert/restore workflow; the page does not offer a hidden rollback that skips pipeline checks. Existing Patch track review remains required. Enhancement follows Stage 06–09, and New Feature follows its documented re-entry path, with Stage 02.5 amend when architecture decisions change. The usual Claude Code permissions, hooks, and user gates remain active.

## Before/after reconciliation

Keep the same selected element and impact list visible across both views:

- **Before:** current source value, reviewed patch, file versions, recorded links and evidence, proposed effects, and coverage limits.
- **After:** actual source value and diff; refreshed deterministic links; predicted items marked changed, unchanged, or not checked; newly surfaced links or unresolved effects; and the actual test/review/gate status from artifacts.

This is a reconciliation, not an assertion that the impact preview was exhaustive. An item can remain unchanged because the pipeline determined no update was needed; its reason should be available from the handoff or review. If the model cannot resolve an item after the rebuild, show it as unresolved rather than silently removing it.

## Surface and depth

Keep the default view to the edited field, the patch summary, a short list of directly evidenced impacts, and **Review and send**. Show paths, lines, relation chains, hashes, proposed effects, full diff, and coverage details in one-level disclosures. Put the after-reconciliation beside the same selected item after the action returns. Do not add permanent navigation or move the basket automatically.

## Layer A: smallest useful Comment

Comment is implemented as a pinned note attached to one or more stable element IDs. It is saved in a project-local annotation sidecar, remains visible when an anchored item is selected after refresh, and does not edit the source file or alter lifecycle state. A note record contains a stable note ID, anchor IDs, note text, creation/update times, open/resolved status and a versioned content revision. If an element disappears, retain the note and label that anchor unresolved; Show all project notes keeps even entirely orphaned notes discoverable.

Pinning a note is local; resolve/reopen keeps its history and rejects stale revisions. **Send as feedback** prepares a Brief with the full note, attribution and normal-gate framing, preserving the person's draft, proposal and basket. The normal Send queues it through the same hashed action bridge as Ask/Brief. Claude handles it in the ordinary session and runs iteration-loop triage; a comment cannot silently approve a gate, change a pipeline control file, or start a run. Note status and message receipts remain separate so pinning is not mistaken for receipt. Feedback uses freshly reviewed source context; pinning is not a historical snapshot of those source files.

## Design acceptance checks

- An assumption answer, identified requirement/criterion, and JSON Schema property can each show one exact, reviewable patch; ambiguous targets do not write.
- Recorded impact lines open to their file evidence. Proposed effects are visibly separate and cannot change the base graph.
- A source or target edit after preview invalidates that preview and requires another review. A further change before application stops the write.
- The same selected basket survives preview, queue, and reconciliation. It is never expanded automatically.
- Claude applies through normal session permissions and Jacquard gates; a blocked review remains blocked.
- The after view distinguishes actual changes, unchanged predictions, newly surfaced effects, and work that was not checked.
- Pinned comments remain visible after refresh; sending one is explicit, uses the existing bridge, and never bypasses a gate.
- The default view stays small, while evidence, patch detail, proposed effects, and coverage limits remain inspectable on demand.

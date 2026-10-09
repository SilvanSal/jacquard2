# Itinerary — accepted design feedback

_Recorded 2026-10-09 after reviewing DESIGN.md, MODEL.md, the implementation, and the Pantry Pal demo. These are accepted design requirements and a quality backlog; they are not a claim that the implementation already meets them._

## Direction retained

The owner accepted the feedback about trust, context relevance, delivery, and legibility. The objection to manual context selection and the recommendation to reduce the project's scope were rejected. **Selection remains a first-class way to work; the software-understanding and intent-steering ambition remains intact.** An integration plan may have dependencies and successive implementation steps without shrinking that ambition.

The strongest foundations are intent as the person's control surface, Brief as a concrete handoff of selected context and personal knowledge, inspectable evidence for relations, and the calm visual language. Preserve them.

## R1. Show exactly what the evidence establishes

_Continuation status: warning labels/reasons and empty-result wording now describe the actual checks in both
the UI and composed context. Repeated IDs now compare only within identifiable feature namespaces.
Explicit semantic assessments remain separate future work; R2/R3 implementation is described below._

**Observed:** `actions.py:likely_missing` groups repeated base IDs as possible contradictions and uses file-time differences as a staleness signal. `actions-ui.js` labels those rules "contradicts" and "out of date". A synthetic check with `A-01` defined in two separate feature folders produced a contradiction suggestion despite there being no evidence that the claims conflict.

**Requirement:** distinguish an observed reference, a heuristic warning, a proposed inference, and a confirmed assessment. A cited reference does not by itself establish semantic relevance, runtime behaviour, or causal impact.

- Use "multiple definitions" for repeated IDs until scope and contents have been assessed. Namespace feature-local IDs; two features may legitimately each contain `A-01`.
- Use "may need review" for a dependency newer than the artifact that references it. A changed date alone does not establish that the artifact is invalid.
- Reserve "confirmed contradiction" for an explicit assessment with its own evidence, scope, author/checker, and disposition.
- Expose inference and uncertainty separately from deterministic model facts. Reconcile DESIGN.md / MODEL.md's prohibition on LLM-added relations with the view composer's allowance for labelled inferred edges: the base graph stays deterministic; proposed interpretations live in a separate layer.
- An empty result means "no issue found within the checked scope", with coverage limits visible. It never means that the software has no missing knowledge or uncovered behaviour.

**Acceptance examples:** identical local IDs in separate features do not assert a conflict; a timestamp-only warning remains tentative; every confirmed assessment opens to its basis; an inferred runtime connection cannot silently become an observed dependency.

## R2. Rank context by the task, preserving manual selection

_Implemented: selected/current-piece and feature relevance precede weight within each warning class; broad
stage-input declarations remain optional and cite their source. Earlier dependencies are retained. Tests cover
the active S02 demo, explicit S01 selection, metadata fallback, feature-scoped IDs and unchanged basket/proposal._

**Observed:** selecting the current `stage:execute` in the demo, while S02 is active, suggested S01's handoff, knowledge, step spec, test run and touched-file manifest before most of S02's context. The edges are real; their order is insufficiently sensitive to the current task.

**Requirement:** retain the person's basket and improve the recommendations around it.

- Consider the selected piece, current feature, explicit problem and relation meaning before reference weight and lexical tie-breaks.
- Preserve prior-piece context when it supplies an actual dependency; explain why it matters.
- Distinguish related candidates from assessed missing requirements, required supporting evidence, and declared knowledge gaps.
- Suggestions never silently enlarge the basket or rewrite the person's proposal. Required dependencies of an attached knowledge packet must be disclosed in the preview.
- Mark unresolved applicability and coverage instead of treating connectedness as relevance.

**Acceptance examples:** active-piece material precedes equally connected completed-piece material; a genuinely necessary earlier handoff remains available with a reason; the basket survives a refresh; suggested additions are optional and explainable.

## R3. Make preview and delivery a reliable contract

_Implemented: frozen context and handoff hashes; complete required-read artifacts for large messages;
whole-packet batching including headers and receipt instructions; full-source fingerprint revalidation;
guarded history and stable-ID retry. A pre-output inbox rewrite records an uncertain attempt, never confirmed
receipt. Consumer-reported read acknowledgements require matching hashes, including the artifact's content
hash. Original content and attempt history remain available. Functional and browser verification are recorded
in CONTINUE.md; actual Claude receipt is not established by those tests._

**Observed:** the preview exposes the composed Markdown, while `deliver` later calls `fit_context` under a shared hook budget. A large sample composed to 28,135 characters and was reduced to 8,100 by the fitting function. Several actions share a delivery budget. The inbox marks actions delivered before emitting hook output, so the marker is an at-most-once handoff record, not proof of agent receipt.

**Requirement:** retain a reviewable, reproducible record of what was submitted and what was actually handed over.

- Distinguish a candidate preview from the final delivery payload. If the UI promises "exactly", freeze and hash the exact final body and preserve it through delivery.
- Account for hook wrapper/header overhead and batching before committing that promise. If a packet does not fit, split or defer whole packets; never silently truncate the person's request or a claim's conditions, qualifications, evidence, or gap warning.
- Recompose or revalidate when source files change between preview and send; expose any changed payload before submission.
- Show queued / handed over / acknowledged / failed or uncertain as distinct states. State clearly that the current bridge hands over with the person's next chat message.
- Keep the original action and final payload accessible. Use stable action IDs and explicit acknowledgement/reconciliation so an interrupted handoff can be investigated or retried without accidental duplicate execution. Do not claim exactly-once execution from a local inbox rewrite.

**Acceptance examples:** a delivered body matches its advertised hash; large and batched briefs have disclosed omissions or separate delivery; source changes invalidate a preview; a crash between inbox rewrite and hook emission is shown as an uncertain handoff rather than confirmed receipt.

## R4. Measure human legibility alongside geometry

**Observed:** the organic overview is calm and distinctive. At the fitted demo scale, several labels are small and phase annotations are faint. The list view communicates progress more directly. These observations do not argue for removing the graph, themes, animation vocabulary, or product views.

**Requirement:** evaluate the existing visual ambition with meaningful user tasks as well as overlap, clearance and crossing checks.

- Check reading and navigation in the narrow chat-side pane as well as a full-width viewport.
- Verify that people can distinguish lifecycle states, find a selected element's evidence, and assemble a brief without relying on the author explaining the marks.
- Keep essential state and meaning accessible through text and keyboard interaction. Check reduced motion and readable label sizing.
- Treat geometric cleanliness and successful task completion as separate evidence; passing one does not establish the other.

**Acceptance examples:** a person can identify what needs attention, explain a selected relation, and review the context that will be handed over in both intended viewport sizes.

## Integration follow-up

[CARAMEL.md](CARAMEL.md) retains the local investigation and a conditional architecture for **underlying domain-claim assessment only**. Ordinary evidence/dependency tracking stays in Itinerary. Build this integration only when a concrete task demonstrates the need; discussion alone does not put it next. No runtime integration has been built.

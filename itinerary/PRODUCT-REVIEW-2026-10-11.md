# Grex product review — 2026-10-11

This is a new assessment, not a replacement for the owner's accepted requirements in REVIEW.md. Recommendations below have not been approved as implementation tasks. Preserve both the broad software-understanding/intent-steering ambition and manual selection as a first-class way to work.

## Assessment boundary

Reviewed the current design, model, action/change, investigation, stage integration, research/Caramel and testing documents; inspected the supporting implementation; used a separate local viewer to examine the pipeline, emerging code map, file connections and skeleton comparison. The committed baseline was `86b4a52` on `graph-mode`. `app.js`, `graph.js`, `lens.js`, `style.css` and `test_structure_map.cjs` were unfinished working-tree changes belonging to ongoing work. Code-map observations are provisional. This review does not change those files.

The affected structure checks passed: 12 Python tests and 6 JavaScript tests. These establish bounded model/layout behavior, not human comprehension or the correctness of an agent's explanation. I did not repeat the entire regression suite, run a live Claude Change, generate views through a fresh Jacquard build, or conduct a first-time-user study. Existing documents explicitly leave those real-workflow checks open.

## Overall judgment

The product direction is coherent. Grex can give a person a way to understand and steer software through intentions, behavior, decisions and evidence, while the coding agent handles implementation. The two modes belong together: Jacquard supplies a deliberate build process and recorded intent; existing-software analysis supplies ways to inspect what is actually there. Shared views can connect a proposed architecture to a skeleton and later to implementation evidence.

The current implementation has a more convincing foundation for that than a standalone graph browser. In particular, it connects code to intent, treats investigations as questions rather than fixed file selections, and preserves reviewed handoffs. However, its components are better demonstrated than its complete user outcome. It is ready for serious supervised testing. It is not yet demonstrated that a non-specialist can consistently understand an unfamiliar app, choose a sound change and confirm the resulting behavior through it.

The greatest risk is becoming an attractive interface to the project's documents and files while leaving the difficult translation—user behavior to relevant code, evidence to justified explanation, proposed change to verified outcome—to the user or an invisible agent conversation. That translation is the product's central job.

## Who it should serve and what counts as success

The primary user is a product owner, founder or domain expert working with a coding agent. They know what they want and can judge tradeoffs in their domain; they need not know the relevant modules, programming language or framework. A developer can also benefit, but developer success alone does not establish success for the stated audience.

| Concrete job | What the person should be able to do | Current assessment |
|---|---|---|
| Understand an unfamiliar existing app | Ask what happens during a familiar user action; see the important steps, conditions and unknowns; follow evidence if needed | Natural-language investigations are present. The emerging code map provides orientation. Quality on ordinary unfamiliar repositories remains unproven |
| Diagnose and request a behavioral change | Describe a symptom, inspect a supported explanation, supply their knowledge, send a reviewed request, confirm the result | Investigation, Brief and receipts are present. Structured Change works for selected Jacquard intent formats. A real complete agent roundtrip remains open |
| Build a new app with Jacquard | Understand choices before approval and behavior before coding; know what the skeleton is intended to test | Shared stage designs and planned/implementation views are present. A fresh build producing useful views at the correct gates remains open |
| Resume or review agent work | Identify current work, pending decisions and the grounds for completion; recover the reasoning behind a change | The stage overview, shared header, trail and evidence lens help. Completion semantics still need sharper distinctions |
| Assess a consequential research claim | Inspect the precise claim, evidence, conditions, review provenance and gaps | Optional research-only Caramel projection exists. Adapter behavior was checked; domain truth and practical research benefit are separate questions |

These are compatible use cases. The priority is proving their connecting workflows, not reducing the intended scope.

## What is working conceptually and concretely

**Intent is a sensible control surface.** The user can judge “items without an expiry date should still be listed” much more readily than a source patch. Keeping implementation with the coding agent and giving the person a reviewable request is an appropriate division of responsibility. The bounded edit contracts and Brief fallback are honest about what can currently be edited directly.

**The file lens connects implementation to purpose.** Selecting `expiry.py` in the demo shows its import of `models.py` and calls/imports from `test_expiry.py`, alongside references to an assumption, an evaluation criterion and a slice plan. This is substantially more useful than drawing imports alone. It provides a route between why something exists, where it is implemented and what purports to check it. A recorded test relationship still does not prove adequate coverage, but the connection is valuable.

**Investigation has the right scope boundary.** The current prompt explicitly accepts a problem without selected elements. A selection is a starting pointer, not a fence: the agent may read whatever repository files the question requires, while writing only investigation artifacts. It must report when the code contradicts the stated problem. Do not replace this with a workflow that requires the user to know the right file in advance. Manual selection remains useful when the user does know where to point.

**Handoff reliability has received substantive engineering.** Frozen previews, hashes, complete attachments for large contexts, source-change checks, deliberate Send and distinct receipts make the basket meaningful. These protect a concrete user promise: the context reviewed should be the context submitted. The remaining consumer/execution boundary is correctly described as uncertain rather than hidden.

**The skeleton comparison is unusually candid.** The observed view says that SQLite declarations exist but the supplied source slice does not establish the reported browser route or recipe client. It explicitly says implementation evidence does not prove runtime behavior. Preserve that candor and surface its most consequential result earlier.

**Plain mode corrects an important assumption.** An existing repository should not receive invented Jacquard phases. Its structural model and recent-change metadata can be useful without assigning a pipeline lifecycle to every file. The code map is still being finished; avoid treating its current styling or interaction as the final design.

## The most important unresolved product issues

### 1. A file map cannot carry the behavior-understanding promise by itself

Folders, imports, static calls and connection counts answer structural questions. They do not establish the actual sequence when a user saves an item, the condition that excludes it from a list, what happens on restart or which state transition is invalid. A large node is well connected in the extracted graph; it is not necessarily important to today's question.

The existing question-driven investigation is the correct bridge. Test whether a person can enter “my item disappears when I reload” and receive an explanation that identifies the relevant path, the supported cause or competing hypotheses, and what remains unchecked. That explanation may use a sequence, state or data view, but a short direct answer may also be enough. Do not require a diagram for every question.

The entry points should make it evident that the person can start from a symptom or desired behavior. If a new user thinks they must first locate `store.py`, the product has missed its intended audience even if its graph is excellent.

### 2. Completion, implementation and verification need different meanings

Some current stage completion rules use artifact existence. For example, the skeleton stage's `done` rule asks for `walking-skeleton.md`; `build-state.py` tests matching files. Some earlier stages can also be inferred complete from later evidence. This is useful process reconstruction, but it does not establish an approved decision or a successful runtime experiment.

In the demo the overview marks planning Done, while the skeleton details disclose an unestablished browser-to-database path. The disclosure is good; the two levels can nevertheless communicate different degrees of certainty to a novice. “Proving the foundation works” sounds stronger than “a report exists.”

Keep a compact default, but distinguish recorded completion, approval where applicable, inspected implementation and behavior verified for a named scenario. A short line such as “report present; browser path not reproduced” can carry the important limitation. Source snippets, hashes and detailed checks belong deeper. This is a trust requirement, not a demand for permanent diagnostic clutter.

### 3. Grounded diagrams can still explain the software incorrectly

A cited line proves that a statement or declaration exists. It does not automatically prove the proposed interpretation. A valid sequence diagram can place calls in the wrong order, omit a decisive condition, confuse asynchronous behavior or imply an atomic operation that the implementation does not provide. A visually correct ER or deployment diagram can still misdescribe the effective database or running installation.

The validator and notation/rendering checks are valuable, but they cannot alone establish semantic correctness. Formal-looking diagrams may increase trust precisely when the viewer is least equipped to spot an incorrect interpretation.

Evaluate generated answers against a small set of independently understood scenarios. Include a false user premise, contradictory documents, a dynamic call, stale source, an unimplemented planned component and a test that imports a module without exercising the claimed behavior. The view should remain useful and explicit about uncertainty. The acceptance criterion is whether its answer leads the user to a justified decision, not whether its JSON validates.

### 4. Conservative extraction needs visible, question-relevant coverage

The fact tools correctly document their limitations: Python dynamic targets remain unresolved; the JS/TS tokenizer does not comprehensively resolve aliases, re-exports, namespace calls or advanced syntax; route observations are candidates rather than proof of registration; SQL extraction does not establish the result of running migrations. The structural model also has size and evidence caps.

Those limitations are reasonable for an initial deterministic index. Their product consequence is significant on ordinary modern apps. An absent edge does not prove independence. A clean extraction error list does not prove complete coverage. Centrality in a capped sample is not an objective measure of architectural importance.

Make the relevant limitation visible with the answer, not only in developer documentation. For example: “This flow includes resolved static calls; two dynamic steps remain unchecked.” Continue allowing the investigation to read outside the extracted graph. Do not silently equate index coverage with the agent's accessible repository or with the real application's behavior.

### 5. Jacquard integration should help a decision, not just display an artifact

Reusing the same composer, validator, renderer and evidence panel across stages is the right architecture. A pipeline map explains how work progresses; a product view explains what the resulting software would do. The user needs to understand that distinction without learning internal terminology.

Before architecture approval, a useful candidate view should connect the design to a concrete workload and constraints: which route satisfies the scenario, what the important tradeoff is, and what the skeleton will test. Two plausible C4 diagrams alone may not help a product owner choose. Before implementation, a sequence or screen flow should let them discover a missing rule or error state. After the skeleton, the same question should be answered using observed evidence and explicit remaining gaps.

Prove this chain in a fresh disposable Jacquard project. Confirm that the agent generates or updates useful views when needed, before the decision they are meant to inform. Handcrafted demo artifacts cannot establish automatic stage integration by themselves.

### 6. The change loop needs proof beyond a correct preview

Current Change is a concrete first slice: selected assumption answers, requirement/criterion statements and JSON Schema properties; reviewed field edits; recorded reverse dependencies; reconciliation. It should remain bounded and transparent.

Its impact list follows recorded evidence for at most two hops. It is not an exhaustive semantic forecast. Reconciliation detects file/definition changes and quotes verification artifacts; it does not independently prove the new behavior. Updated test-run paperwork alone is not success.

Run a real request through the user's normal agent session: revise a requirement, inspect the effects, send it, confirm the base check, let the agent apply the correct pipeline path, inspect the result and test the requested behavior. Include a stale preview and an ambiguous target. Also test a plain repository using Brief, because existing projects often lack Jacquard's intent formats. The claim that both modes support intuitive modification is still broader than the demonstrated structured Change implementation.

The next-prompt inbox bridge is a legitimate choice, but the user must understand that Send queues a request for their next Claude message. Ask sounds immediate. Receipts and a plain next-step instruction should prevent uncertainty about who is working, when and where the answer will arrive.

### 7. Progressive disclosure needs discoverable destinations

The shared white page, consistent header and navigation trail improve continuity. However, architecture and research designs live under Problems, and six text actions have different meanings: Note, testing Feedback, Ask, Brief, Investigate and Change. They have legitimate distinct persistence/execution semantics; that does not make their differences obvious.

Clarify the user's destinations within the existing surface: understand the software, inspect build decisions, investigate a symptom and request a change. A simple surface should make its next useful action legible, not merely show fewer controls. The open UX backlog already identifies naming, citation line jumps, selection-clear undo and shortcut discovery. Address those before adding more navigation systems.

The biological map language is distinctive and can remain. Its meaning needs user testing: can somebody distinguish done, current, merely recent and awaiting attention without coaching? Nearly all files can receive recent-change emphasis in a young repository. A recent file should not be mistaken for today's next action. Geometric non-overlap does not establish readable labels or successful orientation in a narrow pane.

The strict design sentence “If two views would answer the same question, one of them is wrong” is too absolute. Different facets or levels can help answer one larger question. Prefer requiring each view to make a distinct useful contribution and keeping the set small. That preserves focus without banning complementary behavior/data views.

### 8. Caramel has a useful but conditional role

The research-only, default-off integration is proportionate. It can distinguish an assertion merely recorded in a document from a precisely bound claim assessed against evidence, with conditions, provenance and failures. Keep assessment axes separate. “Checks pass” should never become a universal truth or applicability badge.

The practical question is whether the assessment changes a decision. A good test uses a claim whose scope or assumptions could alter the chosen design or invalidate a result. For ordinary low-consequence framework exploration, maintaining bindings and assessment artifacts may cost more than it helps. That is a reason for selective opt-in, not for removing the capability or extending it through every coding stage.

The checked adapter does not launch independent research, freshly retrieve remote sources or independently re-establish recorded entailment. The current demo's “No bound results yet” is honest. Test the full research experience on an appropriately scoped claim before investing further. Competitor research is not proof that a provider replacement would improve this workflow.

### 9. Adoption and continuation need a clear operational path

Plain mode introduces a broader audience than a tool embedded in a Jacquard checkout. Test the whole process of opening an unrelated existing repository, building its state, serving its files and connecting its agent session. The builder accepts a target repository, while the normal server is rooted in its installation's parent; the intended setup needs to be clear rather than inferred by a developer. Automatic mode detection also needs evaluation on repositories with coincidentally similar spec filenames.

Documents have drifted. README says the structure map comes next; DESIGN's roadmap still lists some already implemented renderers; REVIEW's historical integration follow-up says no runtime Caramel integration exists; facts/README describes investigation integration as untouched despite the current dispatcher instruction. CONTINUE's top coordination entry describes an earlier completion snapshot. These are understandable during fast development, but future agents read them as instructions.

Maintain one concise current capability/status entry that separates implemented, functionally checked, demonstrated with a real agent and validated with users. Retain historical results as history. Avoid generating another large competing design document.

## Recommended order

1. Finish the currently owned code-map work and make navigation/status meanings consistent. Include the already identified reader line jump, so evidence inspection actually lands at its basis. Do not expand the visualization catalogue as the default next step.
2. Complete one real Jacquard walkthrough from architecture alternatives through skeleton comparison and a reviewed behavioral change. Record where generated views altered a decision, what the agent actually received and what behavior was verified.
3. Complete one ordinary-repository investigation/change walkthrough from a plain-language symptom, with no initial file selection. Include a dynamic or unresolved path and a false premise. Test the setup and agent connection as part of the walkthrough.
4. Have a few people from the intended audience repeat those jobs without author coaching. Watch whether they find the question entry point, understand certainty, know what Send does, recover their place and verify the result. Compare task time, correctness and wrong assumptions with their existing agent workflow.
5. Use a real consequential research claim to test whether the optional Caramel overlay improves an actual decision. Keep its result separate from software correctness and pipeline approval.

The success measure is a person making a better-supported decision or obtaining a correctly verified change with less burden. A completed renderer, larger graph or larger test count is supporting evidence, not that outcome itself.

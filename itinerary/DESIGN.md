# Grex — Design

_Status: living document. Every agent and contributor builds against this. If code and this document disagree,
fix one of them on purpose — don't let them drift._

## 1. What this is

The itinerary started as a progress view for the Jacquard pipeline. It is becoming a **legible model of software
that a person can understand, steer and — step by step — mould**, without being a hardcore programmer.

Two ideas carry it:

1. **Show the slice that matters, never "the whole software".** Software has countless flows and use cases; no
   single diagram captures it truthfully. Every view starts from a selection (a stage, a file, a decision, a use
   case) and shows its neighbourhood, or answers exactly one question about it.
2. **The person moulds the *intent*, Claude carries it into the code.** People change answers, decisions,
   contracts and comments — the things they understand. The pipeline propagates the change through its gates
   (tests, reviews) into code. Nothing changes without the person; everything is undoable (git).

## 2. Principles

- **Facts from files, words from the LLM.** Elements and relations are extracted deterministically (files,
  references, IDs, manifests, later imports/routes/schemas). An LLM may *name, group and explain* — never invent a
  relation. Every relation shown must be traceable to a line in a file.
- **One question per view.** If two views would answer the same question, one of them is wrong. Linked views must
  *add* information to each other, never repeat it (e.g. map = structure/relations, top bar = time/sequence).
- **Selection is the view.** Ego networks, one or two hops, caps with "+N more". No hairballs.
- **Calm by default.** Colour and motion only where they carry meaning (see §5). Unaffected things recede.
- **Simple surface, depth on demand (progressive disclosure).** The default screen shows few things and one
  obvious next step. Complex functionality (lens, basket, Brief preview, likely-missing, layouts, themes) appears
  only when the person reaches for it — a click on an element, an action on a selection — never as permanent
  chrome. Every new control must justify its place on the default screen or live one level deeper. No clutter.
- **Measured legibility.** Layout rules are checked by code (overlaps, clearances, crossings), not by eye alone.
- **Standards where standards exist.** UML diagrams follow **UML 2.5.1 (OMG)** notation exactly; business processes
  across people/roles/organisations follow **BPMN 2.0 (OMG)**; database schemas use **ER crow's-foot**; architecture
  overviews follow the **C4 model** conventions. Our own visual language (organic map, halos) is used only for
  lifecycle and provenance views and never imitates UML.
- **Local and safe.** Localhost only, token-protected actions, project-confined paths, no shell interpolation,
  background work starts only with an explicit Run. Grex owns and can stop that local Claude Code process;
  the approved repository commands and subscription login are checked first. Ordinary browsing launches nothing.

## 3. The core (build this first, keep it small)

### 3.1 Model
A graph of **elements** with **typed relations**, built deterministically by `build-state.py` into `state.json`.

- Elements: stages/steps, pieces, files (documents, contracts, code, tests), decisions (A-NN, ADR-NNN), criteria
  (E-NN), external sources — each with a lifecycle state where one exists.
- Relations: from `connections.json` (links, traceability IDs, manifests like `touched-files.txt`, URLs) plus the
  process flow from `stages.json`. Each relation carries its evidence (file, line, snippet, via-ID).

### 3.2 Views on the model
| View | Question it answers |
|---|---|
| Map — organic (closed oval) / linear (orthogonal rows) | Where are we in the process, and how do the steps relate? |
| Map — 3D helix (in the map menu) | How does the process repeat as the project changes over time? |
| Top bar — planets (phases) and moons (steps), focus+context | How far along are we, and when did what happen / how long did it take? |
| Cell (enlarged node + organic veil) | What is this step, what happened in it? |
| Document lens (ego network) | What does this file draw on, and what builds on it? |

### 3.3 The action primitive (Ask / Brief and pinned Comment implemented)
**Select element(s) → choose a verb → context is composed automatically → routed to Claude.**

- Verbs, in order of introduction: **Ask** ("explain this", "why is it like this?") → **Brief** (see below) →
  **Comment** (pin a note; becomes feedback for the iteration loop) → **Change** (edit intent with impact preview,
  §4 layer B).
- **Brief is the heart of it.** How people actually work with Claude today: they think the problem through, gather
  the context Claude would miss, and hand it over with a solution proposal. The UI supports exactly that:
  1. *Context basket* — select the elements that matter (stages, files, decisions, relations) on the map or in
     the lens.
  2. *What Claude will see* — inspect the composed context (excerpts, relations, states, size) and
     **what it may be missing**: related elements not in the basket, date-based review suggestions and multiple
     definitions. These are candidates from recorded relations and dates, not assessed requirements or conflicts.
     The handoff body is frozen and hashed. Large contexts are complete local attachments, disclosed in the
     preview with an explicit instruction for Claude to read them. A file change requires refreshed review.
  3. *Your knowledge + proposal* — constraints, gotchas, history, "I think we should do X because Y".
  4. *Route* — the composed brief goes through the inbox like any action.
- Routing: the page posts the action (selected element IDs, verb, the person's text, composed context: the
  element's file excerpts, relations, state) to `serve.py`, which appends it to an **inbox**
  (`specs/.pipeline-state/inbox.jsonl`). A Claude Code `UserPromptSubmit` hook attaches pending actions to the
  person's next message in the chat beside the map. The chat stays the conversation; the map is the steering wheel.
- No action executes on its own; Claude acts in the normal session, with the normal gates and permissions.
- **Comment:** open Notes under More options to pin feedback to selected element IDs. Notes persist separately
  in `specs/itinerary-comments.jsonl`, can be resolved/reopened with revision checks, and survive missing anchors.
  All project notes remain inspectable on demand. **Send as feedback** prepares a Brief while preserving the
  current draft, proposal and selection; the normal explicit Send queues it. Notes cannot become model relations
  or approve a gate. The full Change intent / impact preview design is in [CHANGE.md](CHANGE.md).
- **Implemented (backend):** `POST /__action {verb, elements, text, proposal?, state?, preview?}` in `serve.py` (same
  guards as `/__open`, body <= 32 KB); `actions.py` composes the Markdown from the model (deterministic) and computes
  *likely missing* (multiple definitions > date-based review > related context, with selected/current-piece
  relevance ahead of weight within each class). `hooks/itinerary-inbox.sh` attempts delivery via
  `UserPromptSubmit` `additionalContext` (<= 3 whole actions / ~9,000 chars per prompt, headers and receipt
  instructions included). It defers packets that do not fit. `preview: true` prepares the exact frozen body
  without queuing or writing an attachment. Send supplies its hash and a complete-source fingerprint.
  `POST /__actions` provides guarded receipt history, original payloads and deliberate retries with stable IDs.
  An attempted handoff is **uncertain** until a hash-addressed consumer-reported read acknowledgement; even
  that acknowledgement is not independent proof of reading or execution.
- **Shell decision (cost: zero):** Claude Code on the person's existing subscription is the engine — no API keys,
  no SDK that needs one. Default shell = the Claude desktop app's Code tab with the itinerary in its browser pane,
  side by side (one window, no jumping); the page → Claude bridge is the inbox + `UserPromptSubmit` hook, and each
  sent action also announces itself with one short line so the person sees it arrived. Later option: a "single
  window" browser shell with an embedded terminal (xterm.js + a local pty) running the normal interactive `claude`
  CLI, into which the page types composed prompts — same login, same cost.
- **Policy guardrails (checked against the official docs, Oct 2026):** each person signs in to the *unmodified*
  Claude Code with their *own* subscription on their own machine — explicitly allowed. The itinerary must never
  collect, store, relay or share Claude credentials or route one person's subscription for others. No Agent SDK on
  subscription credentials and no `--bare` (it ignores the subscription and skips hooks/subagents). A distributed
  or hosted version would need each user's own API key / provider credentials instead.

### 3.4 One viewer for understanding and building software

The same analysis tools serve two entry points: investigate an existing system from a concrete problem, or
inspect a proposed system while Jacquard builds it. Diagrams are useful before code exists. **Planned design**
means that cited requirements, contracts and architecture documents describe an intention; **Implementation
view** means that cited code and recorded runs support an observation. Approval of a plan never changes that
distinction.

Jacquard uses the shared composer, fact extractors, validator, renderer, evidence panel and context basket at
three points. Architecture produces one planned view for each serious candidate before Gate B and a separate
view of the chosen architecture after finalization. Feature design produces a planned view when one concrete
design question benefits from it. The walking skeleton produces a plan before code, then an implementation
view with an evidence-backed comparison after the run. Missing coverage is explicitly **not checked**; a
source declaration alone cannot prove runtime behavior. These views inform the existing gates and verdicts.

Stage `view_sources` rules in the profile declare where artifacts live. The viewer discovers them on refresh
and offers **Explore design** inside the relevant step. They reuse the existing view switcher, with no extra
default toolbar. Sources are stamped with whole-file hashes after exact citation checks; changed sources make
the view stale and prevent it being drawn until regeneration and review. The stage collection check also
validates comparison coverage and references. Checking file structure or freshness cannot judge whether a
domain claim is sound; that remains the conditional role of Caramel.

The implementation contract is [prompts/stage-view-composer.md](prompts/stage-view-composer.md). The browser
reads saved artifacts; the Jacquard stage orchestrator creates them as part of its normal work. Refreshing the
browser never starts a provider, changes code or decides a gate.

### 3.5 Research as a network of recorded knowledge

Research uses the same viewer with richer **question, option, finding, source and decision cards**, rather than
an undifferentiated graph of dots. `research.network` is our provenance visual language, not UML. Each view
starts from one topic or slice: what the research investigated and recorded, or how recorded findings informed
a choice. These are different aspects of the same network. The source documents stay authoritative; detailed
cards, local citations, model navigation and the context basket reveal depth when requested.

Every connection has evidence for its specific relationship: investigates, records, cites, informs or selects.
**A citation records provenance, not truth.** Findings visibly distinguish recorded claims, unverified claims
and reasoning; a researcher's lean cannot become a selected decision. Source hosts and recorded access dates
appear on cards, with missing dates left absent. A collectively cited source remains attached to the decision
instead of inventing a claim-to-source proof. The conditional Caramel boundary still applies only to assessing
whether an underlying domain claim is sound and applicable. The owner's 2026-10-10 decision confines Caramel
to **optional checks during research**. The opt-in research control and claim-specific assessment overlay
are implemented as described in CARAMEL.md; ordinary research statuses remain separate. Keep reviewer independence, applicability and freshness
inspectable, and leave the remaining Jacquard stages on their existing workflow.

Architecture research companions appear beside design choices, before Gate B; decision provenance appears
after the choice is recorded. Per-slice research companions appear after `knowledge.md` is complete. The
orchestrator composes them after each restricted researcher returns, preserving those agents' scopes. They use
the same source stamps, validation and stale-source refusal. No external web page is fetched by the viewer.
See [prompts/research-view-composer.md](prompts/research-view-composer.md).

## 4. Outer layers (each only after the previous one proves itself)

- **A. Ask / Comment** via the action primitive.
- **B. Change intent with impact preview.** Edit an answer, decision, contract or criterion in the UI; the lens
  shows what it affects (contracts, criteria, tests, code) *before*; apply → Claude runs the iteration loop for
  exactly that delta; the same view shows what actually changed *after*.
- **C. Software views of the product being built** (not only the pipeline): structure (C4: context, containers,
  components), behaviour per use case (UML sequence or activity diagrams, one use case at a time), and state
  (UML state machines for specific entities/screens), business processes (BPMN 2.0), data (UML class / ER crow's-foot),
  deployment (C4 deployment) — from code facts plus LLM labels; strictly to those standards. Change/impact (layer B)
  is not a diagram type but an overlay on these views (before/after, halos).
  - **Problem-scoped views** are the main use: start from a problem (bug report, failing test, log line), find
    the entry points from code facts, and compose only the views that answer the questions about *that* problem.
    Example — a banking app double-charges / mis-rounds invoices: a UML sequence diagram of "create invoice"
    through exactly the components it touches; a UML state machine of `Invoice` with the faulty transition marked;
    the lens on the amount's lineage (calculation, rounding, currency conversion, file + line); traceability to
    the specs/decisions/tests that should protect it ("no test covers rounding" is a finding). These elements
    feed a **Brief** (§3.3), whose "likely missing" check surfaces e.g. an unlinked config file with the rounding
    rule. The investigation's views are saved with it and can be regenerated after the fix.
  - Requires per-language fact extractors (imports, calls, routes, schemas; optionally logs/traces) — engine
    work, once per language, not per application. The LLM chooses and labels facts; it never invents relations.
  - The agent that composes these views follows **`prompts/view-composer.md`**: procedure (problem → hypotheses →
    questions → entry points → one notation per question → evidenced view spec → self-check → brief basket +
    likely missing), the question→notation table, UML 2.5.1 / C4 notation rules, size limits, and the JSON view
    specification the UI renders. It outputs specs, never drawings, and never edits code.
- **D. Domain-claim assessment, when needed.** Inspect whether the external/domain assertions behind a
  requirement, calculation or rule are sound and applicable to the selected task. **Caramel is the candidate
  optional local provider for this role only**; ordinary repository evidence and dependency tracking stay in
  Grex. See [CARAMEL.md](CARAMEL.md) for the conditional boundary and observed prerequisites. The bounded research-only adapter projects explicitly bound Caramel results without importing a default provider dependency. Reveal it from the relevant selection, with no new permanent chrome. Assessment and applicability
  remain separate from lifecycle state.

## 5. Visual language

- **Lifecycle states are universal** (engine, not Jacquard): done · working now · waiting for you · up next ·
  partly done · not started · skipped.
  - Done = hard-baked: solid black disc + crisp ring; no halo, no motion.
  - Still relevant = organic halos: working now = blue, living (breathes); waiting = amber with ripples;
    up next = turning orbit; partly done = growing wedge; attention = trembles (escalates with urgency).
  - Not started = small grey; skipped = dashed outline.
  - Only "working now" and "waiting for you" carry colour; motion only where it means something.
- **Contrast UI:** organic, biological map; precise, modern chrome around it (Geist / Geist Mono, self-hosted,
  OFL). The map is always a white sheet.
- **Connectors** must read as one geometric family per layout: linear = orthogonal lanes with one shared corner
  radius; organic = polar routing (radial segments + concentric arcs around one pole, one shared fillet radius).
  Near neighbours reuse the flow line instead of adding a connector.
- **Hover:** the affected parts stay full strength; everything else recedes strongly (≈10–20 %).

## 6. Engine vs profile

- **Engine** (universal): model building, views, visual language, action primitive, checkers.
- **Profile** (per pipeline/product): `stages.json`, `connections.json`, the state-derivation rules for its files.
  Jacquard is the reference profile.
- Rule: **nothing profile-specific in engine code.** Split into two repositories only when the engine has a second
  real user or needs its own release cycle; until then one project, cleanly separated.

## 7. Non-goals (for now)

- A single auto-generated diagram of "the whole software".
- Editing code directly in the UI.
- Background or autonomous Claude runs triggered by the page.
- Multi-user live sync (collaboration is sequential via git; see "Who's driving").

## 8. Roadmap

1. Core model, lens Code/Sources and Ask/Brief are implemented. The saved UI was completed and verified on
   2026-10-09 under **simple surface, depth on demand** (collapsed basket chips, proposal, context and missing
   suggestions). [CONTINUE.md](CONTINUE.md) records the verification and next work; [CLUTTER-REVIEW.md](CLUTTER-REVIEW.md)
   records proposals for the surrounding controls, without applying them wholesale.
2. Handoff and task-relevance requirements (§10 / REVIEW.md) are implemented: frozen-body review, whole-content
   delivery, honest receipts, complete-source change detection and piece-aware suggestions. Maintain these
   contracts while adding verbs; continue measuring human legibility separately from functional checks.
3. Layer A: **Comment** implemented as pinned notes with explicit feedback submission through the normal bridge.
4. Layer B: **Change intent** with impact preview — first version implemented (assumption answers, requirement/criterion
   lines, JSON Schema properties; impact paths, reviewed send, reconciliation). Next: one real end-to-end run.
5. Layer C: software views of the product (C4, UML 2.5.1, BPMN 2.0, ER), one view type at a time. Groundwork (fact
   extractor, view-spec validator, renderer) is merged. **Problem-scoped views are wired into the page (2026-10-10):**
   problem records (`problems.py`, `specs/problems/<id>/`), one header control "Problems ▾", a view row under the header
   only while a problem is active, the white view sheet with evidence and `model_ref` → cell/lens, and the reviewed
   verb `investigate` that has Claude compose and validate the specs (README "Problems and their views"). Next: one
   real investigation end to end; renderers for activity/class/ER/deployment/lineage; regenerate views after a fix.
6. Layer D is demand-driven: a concrete underlying domain-claim problem can pull Caramel forward. There is no
   unconditional Caramel implementation milestone.

## 9. Open questions

- Inbox delivery: hook-only, or also a "send to chat" affordance in the desktop app? (Decided: hook + a one-line
  announcement; embedded-terminal shell later.)
- Which element types may be changed in layer B, and which stay read-only?
- How far can product views (layer C) be derived from code facts alone before LLM labelling is needed?

## 10. Accepted quality requirements and integration assessment

[REVIEW.md](REVIEW.md) records the accepted 2026-10-09 feedback and concrete acceptance examples. These are
quality requirements for subsequent work, not a statement that the current code already satisfies them:

- **Evidence semantics:** distinguish observed declarations, heuristic warnings, proposed inferences and confirmed
  assessments. Duplicate IDs and file dates alone do not establish contradictions or invalidity. Keep inferred
  interpretations outside the deterministic base graph.
- **Task relevance:** recommendations respect feature/piece identity, applicability and relation meaning. Preserve
  the person's manual selection and explain suggested additions and required supporting context.
- **Reliable handoff:** distinguish candidate context from the final payload, preserve complete claims and their
  qualifications, make final previews reproducible, and expose queued / handed over / acknowledged / uncertain
  receipt states. A local inbox marker does not prove agent receipt.
- **Human legibility:** evaluate reading, state recognition, evidence inspection and Brief composition in the
  intended viewport sizes alongside geometric layout checks.

Manual selection remains a first-class workflow, and the full software-understanding and intent-steering scope
in layers A–D is retained. The review did not authorize replacing selection with automatic context gathering or
reducing that scope.

[CARAMEL.md](CARAMEL.md) reserves an optional provider for underlying domain-claim assessment only. Its technical
boundary is conditional on a demonstrated need; it is not the next task by default. Read the observed contract
gaps before treating a stored `verified` label or existing packet as assessed context.

# Itinerary — Design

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
- **Standards where standards exist.** UML diagrams follow **UML 2.5.1 (OMG)** notation exactly; architecture
  overviews follow the **C4 model** conventions. Our own visual language (organic map, halos) is used only for
  lifecycle and provenance views and never imitates UML.
- **Local and safe.** Localhost only, token-protected actions, project-confined paths, no shell interpolation,
  nothing runs in the background on the person's behalf.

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
| Map — organic (owner's hand-drawn stroke) / linear (orthogonal rows) | Where are we in the process, and how do the steps relate? |
| Top bar — planets (phases) and moons (steps), focus+context | How far along are we, and when did what happen / how long did it take? |
| Cell (enlarged node + organic veil) | What is this step, what happened in it? |
| Document lens (ego network) | What does this file draw on, and what builds on it? |

### 3.3 The action primitive (next to build)
**Select element(s) → choose a verb → context is composed automatically → routed to Claude.**

- Verbs, in order of introduction: **Ask** ("explain this", "why is it like this?") → **Brief** (see below) →
  **Comment** (pin a note; becomes feedback for the iteration loop) → **Change** (edit intent with impact preview,
  §4 layer B).
- **Brief is the heart of it.** How people actually work with Claude today: they think the problem through, gather
  the context Claude would miss, and hand it over with a solution proposal. The UI supports exactly that:
  1. *Context basket* — select the elements that matter (stages, files, decisions, relations) on the map or in
     the lens.
  2. *What Claude will see* — a preview of exactly what gets attached (excerpts, relations, states, size) and
     **what it is likely missing**: related elements not in the basket, stale artifacts, contradicting decisions
     (derived from the relation graph, not guessed).
  3. *Your knowledge + proposal* — constraints, gotchas, history, "I think we should do X because Y".
  4. *Route* — the composed brief goes through the inbox like any action.
- Routing: the page posts the action (selected element IDs, verb, the person's text, composed context: the
  element's file excerpts, relations, state) to `serve.py`, which appends it to an **inbox**
  (`specs/.pipeline-state/inbox.jsonl`). A Claude Code `UserPromptSubmit` hook attaches pending actions to the
  person's next message in the chat beside the map. The chat stays the conversation; the map is the steering wheel.
- No action executes on its own; Claude acts in the normal session, with the normal gates and permissions.
- **Implemented (backend):** `POST /__action {verb, elements, text, proposal?, state?, preview?}` in `serve.py` (same
  guards as `/__open`, body <= 32 KB); `actions.py` composes the Markdown from the model (deterministic) and computes
  *likely missing* (contradiction > stale > neighbour); `hooks/itinerary-inbox.sh` delivers via `UserPromptSubmit`
  `additionalContext` (<= 3 actions / ~9,000 chars per prompt - the hook cap is 10,000 - each once). `preview: true`
  returns the composed context without queuing, for the "what Claude will see" panel.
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

## 4. Outer layers (each only after the previous one proves itself)

- **A. Ask / Comment** via the action primitive.
- **B. Change intent with impact preview.** Edit an answer, decision, contract or criterion in the UI; the lens
  shows what it affects (contracts, criteria, tests, code) *before*; apply → Claude runs the iteration loop for
  exactly that delta; the same view shows what actually changed *after*.
- **C. Software views of the product being built** (not only the pipeline): structure (C4: context, containers,
  components), behaviour per use case (UML sequence or activity diagrams, one use case at a time), and state
  (UML state machines for specific entities/screens) — from code facts plus LLM labels; strictly UML 2.5.1 / C4.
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
- **D. Knowledge layer** (idea only, not planned yet): verified findings and their applicability conditions as one
  more relation type in the lens.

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

1. Finish current work: lens step 2 (Code + Sources), polar routing in the organic map.
2. Core: formalise the model contract (`state.json` schema doc), then the action primitive + inbox + hook; first
   verb **Ask**, then **Brief** (context basket + "what Claude will see / is missing" + proposal).
3. Layer A: **Comment** → feedback into the iteration loop.
4. Layer B: **Change intent** with impact preview (own design round first).
5. Layer C: software views of the product (C4 / UML 2.5.1), one view type at a time.

## 9. Open questions

- Inbox delivery: hook-only, or also a "send to chat" affordance in the desktop app? (Decided: hook + a one-line
  announcement; embedded-terminal shell later.)
- Which element types may be changed in layer B, and which stay read-only?
- How far can product views (layer C) be derived from code facts alone before LLM labelling is needed?

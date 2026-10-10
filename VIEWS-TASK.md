# Task for a parallel assistant — Layer C groundwork (problem-scoped views)

**Where:** work ONLY in this worktree `C:\Users\Admin\Documents\Programming\AGENTIC_PIPELINES\jacquard_sober_views`
(branch `views-layer`, based on cba9f89). Never touch the sibling folder `jacquard_sober` (two other agents are
working there on branch `graph-mode`: Change intent, and a map-chrome declutter). Commit on `views-layer` only;
do not push, do not merge. If you run the itinerary server, use port **8766** (8765 is taken).

**Read first:** `itinerary/DESIGN.md` (§2 principles — esp. "Facts from files, words from the LLM", "Simple surface,
depth on demand", standards: UML 2.5.1 / C4), §4 layer C (problem-scoped views, banking example),
`itinerary/prompts/view-composer.md` (the agent prompt + the JSON **view specification** format and notation rules),
`itinerary/MODEL.md`, `itinerary/CONTINUE.md`.

**Build (new files only, so it can merge cleanly later):**
1. `itinerary/facts/python_facts.py` — deterministic code-fact extractor for Python (stdlib `ast`): modules,
   imports, functions/classes with `path:line`, call edges (best-effort, unresolved calls marked as such),
   Flask/FastAPI-style routes if present, enum/state-like fields (e.g. `status = "pending"` assignments,
   `Enum` classes). Output JSON facts `{id, kind, path, line, ...}` as view-composer.md §1 expects. Run it on
   `itinerary/demo/src` + `itinerary/demo/tests`. Unit tests in `itinerary/facts/test_python_facts.py`.
2. `itinerary/views/viewspec.py` — validator for the view specification JSON (view-composer.md §5–§7): allowed
   element/edge kinds per notation, evidence present (or item in `uncertainties`), `inferred` items carry reason +
   confidence, size limits, exactly one initial pseudostate per state-machine region, transition labels
   `trigger [guard] / effect`, typed + ordered sequence messages, guards on decision branches, C4 relationship
   descriptions. Unit tests with valid and invalid examples.
3. `itinerary/views/render.js` + a small standalone page `itinerary/views/index.html` — renders a view spec as
   clean SVG in **standard UML 2.5.1 notation** (sequence: lifelines, activation, synch/asynch/reply arrows,
   alt/opt/loop fragments; state machine: initial pseudostate, rounded states, final state, labelled
   transitions) and C4 container/component boxes. Use the itinerary's visual chrome (white sheet, Geist type from
   `itinerary/fonts/`, thin ink lines) but never deviate from UML meaning. Highlights and `inferred` edges styled
   distinctly; evidence on hover (path:line + snippet). Start with sequence + state machine; C4 if time allows.
4. Two hand-written example view specs for the demo (e.g. "What happens when an item is added?" as a sequence,
   "Which states can a pantry item be in?" as a state machine), each validated by `viewspec.py`, evidenced from
   the facts in step 1 — no invented relations.

**Rules:** stdlib Python; no network/provider calls; no new permanent chrome on the main itinerary page (this is
a standalone page for now — integration comes later via the "depth on demand" rule); small, clean commits with
clear messages; document what you built + limitations in `itinerary/views/README.md`.

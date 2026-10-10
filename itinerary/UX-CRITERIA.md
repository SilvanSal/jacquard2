# UX test criteria — and the first browser round

_2026-10-10, Claude. A checklist for ergonomic testing of the viewer, followed by the results of one in-browser round
on the demo (isolated inbox/notes/feedback; 1280 × 800, 600 × 800). Functional findings, not a first-time-user study._

Guiding rule (DESIGN.md): **simple surface, depth on demand.** Every criterion below serves one question:
*can someone always tell where they are, how they got there, and how to get back — without extra chrome?*

## The criteria

Each item is pass / fail / n.a. per screen. "Level" = any layer you can open: phase, piece, step, lens, detail
panel, design/problem collection, diagram, evidence card, file reader, composer, dialog.

### A. Orientation — where am I?
- **A1** At every level, one glance shows the path from the overview to here (e.g. *Map › Design › Candidate A*).
- **A2** "You are here" and "the work is here" (live phase) are visibly different signals, never the same label.
- **A3** Indicators agree with each other: phase bar, header button, view strip and panel title name the same place.
- **A4** The URL describes what is on screen; reloading or sharing it lands exactly there — and a clean URL lands on
  the clean overview (remembered state never overrides an explicit link).
- **A5** Labels never overlap, truncate to meaninglessness, or drift away from the mark they label (at any width,
  during and after animations, after switching tabs).

### B. Reversibility — can I get back?
- **B1** Every level has a visible way out, labelled with where it goes ("← Diagram", not "← Map" when it returns to a diagram).
- **B2** Escape goes up exactly one level, every time, until the overview; it never skips or does nothing silently.
- **B3** Browser Back behaves like Escape/“up” everywhere (List, Graph, diagrams, reader) — never leaves the app early.
- **B4** Every mode you can enter (design, problem, lens, focus highlight) has an explicit exit in the same control that entered it.
- **B5** Destructive or bulk actions (clear selection, resolve, delete) either confirm or offer Undo; drafts survive closing.
- **B6** Preferences (layout, theme, List/Graph) can be switched back from the place they were set.

### C. Commands — are they all there, and findable?
- **C1** Every action is reachable by a visible control; keyboard shortcuts are extras, and are listed somewhere (e.g. `?`).
- **C2** One name per concept across the page (Problems vs designs, Note vs Feedback vs Ask vs Brief, piece vs slice).
- **C3** Hover-only affordances (the selection **+**) also work by focus/keyboard and don't cover content.
- **C4** Floating controls never cover other controls or content at any supported width.
- **C5** Following evidence lands on the cited place (file *and* line), not just the file.

### D. Simplicity and cleanliness
- **D1** The default surface shows only: project, phases, where the work is, what's next. Everything else on demand.
- **D2** No permanent chrome for test-only or rarely used tools.
- **D3** No raw internals in user text (folder names like `slices/`, IDs, "valid view", "inferred" without explanation).
- **D4** Consistent visual language between List and Graph (same colours mean the same thing; no jarring theme flip).
- **D5** Overflowing rows (view tabs, file lists) degrade gracefully: wrap, collapse or scroll with a visible cue.

### E. Feedback and robustness
- **E1** Every action gives visible confirmation; loading, empty and error states say what to do next.
- **E2** No console errors; interrupted animations (hidden tab, quick double clicks) settle in the correct final state.
- **E3** Works at 1280 and 600 px, keyboard-only, and with reduced motion.

## Round 1 results (2026-10-10)

### Priority 1: orientation and reversibility (what makes people get lost)

| # | Criterion | Finding |
|---|---|---|
| 1 | B4 | **No way out of a stage design.** Problems get *Stop showing this problem*; stage designs (`problems-ui.js` menu, `p && !designActive`) get nothing. Escape returns to the *Map* tab but the views strip and "Design: …" header stay for the whole session. |
| 2 | A4 | **Remembered state overrides a clean link.** Opening `?state=demo/state.json&view=graph` re-opened the last problem *and its diagram* from sessionStorage, while the address bar kept the clean URL. The page and its URL disagree; there is no "fresh start" link. |
| 3 | B3 | **Browser Back leaves the app from Graph and diagrams.** List navigation uses `pushState` (Back works), but the List/Graph switch, lens, design/problem and view changes use `replaceState`: Back exits to the previous site. |
| 4 | C4 | **The Feedback button covers the map's Zoom out / Zoom in / Fit** (measured at 600 px and 1280 px) and the last column of content in List (e.g. "Working · 19 min"). |
| 5 | A5, E2 | **The phase bar's drawing desyncs from its buttons** when the focus animation is interrupted (hidden tab/pane). The dots stay at mid-animation positions while the labels finish: step labels overlap ("Che Res Bu Rev Hand…"), "05 Build" sits far from its dot, and **clicking a dot opened the wrong phase** (clicked 02, got 03). Cause: `drawOrbits` measures segments each rAF frame, but nothing redraws when the CSS `flex-grow` transition ends; the ResizeObserver watches only the bar, whose size doesn't change. |
| 6 | A2 | **"Phase 5 of 6 · Working" reads as "you are here"** but always shows the live phase, also while you look at phase 3 or a design. |
| 7 | A1 | **No trail anywhere in Graph.** The deepest path (map → design → diagram → evidence → file reader) is five layers with no indication of the chain. List has a partial one (↑ phase, ‹ back). |

### Priority 2: wrong labels, missing undo, hidden commands

| # | Criterion | Finding |
|---|---|---|
| 8 | B1 | The file reader's back button says **‹ Map** but returns to the diagram you came from. |
| 9 | C5 | Evidence cites `candidates.md:18`, but the reader opens at the top of the file; `openReader(path)` takes no line. |
| 10 | B5 | **Clear selection (×)** removes everything at once, with no Undo; individual chips are removable, but that doesn't help after the clear. |
| 11 | B2 | Graph Escape: 1st closes the panel, 2nd leaves the lens, the **3rd does nothing**; the focus highlight (dimmed map) stays until you click empty canvas. |
| 12 | C1 | Shortcuts (B, Shift+click, + / − / 0, arrows, Escape) are listed nowhere on the page. |
| 13 | C2 | The **Problems** menu also holds *Stage designs*; "6 valid views" is internal wording. |
| 14 | C2, D1 | Six ways to leave text: Note, Feedback, Ask, Brief, Investigate…, Change…. Note vs Feedback vs Brief is unclear to a newcomer. |
| 15 | D2 | **Feedback** (testing tool) is permanent chrome on every page. |

### Priority 3: polish

| # | Criterion | Finding |
|---|---|---|
| 16 | D3 | The lens labels show raw folders, truncated: `slices/`, `S01/ Add and list pa…`. |
| 17 | D5 | The views strip overflows (7 tabs; "Recipe A…" cut off) and is squeezed into the List sidebar with a scrollbar. |
| 18 | D4 | List is dark, Graph is light: the whole page flips when you toggle. Check whether that's intended. |
| 19 | C3 | The hover **+** sits on top of the row's status text ("Done"). |

**Passed:** List navigation (↑ phase, ‹ back, piece ‹ ›, Back button, deep links); evidence card → Escape → diagram
→ Escape → map; the selection tray (count, chips, per-chip remove); the Feedback panel (Escape closes only the
panel); the narrow List layout; the problem diagrams at 600 px.
**Not covered this round:** Ask/Brief/Change send flows, notes resolve/reopen, research checks, keyboard-only pass, reduced motion.

## Status after the first fixes (2026-10-10)

- **Fixed:** #1 (Map crumb + "Stop showing these designs"), #2 (the URL is the only memory; a clean link opens the
  clean overview), #3 (one history entry per level; Back = Escape = second-to-last crumb), #4 (map controls clear of
  the Feedback button), #5 (phase bar redraws when its segments settle), #6/#7 (the trail below), #8 (the reader's
  back button names its destination), #11 (the last Escape clears the dimmed highlight), #15 (Feedback only with
  `serve.py --testing`). Browser-checked at 1280 and 600 px; the full Python, UI, model and hook suites pass.
- **Open:** #9 reader line jump, #10 undo for clear selection, #12 shortcut list, #13/#14 naming of menus and the
  ways to leave text, #16–#19 polish.
- **Judgment calls:** the evidence card is a popover, not a trail level (Escape still closes it first; Back skips
  it). The trail follows the path taken: a step opened straight from the map reads "Map › step"; from its phase card,
  "Map › 05 Build › step".

## Proposal: one trail line (A1, A2, B1–B3 together)

Keep the surface; repurpose the line that already exists under the phase bar ("Phase 5 of 6 · Working").

- **On the overview** it stays exactly as today: the live status.
- **One level or more deep** it becomes the trail. Each crumb except the last is a link one or more levels up:
  `Map › 05 Build › Building it, tests first`
  `Map › Design: Choosing how to build it › Candidate A › candidates.md`
  The live phase stays visible as the blue dot in the phase bar, so the two signals no longer share a label.
- **One rule for going up:** Escape, browser Back, and the last-but-one crumb all do the same thing (go up one level).
  Every level pushes one history entry, as List already does.
- **Leaving a mode** = clicking *Map* in the trail. That also closes a design/problem, which removes the need for
  separate exit items (fixes #1).
- **No new controls:** no sidebar, no extra panel, one line of text that's already on screen.

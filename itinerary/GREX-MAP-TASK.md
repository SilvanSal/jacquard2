# Task: the pipeline map shows its loops — an oval in 2D, a helix in 3D

_2026-10-11. Owner-approved direction; do this after GREX-LOOP-TASK.md's current work lands (both touch graph.js).
Keep the surface simple (DESIGN.md: depth on demand); reuse the existing node drawing, typography and interactions._

## Why
The pipeline has two loops: phase 05 repeats for every piece ("every piece · 1 of 3 done"), and after 06 the work
returns to the start ("then the next change"). The **linear** layout already shows both. The **organic** layout is an
open S-curve that hides them behind small "↻" labels. And no loop starts from the same point twice: each pass is a new
state of the project, which a flat drawing cannot show.

## 1. Organic becomes an oval (graph.js, the organic layout path)
- One closed track read clockwise from 01 to 06; after 06 a quiet return line labelled "then the next change" closes
  the loop back to 01.
- Phase 05's per-piece loop is a small inner ring attached to its stretch of the track, carrying the piece count.
- Relations between steps are drawn as chords through the oval's empty interior (simpler routing than today's curve);
  keep the even-angle fan-out (`hubFan`), names clear of bodies, and the window rule (node heights and sizes fixed,
  horizontal spread follows the window width).
- Labels, phase region names (capitals), halos, the planet bodies that grow per phase, selection, lens, trail,
  Escape/Back and the key keep working unchanged.

## 2. A 3D helix view ("2D · 3D" in the existing map menu; `?dim=3d`; no new toolbar)
- Vertical axis = time. One full turn of the helix = one pass through the pipeline (the first build, then each
  later change: derive passes from the pipeline state and the change records in `specs/changes/`).
- Phase 05's pieces are a small coil wound around the main helix (one coil per piece).
- Very light horizontal planes separate consecutive passes, labelled quietly ("first build", "change 1", …). The
  current pass is drawn fully; earlier passes fainter below; the next pass as a dotted outline above.
- The nodes are the same planet drawings as in 2D, billboarded (always facing the viewer), scaled slightly by depth,
  back segments lighter. Hover, click (lens), selection (+ / Shift+click / B), trail and Escape work as in 2D.
- Drag rotates around the vertical axis, wheel zooms, the fit icon resets the view; reduced motion respected.
- SVG with a small projection of our own in a new file `helix.js` (no 3D library, no new dependency), deterministic
  for the same state, readable at 600–2560 px.

## 3. Phase tints (2D and 3D)
Each phase gets a very, very light wash of its own colour behind its stretch of the track (six distinct hues, low
enough that the page still reads as white and text contrast is unaffected). The key explains them in one line.

## Done means
Organic shows both loops and stays readable on the demo and on this repository; the 3D view renders the demo's
passes and pieces; `node --check`, `test_structure_map.cjs` (+ new deterministic tests for the oval and the helix
projection) and `python -B -m unittest discover` pass; screenshots at 1280 and 600 px checked.

## Implementation / handoff — 2026-10-11

Built on `graph-mode` after the measured change-loop work. `helix.js` contains deterministic oval geometry,
time projection, pass extraction and per-piece coils; `graph.js` reuses the existing planets, labels, halos,
selection, cells, lens and relation routing. `app.js` supplies the already-generated change records. The map
menu contains 2D / 3D; `?dim=3d` opens the helix. Plain repositories keep their code map.

Drag rotates; Shift+drag pans; wheel/pinch zooms; Left/Right rotates from keyboard focus; Fit / 0 resets.
The current turn fits for legibility, with earlier and possible next turns available by panning or zooming out.
Earlier turns show neutral phase markers and their recorded change label/status. They deliberately do not
reuse today's stage completion or test results as historical facts: those snapshots were never saved. Drafts
and unreadable records do not create passes; retrying a change does not create another pass.

Validation: 310 Python tests pass; the existing 92 UI/diagram JavaScript tests pass; the 13 map tests include
closed clockwise geometry, both loop paths, stable placement, pass ordering/deduplication, depth/rotation,
label clearance (including phase body ornaments and the piece count), and the real repository layout. Browser
checks at 1280 and 600 px cover both layouts, drag and keyboard rotation, reset, Shift selection, step details,
the document lens and returning to the map. Screenshot artifacts are saved in the Codex visualization folder.

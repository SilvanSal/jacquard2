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
- Drag sideways rotates around the vertical axis, vertically tilts the view; wheel zooms, the fit icon resets the view; reduced motion respected.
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

Drag sideways rotates, vertically tilts; Shift+drag pans; wheel/pinch zooms; Left/Right rotates and Up/Down tilts
from keyboard focus; Shift+arrows pans; Fit / 0 resets both camera angles.
The current turn fits for legibility, with earlier and possible next turns available by panning or zooming out.
Earlier turns show neutral phase markers and their recorded change label/status. They deliberately do not
reuse today's stage completion or test results as historical facts: those snapshots were never saved. Drafts
and unreadable records do not create passes; retrying a change does not create another pass.

Validation: 310 Python tests pass; the existing 92 UI/diagram JavaScript tests pass; the 13 map tests include
closed clockwise geometry, both loop paths, stable placement, pass ordering/deduplication, depth/rotation,
label clearance (including phase body ornaments and the piece count), and the real repository layout. Browser
checks at 1280 and 600 px cover both layouts, drag and keyboard rotation, reset, Shift selection, step details,
the document lens and returning to the map. Screenshot artifacts are saved in the Codex visualization folder.

### Follow-up: 3D interaction defects — 2026-10-11

The owner reported inaccessible controls under the browser's “Work with ChatGPT” overlay, broken 3D connections,
and missing tilt. The map controls and feedback launcher now share the lower left. Feedback follows the measured
control width and basket height; its expanded panel stays above the map buttons. The menu opens inward from
that corner. The browser overlay itself is outside this repository.

The helix now projects its track, pass planes and piece coils through the same yaw/tilt camera, pivoted at the
current pass. Tilt is bounded to keep the time axis readable. The 3D relation overlay has its own deterministic
connector routing between projected bodies, with endpoint direction arrows and penalties for crossing bodies
or labels; it no longer uses the flat track's interior/exterior routing. Camera rebuilds redraw active relations
or clear them, so old paths cannot remain behind after reset. The 2D router is retained.

Validation for this JavaScript/CSS follow-up: 107 JavaScript tests pass, including tilt bounds, coherent planes
and coils, connector attachment after yaw/tilt, and label clearance at extreme tilt and different widths.
Browser checks cover mouse tilt, keyboard yaw/tilt, connection redraw, reset clearing stale paths, 2D/3D switching,
and the menu/feedback controls at 600 and 1280 px, including an occupied basket. Browser errors: none observed.
Proof screenshots: `grex-3d-fixes-600.png` and `grex-3d-fixes-1280.png` in the Codex visualization folder above.
No Python files changed; the preceding full Python run passed all 310 tests.

### Follow-up: 3D step detail, oval relations, smooth halos — 2026-10-11

- **Step detail in 3D.** In the helix, a step's files sit on a small sphere round it (helix.js `cellOrbit`), in the
  helix's own yaw/tilt camera: dragging or the arrow keys turn them with the helix while the detail is open (the step
  stays where the detail is). Further back: smaller, lighter, connectors drawn under the body. Names are billboarded and
  placed clear of each other and of the body; the card moves right of the sphere (narrow panes: below it). 2D unchanged.
- **Relations on the oval.** The S-curve router is gone for the oval: each relation is one cubic Bézier, rim to rim,
  leaving and arriving along its step's fanned end direction (inward half-plane, ordered by where the other end lies,
  evenly spaced); a longer h or end angles turned within the fan slot get round bodies and names — no waypoints, stubs
  or dots. 3D draws the same curve lifted into the helix (plan kept, height linear from origin to target step) — the
  separate 3D connector is removed. The code map keeps its own router; linear keeps its lanes. A few lines (≤ 10 %
  at the tightest fit, reported by the test) still touch another lit name where it sits right on the track.
- **Halos.** All halo motion is transform/opacity on the compositor (no SMIL; no `non-scaling-stroke` inside animated
  groups — that blocked compositing); each blurred layer is rasterised once; a shared clock (`--t`) keeps the phase
  across redraws. Measured (headless Chrome, demo, 5 s): main-thread paint 104–196 → 0.1–0.7 ms/s, blur re-raster
  10–13 → ≈0 ms/s, main-thread frames missed ~600 → 0.

### Continuation: finish the crossing router — 2026-10-11

Continued Claude's saved work after `4e159cf` (the WIP routing commit). Its saved uncommitted continuation
passed the pipeline checks but still crossed lines in the dense code-map fixture. The final router keeps the
greedy pass and its single-line repair, then uses bounded forward checking only when those fail: several earlier
departures can move together. The code map can use both bow directions in this recovery; pipeline curves retain
their common bow side. No relations are dropped to pass the checks. Body/name avoidance remains secondary to
line separation. In 3D, a small screen-space bend is allowed when lifting the plan alone would make lines meet.

Routing cost now culls bodies and labels outside each cubic's control-point bounds before sampling; squared
distances replace repeated square roots. The code-map test took about 23 seconds in the final suite versus
59 seconds before this optimization (these are suite timings, not a controlled browser benchmark). Idle route
warming now cancels outstanding idle callbacks and rejects callbacks from an older render/camera generation.

Validation: all 112 JavaScript tests passed. The independent pipeline check covers 432 hover sets / 2,016 lines
on the demo and repository at three widths and three 3D cameras, with no meeting pairs. Code-map checks cover
the overview and two open regions of a seeded 330-file project, including the dense sets that failed before.
The 3D lifting check reports 62 of 504 lines using a screen-space bend; the remainder keep the exact plan.
Syntax and whitespace checks passed. No Python source changed; the preceding Python baseline was 310 passing tests.

Browser verification at 600 and 1280 px: step files rotate and tilt with the helix, the information card stays
readable (below the sphere on narrow screens), file connections open and return to the step, and Close works.
The open detail's halo preserves its shared clock across camera turns; its computed transform continues to
change. No browser errors observed. The headless paint figures above are Claude's measurements, not a repeated
profile in this continuation. Proof screenshots: `grex-3d-detail-600.png` and `grex-3d-detail-1280.png` in the
Codex visualization folder. The router's finite candidate search is tested against these layouts, not a proof
that every arbitrary graph or future camera projection has a crossing-free solution.

### Follow-up: responsive routing and Rhino-style navigation — 2026-10-11

The owner reported another unresponsive page, connections skirting nodes, and asked to orbit around the grabbed
object using Rhino's navigation principles. Curved connection searches no longer run synchronously during hover
or camera changes. `routing-client.js` requests only the active object in `routing-worker.js`; a new hover or
camera cancels the previous worker, and late results cannot overwrite the current view. Each request has a
four-second deadline and a small inline failure message. There is no blocking main-thread fallback. During a
drag, saved route geometry is cheaply reprojected; release requests refined routing. Temporary drag previews
can cross until that refinement completes. Linear routing retains its inexpensive lane implementation.

Both the helix track and relation paths now include exact vertices at the visible node centres. Projected
plan-space rims are joined beneath the billboarded node bodies; arrowheads intersect their visible outer rims.
The crossing checks use these attached paths too. The plan and monotonic lift remain intact away from the
endpoint attachments; small screen-space bends remain available to separate projected lines.

Mouse mapping follows [McNeel's documented Rhino model](https://wiki.mcneel.com/rhino/mac/diff): right-drag orbits,
Shift + right-drag pans, Ctrl + right-drag zooms, and Ctrl + Shift + right-drag orbits the object under the cursor.
The owner's left-drag shortcut also orbits the grabbed object; Shift + left-drag pans. Middle-drag zooms; wheel
and pinch zoom at the pointer, and two fingers pan. F frames the pointed/focused object; Home or 0 resets.
This remains an orthographic helix with bounded tilt, not Rhino's complete CAD camera or command system.
Pointer capture stays on the stable host while nodes redraw; dragging suppresses activation/context menus.
Main nodes and files in the 3D step detail can be rotation anchors. The existing collapsed Key explains controls.

Satellite label placement avoids the stationary information card. Resizing an open detail updates both its
layout and camera so Close remains on-screen. Reset cancels an unfinished focus animation so it cannot undo Home.

Validation: 121 JavaScript tests pass, including a real routing-worker round trip, cancellation/stale reply,
timeout/error/clone-failure cases, modifier mappings, anchor geometry, centre/rim attachments, exact track
vertices, and satellite/card clearance. The independent pipeline sweep still covers 432 hover sets / 2,016
lines with no meeting pairs; 69 of 504 3D lines use a screen-space bend. The seeded dense code-map checks pass.
No Python source changed; the preceding full Python baseline remains 310 passing tests.

Browser verification: stage pivot drift below 0.001 px; detail-file pivot drift below 0.1 px (satellite positions
are rounded to 0.1 px). Rotation, live/redrawn connections, List/Graph, 2D/3D switching, F followed immediately
by Home, closing details, and resizing an open detail between 600 and 1280 px remain responsive. No browser
errors observed. The browser automation exposes left-drag only, so right-button modifier mappings are covered
by unit tests rather than an automated physical right-drag check. Proof screenshots:
`grex-rhino-navigation-600.png` and `grex-rhino-navigation-1280.png` in the Codex visualization folder above.

### Follow-up: faint cylinder for spatial context — 2026-10-11

The owner suggested an invisible cylinder with a minimal light grey grid to make rotation and tilt easier to
understand. The helix now sits inside an unfilled 610-unit reference cylinder (the track radius is 560 and piece
coils reach 592). Eight meridians turn with its yaw; half-turn horizontal rings share its time/elevation camera.
Near-facing lines are slightly stronger than far-facing lines. The geometry spans the displayed history and
possible next turn, with ring count bounded at 65 even for long history. Grid rings are orientation scenery,
not extra passes or project records. Existing recorded-pass plane fills and labels retain their meaning.

SVG scenery sits behind the track, relations and nodes; it has no hit targets and is hidden from accessibility
navigation. It fades further while a step detail is open. No new toolbar controls, surface fill, dependencies,
animation loop or connection-routing work. The oval and code maps omit it.

The browser check also caught a leftover drag-suppression flag swallowing the first control click after a drag.
Every new pointer-down now resets that flag before excluding controls from navigation; the originating drag
still suppresses its own click. Fit now responds to the very first click after orbiting.

Validation: nine targeted map geometry checks pass, including the new guide's closed ring seams, shared tilt,
width invariance, rotating meridians and bounded density with 100 changes; syntax and whitespace checks pass.
The navigation tests pass separately. Browser checks at 600 and 1280 px cover orbit/tilt with the guide, pan/zoom,
the first Fit click after dragging, and 2D/3D switching (zero grid in 2D, 18 guide paths in the demo's 3D scene).
No browser errors observed. Proof: `grex-spatial-grid-600.png` and `grex-spatial-grid-1280.png` in the visualization
folder. No Python source or underlying node/connection geometry changed in this addition; the previous full
JavaScript suite passed 121 tests before the extra grid check.

### Follow-up: remove redundant coils, enlarge nodes, and correct orbit targets — 2026-10-11

This supersedes the sparse two-sided grid and bounded navigation described above. The owner reported a wavy
curve around the nodes, undersized nodes, an insufficiently dense grid, and navigation that did not actually
follow Rhino's principles.

The extra small coils were decorative representations of build pieces, fixed to an arbitrary part of the turn;
they carried no dependency information and duplicated the piece count. They are removed. Keep the main helix:
it communicates stage order and successive project passes. Its track and relations pass through exact visible
node centres. The 2D track and phase washes now also sample the stage positions explicitly. Piece progress
remains in the count, stage details and piece folders.

Pipeline node radii are 3.2 times the prior size in 3D and 1.8 times in 2D. Code-map regions and files and pipeline
file dots are 1.6 times larger. Detail files/folders are now 14/18 px dots; their CSS origin is precisely their
centre on either label side, so a label-side change does not displace the grabbed dot. Neutral history markers
are enlarged too, retaining their neutral state. Labels are measured with their actual font weight, grow from
their nearest edge (all smaller zooms stay inside the reserved box), and search farther away when enlarged
bodies exhaust nearby positions. Code-map region names are checked against the complete network.

The unfilled reference cylinder has eight rings per turn and 48 meridians, showing only the far-facing half
for the current camera elevation. It switches halves when the camera passes a pole. The demo has 17 ring arcs
and 24 meridians: 41 guide paths, compared with 18 previously. Long history bounds ring count at 257. It stays
behind the nodes, has no hit targets, and is omitted in 2D. Live 3D uses uniform scale rather than stretching
its horizontal camera axis to fill the window; a rotation therefore preserves the cylinder's proportions.

Navigation now follows the distinction in the official
[Rhino 8 RotateView documentation](https://docs.mcneel.com/rhino/8/help/en-us/commands/rotateview.htm):
ordinary right-drag orbits the view target; Ctrl + Shift + right-drag targets the grabbed object. The owner's
left-drag object-orbit shortcut remains. Empty-space orbit uses the view target rather than a stale hovered
node. The target is reconstructed at the viewport centre in camera space; pan and zoom adjust it. F centres
the selected stage and establishes its target depth. Elevation is unrestricted and wraps smoothly, including
over poles. Modifiers are re-read during a drag and each mode change rebases the gesture to prevent jumps.
Shift + right-drag pans; Ctrl + right-drag zooms at the initial cursor. The middle button uses Rhino's documented
[Pan preset](https://docs.mcneel.com/rhino/8/help/en-us/options/mouse.htm): middle pans, Shift/Alt rotates, Ctrl zooms.
Arrow rotation is 6 degrees per key; Shift + arrows pans, PageUp/PageDown zoom, Home/0 resets. The collapsed Key
describes these controls. This is still an orthographic SVG camera with world-axis yaw/elevation, not Rhino's
entire perspective camera, configurable navigation system or CAD command set.

Validation: the full JavaScript regression run passes 123 tests. Pipeline routing covers 432 hover sets /
2,016 lines with no meeting pairs; 39 of 504 3D lines need a screen-space separation bend. Dense code-map
collision and routing checks pass after resizing. Subsequent targeted checks cover enlarged detail dots,
label containment at intermediate zooms, navigation mappings and worker handling; syntax/whitespace checks
pass. No Python source changed; the preceding Python baseline remains 310 passing tests.

Browser verification covers 2D/3D switching, enlarged nodes, removal of extra coils, 41 far-only grid paths,
object-centred left-drag, full elevation, detail-file orbit, F, keyboard pan/orbit/zoom, Home, first-click Fit,
closing details and resize between 600 and 1280 px. No browser errors observed. Detail-file drift is below
0.2 px from rounding. Right-button
modifier gestures and mid-drag rebasing need a manual mouse check: the browser automation exposes left-drag
only. Proof screenshots in the visualization folder above: `grex-dense-rear-grid-3d-1280.png`,
`grex-larger-nodes-2d-1280.png` and `grex-dense-rear-grid-600.png`.

### Follow-up: visibly distinct mouse gestures and slightly smaller 3D nodes — 2026-10-11

The owner found left and right navigation indistinguishable. Both were rotations, and the object/view pivot
distinction disappeared altogether on empty space. The primary-button orbit shortcut is removed: left-drag
now pans, including over a node or in its detail; right-drag rotates the view. Ctrl + Shift + right-drag still
orbits the grabbed node/file. Shift + right-drag pans, Ctrl + right-drag zooms, and middle-button modifiers
retain the Pan preset. Clicking a node still opens it, while dragging suppresses activation. The collapsed Key
now describes the separate primary/secondary operations.

3D stage radii decrease from the 3.2 multiplier to 2.7, a 15.6% reduction. The 2D sizes stay at the requested
enlargement. Exact centre attachments, free elevation and the far-only reference grid remain.

Validation: 10 navigation tests and 23 map tests pass. New tests execute the production pointer handlers with
left/right pointer events, including pointermove button=-1, object targeting, drag-click suppression and
modifier changes without jumps. They check camera rotation separately from viewport translation. The full
map sweep still covers 432 hover sets / 2,016 lines with no meeting pairs (48 of 504 3D lines use separation
bends). Syntax and whitespace checks pass. In-browser left-drag moves the stage exactly 90 px horizontally
and 35 px vertically while every cylinder path retains its geometry; Fit responds and no browser errors
appear. Physical right-drag remains outside the browser automation's supported inputs; its event-handler
behaviour is covered by the new integration harness. Screenshot: `grex-smaller-3d-nodes-pan-orbit.png` in the
visualization folder above. This supersedes the left-drag shortcut documented in earlier follow-ups.

### Canonical mouse navigation: cylinder travel versus object orbit — 2026-10-11

The owner clarified the intended gestures. This specification supersedes every earlier left/right mapping
and Rhino interpretation in this file:

- Hold left and move horizontally: travel around an imaginary cylinder sharing the helix's centre axis.
  Move vertically: travel along that axis. Keep the current elevation and radius; never tilt or use a node
  as the pivot for this gesture. These motions also apply while a 3D detail is open.
- Hold right over an object: orbit and tilt around that object's centre at a constant radius. Choose the
  object at pointer-down and retain it until release, even when pointer capture changes the event target.
  A stage, map file/folder, detail body or detail satellite can be the pivot. Empty space uses the view target.
- Shift + drag still pans, Ctrl + right-drag zooms, and wheel/pinch zoom remain available. Plain right-drag
  needs no modifier. 2D keeps its existing pan behaviour. The smaller 3D nodes from the preceding fix remain.

Implementation: cylinder travel fixes a world-space point on x=z=0, changes yaw and translates that point
along the time/height axis. The axis keeps its existing screen position when starting a drag, preventing
a jump after object orbit. Vertical displacement uses world units and does not divide by cos(elevation),
so it remains finite when looking down the cylinder. At that angle, axial travel has no visible displacement
under the existing orthographic projection. Object orbit uses rigid yaw/elevation with unchanged zoom and
a fixed screen anchor. Its orthographic camera can stay on the pivot ray at constant radius; this does not
introduce a perspective camera. Camera updates bypass the screen-bounds clamp so it cannot displace a pivot.
An open detail follows cylinder travel or another object's pivot instead of overriding the camera anchor.

Validation: 14 navigation tests and 23 map tests pass. The pointer integration tests execute the production
handlers and production anchor correction, checking distinct buttons (including pointermove button=-1),
unchanged tilt/zoom during cylinder travel, world-axis travel at six elevations including both poles,
object retention, background fallback, map/detail file targeting and modifier rebasing without jumps.
Projection checks establish fixed-radius rigid orbit. The map sweep still covers 432 hover sets / 2,016
lines with no meeting pairs, with 48 of 504 3D connectors using separation bends. Syntax checks pass.
Browser verification confirms that a 50 px vertical left-drag moves the scene 49.278 px along the projected
axis without changing grid geometry; horizontal left-drag changes yaw rather than translating the map.
Detail travel, Close and Fit respond, and no browser errors appear. Physical right-drag is not available
through the browser automation; the production event harness covers it. Proof screenshot:
`grex-cylinder-travel-object-orbit.png` in the visualization folder recorded above.

### Follow-up: fixed object radius with separate axis aim, steady frames, grex returns home — 2026-10-13

The owner's axis-aim refinement does **not** replace the object as the orbit centre. An intermediate
implementation made that mistake; the owner rejected it. This is the current specification, superseding
the earlier fixed-screen-anchor interpretation of plain right-drag:

- The camera position moves on a sphere centred on the object picked at pointer-down. Its world-space
  distance to that object is fixed until the drag ends. Pointer capture never changes the chosen object.
- Its viewing direction aims at the cylinder axis, at the picked object's height. The orbit centre and
  look-at target are separate. Distance to the axis may change; that must not change the object radius.
- The selected object can move on screen because the camera looks towards the axis rather than towards
  that object. Existing orthographic framing is retained as a lens offset: starting the gesture does not
  recenter the scene. Image zoom stays constant throughout the orbit. This is still an orthographic SVG
  view, not a perspective renderer.
- A stage, map file/folder, detail body or detail satellite supplies its actual centre at pointer-down;
  file centres are lifted at their owner's depth and satellites include their detail sphere's depth.
  Empty space uses the current view target. The camera range survives subsequent gestures; repeating an
  orbit on the same object resumes the last camera position instead of resetting its radius.
- Left-drag still travels around/along the cylinder with unchanged tilt. Ctrl + Shift + right-drag
  retains the optional fixed-screen object anchor. Shift pans and Ctrl + right-drag zooms.

`helix.js` now explicitly computes the initial camera position, picked world pivot and radius, then updates
the position on that sphere before deriving the renderer's yaw/elevation from the axis look direction.
The production pointer handler uses that pose. Previously, tests merely constructed a hypothetical
constant-radius camera from a projection; they did not establish that the actual drag followed it.
New production-handler checks measure the real camera-to-object distance and rendered look direction
through horizontal/vertical drags, full turns, inverted starting views, multiple zooms and consecutive
gestures. Fit/Home and dimension changes reset the camera range along with the camera orientation.

Flicker had several concrete sources: each camera frame replaced the entire node SVG, re-starting the halo
animations and opacity transitions; moving geometry could also fire pointer-out and change the emphasis;
and the collision solver repeatedly chose different label/tree placements. Camera frames now retain the
SVG node objects, update their positions, hold glyph radii and label/tree/note offsets from the drag-start
layout, and lock hover emphasis. Relationship fades/entry animations are disabled during camera movement.
One normal collision pass runs on release (labels can temporarily overlap while the camera is moving).
Project changes that alter a glyph still trigger a real redraw. A final modifier pan/zoom retains its own
translation rather than snapping back to an earlier orbit anchor.

The grex wordmark is an accessible button using the existing overview navigation. It closes open levels,
including a step's detail or a design diagram, and retains the project, current map mode and dimensions.
It does not reload the page or discard an unsent composer draft. The starting HTML and dynamically rendered
header both expose the same action, with keyboard focus styling.

Validation: 18 navigation tests, 2 camera-motion tests and 23 map tests pass (43 total). Production handlers
verify fixed object radius with separate axis aim, file/satellite world pivots, object retention, no initial
axis snap, retained modifier object anchor, hover locking and release after pan/zoom. The motion suite
checks exact projected centres, stable label/tree
offsets and glyph radii across cameras/poles, unchanged drag-start geometry, actual production SVG-node
preservation, and redraw when project state changes. The normal map sweep still finds no meeting pairs
across 432 hover sets / 2,016 relationship lines. Browser checks cover left travel, mouse return from an
open step and keyboard return from a chosen-architecture diagram via grex; both URLs return to the overview
with state/view/dim preserved. The updated Key matches the controls. No browser errors observed. Physical
right-drag is covered by production event-handler tests, since browser automation supports only left-drag.
The 2026-10-13 browser check repeats cylinder travel, opening a step, grex return and Fit with no errors.
The local preview was restarted on 8805 after the previous process was unavailable. Proof:
`grex-object-radius-axis-aim.png` in the visualization folder recorded above (overview, not a visual proof
of physical right-button input).

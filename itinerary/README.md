# Grex — a live map of the project

> **Why "Grex"** — the top pick for *independent cells becoming one body*.
>
> - **The biological link:** when solitary soil amoebae (*Dictyostelium discoideum*) starve, thousands of
>   independent, free-roaming individuals migrate toward one another and merge into a single crawling
>   pseudoplasmodium, with cell differentiation and a unified, nervous-like wave response. In developmental
>   biology and mycology this multicellular slug is formally classified as a **grex**.
> - **Literal Latin:** a flock, herd, or swarm.
> - It is pure classical Latin, extremely short (4 letters), and the textbook biological example of independent
>   solo cells uniting into an emergent, animal-like body — as the pipeline's separate agents become one build.
>
> The page is set like a dictionary entry — `grex /ɡrɛks/ n.` — in two voices. The clinical voice is Inter, in
> small letters only, for everything the page itself says. The contrast voice is La Belle Aurore, a loose,
> unpolished pen hand like an old letter, with the case as written, for
> the glosses: "Phase 5 of 6 · Working", "Demo · frozen at …", "Piece 2 of 3". Text that belongs to someone else
> keeps its letters: file contents, code, paths, IDs, what you type, and the diagrams. The folder, files and
> protocol names keep the earlier working name `itinerary` so paths, hooks and links stay stable.

A small web page that answers four questions about the project: **where is it, what happened, what's next,
and does anything need me?**

- **Header** — the project, the phase bar, and one short line ("Phase 5 of 6 · Working", the "Phase 5 of 6" in
  the accent of the current bay; "Waiting for your answer" in the warm colour when Claude needs you). The phase bar
  is a **span of ribs** (see "The span" below) with six bays, named underneath (01 Start · 02 Your idea · 03
  Architecture · 04 Plan · 05 Build · 06 Finish — the `short` names in `stages.json`; the numbers drop away below
  640 px; full name in the tooltip and for screen readers). Ink = done, accent = now, warm = waiting for you,
  hairline = ahead; a dimension line (a rule with end ticks) under a bay and its set name mark the phase on screen.
  Every bay is a button that opens its phase; it is one tab stop, Left/Right/Home/End move along it, Enter opens
  (`aria-current="page"` = shown, `"step"` = where the pipeline is). On narrow panes a compact copy sits in the
  detail's top bar, so any phase is one click away from every view.
- **Overview** — one rail with the phases only, each a single row with its own node shape (done · now ·
  waiting for you · next · later — colour is never the only signal). Under the current phase, one focus card:
  what is happening right now (e.g. "Piece 2 of 3 · See what expires soon" with a Check · Research · Build ·
  Review · Handoff mini-stepper — one small point per step on a hairline, in the map's node vocabulary — and the
  pieces as a small span, one rib per step of each piece), or the open questions when Claude is waiting for you.
  Click a phase for its steps, the card for the current piece.
- **Detail** (click any step or piece) — what happened, the decisions (the question, what was chosen, your own
  words, the options), the work done (which helper ran, how long, its report), the files (by their titles; they
  open in a reader with Back), and "How this step works". Future steps say what will happen and what you will be
  asked. Technical references (step numbers, Q-01, ADR-001, paths) stay in tooltips and "Technical details".
- **Moving around** — a phase page has Previous / Next phase at the top (short names) and at the bottom (full
  names). A step or piece page has a link up to its phase ("↑ Phase 4 · Planning the build"), "Step 2 of 3"
  with previous / next, and the neighbours by name at the bottom; past the first or last step or piece they
  lead to the neighbouring phase, so Next walks the whole project. These sideways moves replace the current
  page, so Back / Esc still return to where you came from.

Narrow (the Claude desktop app's browser pane next to the chat): the detail replaces the list, with a Back
control; the list keeps its scroll position. Wide (≥ 1100 px): list and detail side by side. Keyboard: Up/Down
move through the list, Left/Right along the phase bar, Enter opens, Esc goes back. Light and dark follow the system.

## Open your software

The Windows **Grex** desktop shortcut opens `http://127.0.0.1:8805/itinerary/home.html`.
Choose **Choose software folder**, enter a folder path, or reopen a recent project. The example project is an
explicit link; opening the app no longer silently selects the demo. Opening a folder scans it locally without
executing its code, calling an LLM, or writing analysis files into it. The registry and derived state indexes
live in `%LOCALAPPDATA%\Grex\projects` on Windows (`--project-store` can override this).

Each tab has a project-specific state key and source-file route, so opening another folder does not redirect
the first tab's files, notes or investigations. Hidden/private files and paths outside that selected root are
not served. Project HTML and scripts are displayed as source text, not executed by the viewer.

The project name is the folder-switching link. **Software · Workflow · Diagrams** sit below it, using the
same small segmented controls as List/Graph. Question management is inside Diagrams and appears in the header
only for an active collection. The chooser and dialogs share the app's white sheet, type, hairlines and spacing.
Software opens the deterministic
structure map; Workflow opens the Jacquard stages and recorded progress, and is unavailable for repositories
without Jacquard records. Diagrams lists saved investigations, architecture candidates, research and other
stage companions in one place, showing their notation and planned/implemented/research perspective. Existing
validation, evidence inspection, stale-source checks and Back/Escape navigation still apply.

The **Analysis & AI** information control (an information icon on narrow screens) explains the boundary. Extraction and rendering are local; composing a
problem-specific explanatory diagram uses Claude. **Check Claude setup** checks subscription authentication
and inbox-hook configuration separately, without starting work or asserting that an agent is connected.
Investigate previews also offer **Copy request**, usable without installing the inbox hook. Sending to the
inbox still requires the hook and a subsequent message in the selected project's Claude Code session.

**Start a new project with Jacquard** creates a new, previously nonexistent folder with `input/idea.md`, a
`CLAUDE.md` entry instruction pointing to this installation, and `specs/grex-workspace.json`. It does not
fabricate stage results, install permissive hooks, start an agent, or approve a design. **How to start Jacquard**
explains how to open Claude Code in that folder and begin the normal welcome. The workspace marker enables the
workflow view before stage results exist; actual stage artifacts remain the completion evidence. If moving
the workspace to another machine, update its framework path in `CLAUDE.md` to the local Jacquard installation.

The current boundary and remaining work are recorded in [PROJECT-ENTRY.md](PROJECT-ENTRY.md).

**Automatic diagrams.** Opening a project also creates small folder/source dependency views, class-declaration
views with resolved inheritance, and SQL table/column/primary-key views where those facts exist. These live in the
derived state/cache, never as writes to the inspected repository. They refresh from the source index and are
labelled **Code-derived · local**. The current region's views come first in the library. Scope discloses omitted
items and extraction limits. These are static declarations: no business-process, activity, sequence,
state-transition or runtime claims are invented. **Explain a behaviour…** starts a reviewed Claude investigation
for those questions; execution-based views require actual trace/log evidence.

Nested Python packages resolve relative to their package/project roots while retaining workspace-qualified
identities. Identically named packages in different projects are not mixed. The code map no longer fades out
during folder changes, and startup waits to index the project opened rather than scanning the framework
and demo first.

## Plain repositories (not run through Jacquard)

Everything above assumes the pipeline: with Jacquard the page's spine is the pipeline (time). A project that was
not built with it has no phases to be "in", so `build-state.py` decides the **mode** first (`state.json`
`mode` / `mode_reason`):

- **jacquard** — the project holds the pipeline's own records: any stage result as `stages.json`'s `done` rules
  define it (`specs/constitution.md`, `specs/*/schema.md`, `specs/architecture/architecture.md`, …), or the
  orchestrator's state (`specs/.pipeline-state/continue.md`, `events.jsonl`, `current-stage`, `active-slice`), or
  it is the pipeline repository itself (`pipeline/00-constitution.md` + `itinerary/stages.json`). The bundled demo
  and this repository are Jacquard projects. The page's own records (an Ask queued in
  `specs/.pipeline-state/inbox.jsonl`, notes, problem records) do not count.
- **plain** — everything else. No stage or phase is shown as the project's progress: `stages` is empty, `current`
  is all null, and the `model` (profile `plain`) is the project's **structure** plus its problem records.

The structure (`state.json` `structure`, emitted in both modes; in plain mode it is also the model — see MODEL.md):
**regions** are the top-level folders (a container such as `src/` or `packages/` is split one level deeper: `src/core`);
the **files** inside them (`contains`); and **`imports` / `calls`** between files, read by the fact extractor
(`facts/extract.py`: Python, JS/TS, SQL), each with the file and line it was read from; and **`references`**: a
text file naming another file of the project (a Markdown link or `[[wikilink]]`, a path in backticks or plain text, a
YAML / JSON path value, an HTML `src` / `href`) that resolves to a file that exists, with its line. Hidden folders,
`node_modules`, virtual environments, build output, media/binary files, lock files, the root `.gitignore`'s common
patterns and the viewer's own folder are left out. Every file and region has `centrality` (distinct neighbours) and a
`recent` flag (last change — the commit time from the one `git log`, else the file time — within `RECENT_DAYS`, 14).
Big projects are bounded by fixed caps (500 files picked round-robin across regions, 2,500 connections, 6 evidence
lines per connection) and every cut is reported in `structure.truncated` — never silent.

On the page, plain mode means: the header keeps the wordmark, the project, Problems, List | Graph and the live note,
but no phase bar; its line says "plain repository · last change 3 h ago". The list shows the regions (files, last
change, a halo when it changed recently); a region's page shows the regions it is connected with and its files, each
with what it imports, calls and names and what imports, calls and names it (every name opens the file in the reader,
which shows code with line numbers).

**The code map** (the graph view of a plain project; on a Jacquard project the map menu's "pipeline · code" switch,
`?map=code`, the trail then reads "map › code", and Escape or the "map" crumb returns to the pipeline). Overview: every
region a landmark (its planet, its name in spaced capitals, its most connected files as satellites), placed by how
the regions link (a deterministic stress layout), with one aggregated link per connected pair whose stroke follows
the evidence behind it. Click a region: its files as a network — linked files laid out together, the unlinked ones in
a quiet block — with their own links drawn faint, a short stub from each file towards every other region it links
with, and those regions as landmarks round it (click one to go there). Names on demand: the most connected files are
named where a name fits, every other file shows its name while pointed at or lit as a neighbour. Pointing at a file
draws its links with the map's even-angle fan-out; clicking it opens the lens (imports, calls and references, each with
its lines; "Read here" opens the reader). The "now" halo marks only the latest working session: files changed within
24 h of the newest change (at most 10), and the regions holding them; the region of the newest change breathes. The
trail reads "map › REGION › connections"; Escape, Back and the crumbs go up one level at a time. The window's width
spreads the map sideways only (sizes and heights stay). `test_structure_map.cjs` checks the layout without a browser.

## Graph view

**List | Graph** in the header switches to a map of the whole pipeline (`?view=graph` links straight to it; the
choice is remembered per browser). Nothing in it is drawn by hand: `graph.js` builds it from `stages.json` +
`state.json` every time, and it never moves on its own (no physics).

- **Organic is a closed clockwise oval.** Phases 01–06 follow one track; the return arrow closes it with
  "then the next change". Phase 05 has an attached inner ring carrying the real piece count. The track is grey
  ahead and ink where the project has been. Six faint washes distinguish phases. This replaces the original
  open hand-drawn stroke, following `GREX-MAP-TASK.md`; its source drawing is retained as a reference.
- **Map view → Dimensions → 3D** (`&dim=3d`) projects the same steps onto a helix. Time rises: one turn for the
  first build, then one per non-draft change record in `state.changes` (from `specs/changes/`), ordered by creation
  time and ID. Retries do not add turns. Each real piece has a small coil on the current turn. Earlier turns are
  faint records with neutral phase markers, not reconstructed historical code or invented step results; the
  next turn is a dotted possibility. The current pass is fitted for reading; pan or zoom out to inspect history.
  Drag sideways or Left/Right to rotate around time; drag vertically or Up/Down to tilt.
  Shift+drag or Shift+arrows pans, wheel/pinch zooms, Fit or 0 restores both camera angles and the initial view.
  Dependency lines attach to the projected steps and redraw as the camera moves. The map controls sit at the
  lower left; testing feedback stays at the lower right.
  Step details, selection, the document lens and Back/Escape keep the existing interactions. Projection is local,
  deterministic SVG (`helix.js`), with no new library or background rotation; reduced motion is respected.
- **Steps are circles on the stroke** (a little larger when the step weighs more: outputs, helpers, decisions), each
  name beside its circle. The names keep a free band on the stroke's exterior side (where the relation stubs lift
  off, below), so they take the other side: above the hill, above the descent, outside the curl — and, in the belly,
  which is too narrow inside, outside the loop beyond that band. Every name (step, phase, file, note) has a thin white
  halo (`paint-order: stroke`), so a line that crosses it never cuts a word. Phase names (spaced capitals, one or two lines) sit beside their own stretch,
  always nearer their own steps than any other phase's.
- **The halo says where a step stands — every state its own form**, so they read apart at a glance at the fitted
  view and zoomed in, by several channels at once (size, colour, shape, density, motion). Only "working now" (the
  accent) and "waiting for you" (warm) carry colour or motion; everything else is neutral ink, so the eye finds the
  two that matter first.

  | State | Circle | Halo |
  |---|---|---|
  | Not started | smaller, mid-grey | none |
  | Up next | black | no glow: a thin, faint, slightly irregular orbit ring at 2.6 × the radius, with a small satellite |
  | Partly done (e.g. a build step, 1 of 3 pieces) | black | an angular growth front: from twelve o'clock, clockwise, over a share of the circumference equal to the work done (1/3 → a third) — a blurred wedge plus hairline growth rings drawn only as far as they have grown, with ragged, soft ends |
  | Done — "hard baked" | solid black, with a fine white kiln line inside the disc | no halo and no motion: one crisp concentric ring around the disc, like a fired ceramic stamp — settled and final |
  | Working now | larger (1.28 ×) | the richest halo, in the accent: it slowly morphs along its own field and breathes, with a fine double orbit (solid + dotted) around it — the focal point of the map |
  | Waiting for you | a little larger (1.15 ×) | a warm halo with three concentric organic ripples running outwards |
  | Skipped / looks skipped | a thin dashed outline (in the warning colour when it only looks skipped) | none |

  So at the fitted view three families read apart at once: **hard** (finished: crisp disc + ring, nothing soft),
  **soft** (still relevant: an organic halo — now, waiting, up next, partly done) and **small grey** (not started).
  The halo is one seeded field drawn two ways: a soft body (six nested, blurred low-opacity contours whose centres
  drift to one seeded side) and fine hairline strands of the same field, bundled into growth rings. Shapes are seeded
  by the step's id, so they never change between polls.
- **Motion has a vocabulary — each motion one meaning**, all from `state.json`:
  - *breathes* — working now, healthy (the current step's halo morphs and swells slowly);
  - *trembles* — needs attention: a fine, nervous jitter of a serrated fringe at the halo's edge (never a shake of the
    node). Triggers: **waiting for you** for a while (from `current.waiting_since`: barely under 30 min, clearly after
    a few hours, nervous after a day — the level rises 0.18 → 0.55 at 3 h → 1 at 24 h); a **review that blocked**
    (a reviewer's verdict "block" on the piece being built); a **helper running unusually long** (still running after
    3 × the median run of its kind, at least 15 min, or 45 min with no history); a step that **looks skipped**. Only
    the two most urgent tremble at once (blocked review > waiting > stuck helper > looks skipped); the others keep a
    still serrated edge. The tooltip and the screen-reader label say why ("Waiting for you for 3 h", "Review
    blocked (piece 2)", "Coder running unusually long (2 h; usually 25 min)");
  - *turns* — something in motion around it: the up-next orbit turns slowly (anticipation); a step where helpers run
    in parallel slowly turns its strands;
  - *still* — done and not started.

  Only these few nodes animate (CSS transforms, and SMIL path morphs on at most three nodes), nothing recomputes
  filters per frame. The map is redrawn at most every 10 minutes while nothing changes, so a long wait trembles
  harder as it goes on. With "reduce motion" nothing moves: "now" keeps its accent halo and still double orbit,
  "waiting" its warm halo and three still rings, a trembling step a still jagged edge, the orbit a still ring.
- **The key** lives in the **Map view** menu (the small "Organic ▾" / "Linear ▾" button left of the zoom buttons, so
  no strip of legend sits on the map any more — "simple surface, depth on demand", `DESIGN.md` §2). Its **Key**
  section shows every state with a tiny live example of the same drawing, in plain words (Not started · Up next ·
  Partly done · Done · Working now · Waiting for you · Skipped), then the motions, what pointing at a step shows (what
  it reads · who reads it · way back · lit = related, each as a tiny pair of stubs and a chord) and the file trees.
  The menu is a disclosure panel: Esc, a click elsewhere or tabbing out closes it, and focus returns to its button.
- **Your decisions** are a tiny dot at a circle's upper right (filled = answered, warm = waiting, open = coming up);
  the tooltip says so and the step's panel has the details.
- **Two layouts: Organic | Linear.** The first control in the **Map view** menu (its button names the layout in
  use) switches the 2D map between the closed oval (**Organic**, the default) and **Linear** — rows with right
  angles, sometimes the more legible reading. `&layout=linear|organic` links straight to one; the choice is remembered
  per browser (`localStorage`, guarded). Switching cross-fades the map (170 ms; instant with reduced motion), fits it
  again, keeps the pointed node lit and reopens an open step cell or phase card on the new map. Everything else is the
  same in both: node states, halos and motions, the files, the cell with its veil, phase cards, the tooltip chip, the
  key, deep links (`&stage`, `&phase`), Esc, the keyboard, the header linkage.
  - **Linear construction** (`buildGraph → linear()` in `graph.js`): whole phases in rows (at most ≈ N/3 + 2 steps a
    row; here *Getting started · Understanding · Deciding* / *Planning · Building* / *Finishing*), every row read
    left → right like a line of text, joined by a straight **carriage return** with rounded right angles (radius 18)
    from the end of one row, down below it and back to the start of the next — the same flow line object as the
    organic stroke (arc length, stretches, trail), so travelled ink / grey ahead, a step's own stretch and the
    re-inked near relations work unchanged. Each name sits above the line to the right of its circle (clear of its
    halo's rings, wrapped to three short lines), its phase's name above that; the files hang under the step to the
    right, a tidy column with short straight leaders; the left of every circle is kept free above and below for its
    relation ports. The spacing of each gap is computed from what has to fit (the name at its largest size, a phase
    name, the next step's fan of ports, a file column). The **per-piece loop** is a rectangular bracket over its steps
    (from the last back to the first, its note "↻ every piece · 1 of 3 done" right of its corner); the **iteration
    loop** a rectangular return round the whole map, from the end back to the start ("↺ then the next change").
  - **Linear relations — orthogonal connectors in lanes** (`routeLinear`): every end leaves its step perpendicular to
    the row (up or down) by a short stub from a **port**; the ports of one side fan out left of the circle, ordered so
    the connectors nest (what turns left: inner lanes leftmost; what turns right: outer lanes leftmost). The connector
    runs level in its own **lane** in the gutter between two rows (one lane per connector, never shared) and drops
    perpendicular into the other step; rounded corners. Same row: what it reads (and both ways) **above** the row, who
    reads it **below**, ways back on the emptier side; next row: one lane in the gutter between; further: down a
    **crossing column** (a free gap between a row's names and fans, or round the rows' ends) and on in a second lane.
    The lanes of each gutter are ordered by an exhaustive search for the fewest crossings and the shortest drops,
    with a hard rule that a drop and a rise never share a column; every crossing is perpendicular. The gutters are
    made as tall as the most lanes any hover needs (all 48 pointable nodes are routed once per layout), and the
    lanes, ports and clearances are sized for the scale the map is fitted at (≥ 7 px apart, ≥ 13 px from the flow
    line, stubs ≥ 15 px on screen), re-fitted when the pane changes size. Near neighbours re-ink the line, the styles,
    the five-line cap with "Not drawn, lit: …" in the chip are the organic ones.
  - **Measured** (the overlap / clearance checker over the fitted view and all 48 hover targets): Linear at 800 × 600
    and 1400 × 860 — **0 violations** (no text overlaps, connectors ≥ 13.3 / 16.5 px from the flow line, ≥ 7.2 /
    10.3 px apart, 2 perpendicular connector crossings in all). Organic unchanged against the previous commit (the
    same few clearance misses at both sizes as before).
- **Relations: lit steps, lift-off stubs and direct chords — never a copy of the stroke.** Pointing at (or
  focusing) a step lights up what it is related to (`uses` in `stages.json`): what it reads, who reads what it makes,
  and the ways back ("if a reviewer blocks"). **The lit steps carry most of the meaning**: each gets a crisp ink ring
  (the pointed one the strongest) and its name turns semibold full ink. **Everything not affected recedes far**, so
  the eye stays on what is: the flow line and every other line to a faint trace (≈ 0.13), every other circle very
  faint (≈ 0.15) with its halo and motion switched off (no breathing, trembling or turning while dimmed — the pointed
  and related steps keep theirs), other names faintly readable (≈ 0.22), other files gone (≈ 0.1 when zoomed in),
  phase names ≈ 0.25. One class on the map drives it (opacity on groups, never per-frame filters), with a 150 ms fade
  (none under reduced motion). The lines only confirm it:
  - **A neighbour along the stroke** (the step right before or after) gets no line of its own: that stretch of the
    stroke is re-inked in the relation's style, with its arrowhead.
  - **Every other relation** lifts off both its steps by a short **stub** (≈ 26 px on screen, longer world length
    when zoomed out, never into a name or another circle) ending in a small junction dot, and one **chord** joins the
    two stub tips. A stub leaves **perpendicular** to the stroke where the stretch of stroke between the two steps is
    inked (travelled) or long, or where a straight path would pass close to the stroke; only where that stretch is grey
    and short does it aim at the other step (blended in between). Several stubs at one step **fan out** (tips ≥ 10 px
    apart), in the order of where they lead; the chord leaves its stub in the stub's own direction and arrives along
    the other stub (a cubic, tangent-continuous — no kink). A line keeps to **one side** of the stroke at both ends
    (a bridge, never an S across it): the exterior first; when one side gets crowded (more than three curves), or the
    other side faces the two steps better, lines move across — the layout tries each line on either side, and one
    relation type per side (what it reads on one, who reads it on the other), and keeps the cheapest by measurement.
    The chords are routed together like an arc diagram: the shortest spans first, longer ones bowing further out
    around them (nested, same-direction bulge per side); a layout is dear when a chord comes within ≈ 12 px of the
    stroke anywhere, runs within ≈ 6 px of another chord, crosses one (unavoidable crossings are kept few and steep),
    passes a circle or a name, or leaves the map.
  - **Styles**: reads — solid ink, arrowhead at the pointed step's stub; read by — dotted grey, arrowhead at the
    reader's stub; both ways (it reads from and feeds the same step) — one solid line with an arrowhead at each end;
    way back — dashed, arrowhead at the step it returns to. Thin and calm (non-scaling hairlines; arrowheads and dots
    keep their size on screen at any zoom).
  - **At most five lines** per hover (what it reads and the ways back first, then its readers, nearest first); the
    rest stay lit (rings) and the tooltip names them ("Not drawn, lit: …").
  - Pointing at a **file or folder** does the same from its step (the writer) to the steps that read it.

  The routes are computed ahead, a little at a time while the page is idle (per zoom step), so pointing is instant;
  a cold route takes ≈ 0.1–0.35 s. **The tooltip is a slim chip** in a fixed corner of the map (top left first; else
  bottom left above the key, top right, or beside the node): the name · state on one line, the relations as counts on
  a second ("— Reads 2 · ···· Feeds 7 · - - 2 ways back · You decide here · answered", each with a tiny sample of its
  line), and "Not drawn, lit: …" when lines were capped. It is placed by a bounding-box check so it never covers a lit
  step, its name, a stub or a chord; the details are a click away (the cell). The screen-reader label still says it in
  full ("Reads … · Feeds … · Back to … if …").
- **Files and folders** (level of detail) are small dots in a straight-lined tree under their step — solid = exists,
  dashed ring = not made yet; a piece folder has a thin progress ring. They show only once zoomed in past 1.35 × the fit scale (relative to the fitted map, so pane width does not matter;
  never below scale 0.5, where collisions are still guaranteed), or while their step is pointed at, focused or open in the
  panel; at the default fit the map is only circles, halos, lines and names.
- **Change… where it is shown.** A quiet **Change…** text action sits beside a decision (A-NN) in a step or phase cell, and
  in the lens centre card beside Open / Read here, only where the Change flow supports the element (the page's own
  `ItineraryActions.changeable` check: assumption answers, REQ/US/E lines, `*.schema.json` files) — nothing is shown for the
  rest. It opens the same change composer for that one element without touching the basket (`ItineraryActions.change(ref)`).
  A document that holds several such items (`assumptions.md`, `requirements.md`) shows one quiet **Change an item…** in the lens
  instead: a small list (`A-02 · what happens to items already past their date`) built from the model's elements defined in that
  file that pass the same check; arrows move, Enter picks, Esc closes it, and the pick opens the change composer.
- **The composer never covers a cell or the lens.** In the graph view Ask / Brief / Change dock as a card on the right edge and the
  open cell or lens lays out in the space left of it (the cell is re-laid out and re-centred, the lens narrowed; the card tells
  the page through an `itinerary:composer` event). Under ~760 px the card is a sheet over the map instead (× / Esc return).
- **Moving around** — wheel / pinch zooms at the pointer, drag pans, double-click zooms in; buttons − + (now) Fit;
  keys `+` `−` `0` and the arrows; Tab walks the steps in reading order (a focused step opens its files to Tab into),
  Enter opens. Hovering or focusing a node lights up what it is related to and dims the rest, with the slim tooltip chip.
  The fitted view frames the stroke with its names and notes with little air above and below (8 world px), and keeps
  clear of a measured bottom band (the dock: the Map view button and the slimmer zoom buttons); in graph mode the header is
  a little tighter too — so the map fills noticeably more of a wide pane (1400 × 860: fit scale 0.62 → 0.73; 800 × 600:
  0.31 → 0.41), and the whole map still shows at 800 px. The first view is the whole map, fitted again if it changes size before you touch it (the face loading); only on small panes (narrower than about 620 px) does it then drift towards where the project is now.
- **Clicks** — a step grows into a **cell**: the map zooms so the step sits left of centre, the circle is redrawn
  large with its own seeded halo (alive if it is the current step), growing from its size on screen. Its files and
  folders orbit it as satellite dots (wide: two arcs on the left, clear of the flow line; narrow, < 720 px: an arc
  over the top, names on hover / focus) — click a file to open its **Document lens** (below; right-click keeps the
  small card: Show in folder / Open / Read here / Copy path / its step), a folder to show it in the file manager. Its
  essentials (what happened, what the step does, who worked on it, your decisions) sit beside it (wide: right of
  the cell, under the flow line so the next step stays visible; narrow: underneath), with "All details →" for the
  full panel. The neighbours stay visible, smaller and faded. Behind it lies a **veil**: organic white dust built
  from the halos' own contour family — opaque under the laid-out content (the cell, every satellite and the card,
  measured from their real boxes plus a margin, so it fits at every zoom and pane width), then thinning out in
  seeded, blurred puffs in three ever softer layers; never a rectangle or a plain radial gradient, so no text sits
  on a line or label of the map. Esc, a click on empty canvas or × shrink it back to the exact former view (and
  focus returns to the step); Tab moves through the card and satellites; with "reduce motion" it opens and closes
  without animation. A file that exists opens the Document lens; a folder is shown in the file manager (through
  `serve.py`'s `/__open`; under a plain static server the path is copied instead). A dashed one says which step will
  create it. A file on the map itself (zoomed in) opens the lens too; right-click gives the small card.

- **Phases open on the map too**: a click on a phase in the header bar (or any phase link outside a panel, or
  `?view=graph&phase=…`) frames that phase's steps on the map — the rest steps back, as around a cell — and its
  essentials sit beside them on the same organic white veil: name, state, its steps drawn small in their map states
  (click one, there or on the map, and it grows into its own cell), the pieces, your decisions (or what you will be
  asked), files (each row opens that file's Document lens; Back returns to the phase card). Steps work the same way: a step link outside a panel (the header's "Waiting for your answer", or
  `?view=graph&stage=…`) opens the step's cell. Esc / × / empty canvas return to the exact former view.

"All details →" opens the full detail over the map's right side; Back / Esc returns to the map exactly as it was.

**In the graph everything is one white sheet**, whatever the stored theme (Linen, Card, Riso, Clean) or the system's
dark mode: the map, the header, the cells, the full-details panel, the reader, decisions and the toast all take one
neutral token set — white surfaces, the map's ink and greys (done in ink, like the black circles), one accent blue
(the living halo), one warm amber (the waiting halo) — with Geist type and no theme ground, texture or print effect
(`theme.js` flags graph mode before the first paint, so there is no dark flash). The list view keeps its theme and
mode.

## Document lens — what a file draws on, what builds on it

A file, in the middle of its own neighbourhood. Click a file anywhere — a cell's satellite, a phase card's file row,
a file on the map, or **Connections · N** in the reader's header (List view too) — and the lens opens **in place of
the cell**, on the same organic white veil (`graph.js` `veilMarkup`, the cell's puff family; in the List view it sits
in the detail pane on the theme's surface). `?lens=<project path>` links straight to it. `lens.js` draws it; nothing in
it knows about Jacquard: the connection types, their names and their line styles come from `connections.json`
(below) through `state.json`.

- **Layout: an ego network, read left → right.** The file in the centre (a document glyph — braces for data files, `<>` for code —,
  its title from its first heading or a JSON `title`, its path in a muted mono line, "Draws on N · Built on by N",
  Open / Show in folder / Read here / Copy path). **Left: what it draws on** (the files it references). **Right: what
  builds on it** (the files that reference it). One hop by default; **2nd hop** adds a column on each side, faded
  ("Further back": what the left files draw on; "Further on": what builds on the right files; never a file already
  shown), ordered by the mean position of their parents so lines cross as little as possible.
- **Neighbours** are calm cards: title (full path on hover), a small badge per connection type (its line sample and
  name), the number of references, and the IDs / link texts in a muted mono line ("A-02 · A-03"). At most **8** per
  column; the rest fold into **+N more**, a compact expandable list with one shared connector. Empty columns say so
  ("Draws on no other file", "Nothing references this yet", "(on the layers shown)", "All layers are off").
- **Connectors** are the map's linear connectors: orthogonal, rounded right angles, one per neighbour and type, every
  one flowing left → right with a small arrowhead at the citing end. Each leaves its card level, runs in its **own
  lane** in the gutter and enters a **port** on the centre's edge; ports keep the neighbours' order and sit level with
  them where the centre is tall enough (a straight line). Lanes are **nested** (of what rises to the centre, the
  lowest port takes the lane farthest out; of what falls, the highest), so connectors of one side never cross; the
  second hop uses the same nesting, ordered by port, sharing a lane only where vertical runs do not overlap. Gutters
  are as wide as their lanes need (≥ 7 px apart); a narrow pane shrinks every part proportionally towards its minimum
  and only then scrolls sideways (below ≈ 620 px the columns stack: the file, what it draws on, further back, what
  builds on it, further on — no lines). One **line style per type** (`style` in `connections.json`).
- **Layer chips** at the top (**Links · Traceability · Code · Sources**, each with its line sample — they are also the
  legend; the chip's tooltip says what the type means) toggle a type; the choice and the 2nd hop are remembered per
  browser (`localStorage`, guarded). All four are on by default (a type can opt out with `default_on: false`): in the
  demo Sources never crowds a view, it is a few dotted, muted cards. One look per type: **Links** a solid ink line,
  **Traceability** a dashed blue line, **Code** a *double* green line, **Sources** a dotted grey line.
- **Code.** A piece's `touched-files.txt` (`[SHA] path` lines), its handoff and step spec name the code files it
  touched; a code file points back at what it serves — a spec ID in a comment (`# gates: E-02.1`, `REQ-01`, `S02`), a
  test named after a criterion (`test_e02_1_…` serves E-02.1), the tests a step spec names, imports between code
  files, a spec or data file it reads. A code file is a card with a code glyph and a language tag (`Python`, …); at the
  centre it has a code glyph and **Read here** shows the source, monospace, with line numbers. A path listed but not
  on disk (a file the piece touched that is not in this checkout) is a **dashed** card, "not in this checkout".
- **Sources.** Every external web page cited in the research files — the technology landscape, the research agenda,
  decision records, each piece's `knowledge.md`, the tech stack — is a neighbour on the left: a globe glyph, the
  domain plus the link's own title (or, without one, the shortened path), the line numbers and the page's path in the
  muted line. Click it and the page opens in a **new tab** (`noopener`). Hover shows the citing line and its line
  number. More than three pages of one domain fold into one card, **"docs.python.org · 4"**; Enter / click expands
  them into one card each.
- **Hover or focus** a line or a card: the related connectors ink, the rest recede, and a chip shows the **exact
  lines**: the ID or link text, "line N", the trimmed line itself, and — for an ID — what it is ("A-02 · what happens
  to items that are already past their date", from the definition's `note`).
- **Walk the trace:** click (Enter) a neighbour and the lens re-centres on it; the **breadcrumb** keeps the files you
  walked through (click one to go back to it; a long walk keeps its start and last three). **Back** (and Esc, ×)
  leaves the lens to exactly where it was opened: the cell, the phase card, the map or the reader.
- **Keyboard:** Up / Down move within a column, Left / Right across columns (to the nearest card), Home / End, Enter
  re-centres, Esc leaves; focusing a card shows its chip. Reduced motion: no fades.
- **Measured** (`ItineraryLens.check()` in the console — cards overlapping, connectors through a card, connectors
  sharing a run, perpendicular crossings, the smallest gap between lanes and between any two parallel runs): every one
  of the 40 demo files (documents, data files, code, the one listed-but-missing file) centred in turn, with and
  without the 2nd hop, under six layer combinations (all on, Links + Traceability, Code, Sources, Traceability +
  Code, Links + Code + Sources), at 800 × 600 and at 1400 × 860 (480 views each, 1,653 connectors) — **0 overlaps,
  0 through a card, 0 shared runs, 0 crossings (beyond the 2nd hop's forced ones), lanes ≥ 9 px apart in the first hop,
  parallel runs of different connectors ≥ 6.5 px apart everywhere, no sideways scrolling at 1400**; at 800 the 2nd hop
  with several layers on needs more lanes than the pane holds in 22 of the 480 views, and those scroll sideways
  (rather than squeeze lanes closer than 7 px). The List view's pane and the stacked phone layout checked by eye.

## connections.json — connection types (the spec)

`build-state.py` reads `itinerary/connections.json` (or `--connections FILE`) and writes two things into `state.json`:
`references` — **per file, the list of what it points at**: `{to_file | to_url, type, via, kind, line, snippet}`
(`via` = the ID or the link text, `snippet` = the trimmed line, ≤ 160 chars, centred on the match) — and
`connections` — the types (id, label, description, style), `files` (title, absolute path) and `ids` (where each ID is
defined, with its note). Standard library only, regex only, deterministic, no network, no LLM (the demo: 39 files,
127 references, ≈ 50 ms). A file citing itself is no connection; IDs defined in several files (one
`assumptions.md` per feature) resolve to the definition nearest the citing file (longest common folder). An invalid
file never stops the page: its problems land in `connections.warnings`, and `--check` fails on them.

```jsonc
{
  "version": 1,
  "scan": {                                // which files are read (globs from the project root; ** = any depth)
    "include": ["specs/**/*.md", "specs/**/*.json", "tech-stack.md"],
    "exclude": ["specs/.pipeline-state/**"],
    "max_files": 1500, "max_bytes": 300000
  },
  "types": [
    {
      "id": "trace",                       // lower-case slug
      "label": "Traceability",             // the layer chip and the badge
      "description": "…",                  // the chip's tooltip
      "style": { "line": "dashed",         // solid | dotted | dashed | double
                 "colour": "accent" },     // ink | accent | warm | muted | green | violet (the page's tokens)
      "default_on": true,                  // optional
      "enabled": true,                     // optional: false = ignored
      "detect": [                          // one or more rules, of four kinds:
        { "kind": "links",                 // a markdown link [..](path), or a path in backticks / plain text,
          "markdown": true, "paths": true, //   that resolves to an existing project file — from the citing file's
          "extensions": ["md", "json"],    //   folder, from the root, or (resolve_suffix) as the one file whose path
          "resolve_suffix": true },        //   ends with it ("landscape/x.md" from anywhere)
        { "kind": "ids", "name": "Assumption",       // the ID's kind (shown in the chip)
          "pattern": "A-\\d{2}",                     // how a use looks (matched as a whole word)
          "defined_in": [{ "glob": "specs/*/assumptions.md",
                           "anchor": "^###\\s+(A-\\d{2})\\b",   // where it is DEFINED (group 1 = the ID), or "filename"
                           "note": "\\*\\*Brief is silent on:\\*\\*\\s*(.+)" }],   // optional: a short note, searched
          "referenced_in": ["specs/**"] },                       //   from the anchor to the next one
        { "kind": "urls", "name": "Source",          // every http(s) URL: an external neighbour (opens in a new tab);
          "skip_hosts": ["localhost"] },               //   a markdown link's text becomes the page's title
        { "kind": "manifest", "name": "Touched file", // a path (or module name) written on a line of a listing or an import:
          "line": "^\\s*(?:[0-9a-f]{7,40}\\s+)?(\\S+)\\s*$",   //   group 1 (or (?P<path>…)) is the path
          "missing": true,                            //   a path that is not on disk is still a (dashed) neighbour
          "module": { "sep": ".", "suffixes": [".py", "/__init__.py"] },   // optional: group 1 is a module name (a.b → a/b.py)
          "roots": ["", "src"],                       //   and where such a module may live
          "referenced_in": ["specs/**/touched-files.txt"] }
      ]
    }
  ]
}
```

Every rule may also carry `referenced_in` (globs: only these files are scanned for it), `not_referenced_in` (these are
skipped; a type may carry both too) and `exclude_pattern` (lines matching it are skipped). An `ids` rule may reuse
another rule's definitions instead of its own (`"like": ["trace"]` — a type id or a rule's `name` — so code that cites
`A-02` or `E-02.1` is a *Code* connection to the same definition) and rewrite what it matched (`"pattern":
"test_[eE](\\d{2})_(\\d+)\\w*", "as": "E-\\1.\\2"`: a test named `test_e02_1_…` cites E-02.1). Top level, `languages`
maps a file extension to a language: such a file is code (glyph, tag, line numbers).

**Shipped for Jacquard:** **Links** (solid ink), **Traceability** (dashed accent), **Code** (double green) and **Sources**
(dotted muted). Traceability's IDs are: assumptions `A-NN` (defined by `### A-NN` in `specs/*/assumptions.md`, note = what the brief is silent on), decision
records `ADR-NNN` (by file name in `specs/architecture/adr/`), drivers `D-NN` (rows of `drivers.md`), requirements
`REQ-NN`, evaluation criteria `E-NN.N` (rows of `eval-spec.md`), pieces `SNN` (headings of `slice-plan.md`) and
contracts (`*.schema.json` by file name in `specs/*/contracts/`). The demo files carry a few cross-references so the
trace walks: assumption A-02 → the PantryItem contract (cites A-02, A-03, E-01.1, E-02.1) → eval-spec (cites REQ-NN
and A-NN) → slice plan → the pieces' step specs and handoffs; and criterion E-01.1 → eval-spec → `tests/test_items.py` (named
`test_e01_1_…`) → `src/pantry/models.py` (what it imports) → the piece's `touched-files.txt`.

`--check` validates the file (shape, slugs, styles, every regex compiles; a problem fails the check) and warns when a
`defined_in` glob matches no file in the bundled demo.

## Use it as a blueprint

What is pipeline-specific lives in data — `stages.json` (the steps) and `connections.json` (what counts as a
reference) — so other pipelines can declare their own steps and connection types without code changes.

## Type and the span (the precise chrome around the organic map)

The map is organic; everything around it — header, progress, panels, list chrome, controls, legend — is drawn like a
structural drawing: one type family, hairlines, exact pixels, one accent.

- **Type: Geist + Geist Mono** (Vercel × Basement Studio, SIL Open Font License 1.1 — `fonts/OFL.txt`). Geist, a
  Swiss-precise neo-grotesk made for interfaces, sets the text, headings, map labels and chrome (tabular figures for
  dates, counts and durations); Geist Mono is the drawing's annotation voice: phase numbers, spaced-capital eyebrows
  ("PHASE 3 OF 6"), and the Card theme's metadata. Self-hosted in `fonts/` as variable woff2 (weight 100–900, Latin
  subset: 29 KB + 23 KB), `font-display: swap` behind the system face; no CDN, works offline. (Space Grotesk was
  tried first: more character, but less calm in running text; Satoshi / General Sans were ruled out — Fontshare's
  licence forbids redistributing the files.)
- **The phase bar: planets and moons** (`drawOrbits` in `app.js`). Every phase is a point in the map's node
  vocabulary (a "planet": done hard-baked black — a disc, a fine kiln line inside, one crisp ring; working now blue
  with its living halo, breathing; waiting amber and ringed; up next with an orbit; ahead small grey), joined by one
  thin quiet line, ink as far as the work has come. Its steps are small points ("moons") on a thin orbit ring round
  it, each in its own state (`nodeDot`: done black, working blue, waiting amber, up next ringed, ahead grey, skipped
  dashed); the phase names sit below. Calm at normal size (planets ≈ 12 px, moons ≈ 3–5 px); pointing at a moon shows
  "Step · state". **Focus + context** (graph mode): clicking a step on the map (its cell), a phase in the bar or a
  phase link (its phase card) — or a `&stage` / `&phase` deep link — smoothly widens that phase's segment to take most
  of the bar; its moons leave the orbit and line up along the line, each with its short name and **only time and
  sequence** from `state.json` — when it ran (start → end, or "running 19h 30m"), how long, how many helper runs, and
  a small dot where you decided something — the clicked step emphasised; the other phases shrink to small planets
  with tiny moons and keep only their numbers. No relations, files or decision text (the map and the cell have
  those). Esc / closing the cell returns the bar to the overview with the same movement (instant under reduced
  motion). The buttons stay what they were (click opens the phase card, Left / Right / Home / End); their labels
  read e.g. "Phase 5 of 6: Building it, piece by piece (Now; 1 of 3 pieces done, working now on Building it, tests
  first)". The narrow detail bar draws the same planets, smaller; the pieces bar keeps its ribs.
- **The span** (`drawSpan` in `app.js`; now only the pieces bar), after Calatrava's ribbed structures (the Milwaukee brise-soleil, the Oculus,
  the cable-stayed spans): a run of slender ribs across all six phases (64 px tall), every rib pointing away from one
  focal point far below the bar, so the run fans very slightly; rib lengths follow one asymmetric arch across the
  whole width (rising to a crest at about 62 %, falling back more gently). Each phase is a **bay**, articulated: a
  clear gap between bays, each on its own length of spine with small abutments at both ends and its own tension line
  through its tips. The states use the map's palette, step by step (below): done ribs solid ink (like the black
  circles), the step working now in the accent with the living node, waiting for you in the warm colour, ahead in light
  grey that stays clearly visible, a step that looks skipped dashed in the warning colour. The phase on screen gets a
  dimension line. The geometry is measured from the real button boxes on every render and resize, so it is crisp at
  any width; the drawing is `aria-hidden`, the buttons on top carry the labels (Left / Right move along them). The same span, smaller, draws the narrow detail bar and the pieces bar.
- **The ribs are the steps — one rule.** Each bay is drawn from its phase's actual steps (`data-steps` on the
  button): exactly **one rib per step**, evenly spaced across the bay (each step owns an equal slot, its rib in the
  middle of it) — no groups, no doubled ribs, no caps. The state is the rib's ink only, in the map's palette:
  **done** solid ink · **partly done** ink up to the share done, then light grey · **working now** accent · **waiting
  for you** warm · **skipped** a clearly visible dashed grey rib (looks skipped: dashed warning colour) · **up next**
  mid grey · **not started** light grey — both "ahead" greys are ≥ 3:1 on every theme's ground (`--rib-later`,
  `--rib-next`), so a rib never looks missing. **The build phase** has one rib per loop step too, aggregated over the
  pieces: done when every piece is through it, partly done (ink up to the share of pieces through it) when some are,
  and the piece being built gives the live state (working / waiting / up next) of the step it is at.
- **A dot on every rib's tip — the map's node vocabulary in miniature** (`nodeDot` in `app.js`, in the map's own
  colour tokens: `--accent` is the living halo, `--wait-node` the waiting halo, `--node-orbit` the up-next orbit, which
  the map's `.horb` uses too): done — a small hard-baked dot (crisp disc and a fine concentric ring, no halo); partly
  done — a black dot (the rib shows the level); working now — a blue dot in a small soft halo that breathes gently
  (still under reduced motion); waiting for you — an amber dot with a ring; up next — a grey dot in a thin orbit ring;
  not started — a small grey dot; skipped — a dashed outline. Tiny and calm (≈ 4–7 px; working now ≈ 8 px with its
  halo), so the bar stays an overview. **Pointing at a rib** shows a tiny tooltip "Step name · state" over it (the
  build phase adds "· 1 of 3 pieces through"); focusing a phase with the keyboard shows it for the step that matters
  most there. The phase buttons stay what they were (click, Left / Right / Home / End). The pieces bar uses the same
  rule — one rib per step of each piece, with its dot (its tooltip "Piece 2 · Step · state") — and the focus card's
  mini-stepper the same dots on a hairline (no ribs).
- **Chrome**: List | Graph is a hairline segmented control (the chosen view inked); chips, cards and the zoom buttons
  have small, square-ish radii.

## Themes

Four looks, switchable in the list's footer ("Look") and, in the graph, under **Map view → Appearance** (it changes the
list and the step panels; the map stays a white sheet), remembered per browser; `?theme=linen|card|riso|clean` in the URL
wins (and `?mode=light|dark` forces a mode). Each has a light and a dark variant that follows the system. Texture
sits only on the page ground and on chrome (rail, phase bar, card edges), never on the reading surfaces (detail,
reader, decision cards). Everything is CSS gradients or a tiny inline SVG noise filter: no images. All four share
the type and the progress geometry below; Riso's doubly printed heavy title is the one place where a theme's
voice pulls against the precise chrome.

- **Linen** (default) — undyed linen ground with a fine warp/weft slub; natural-dye colours: indigo for now, madder for
  "waiting for you", woad green for done, logwood violet for "looks skipped". Finished phases are joined by a plied
  thread (woven in), what is ahead by a single bare warp thread; phase-bar segments are woven bands with a twill,
  unwoven ones show bare warp; the focus card is a swatch with a running stitch; on wide screens the list ends in a
  selvedge with a madder line; titles in a book serif. At night: indigo cloth with weld-yellow thread.
- **Card** — the punched loom card: manila stock, carbon ink, carbon-copy violet for now, saffron for waiting. The phase
  and pieces bars are rows of punch positions (punched in colour when done / now, printed and unpunched ahead); the rail
  is a perforation ahead of the work; the focus card has the card's cut corner; metadata is set in monospace. Dark: carbon.
- **Riso** — a two-ink risograph print on natural paper: medium blue for now, fluorescent pink for waiting, hunter green
  for done. Finished bar segments are a halftone screen (they recede), the current one solid ink; titles are printed
  slightly off register; the focus card carries the second ink as an offset block. Dark: inks on black stock.
- **Clean** — the original neutral look.

Colours are `light-dark()` token pairs in `style.css` (one block per theme); `theme.js` (loaded in `<head>`, so the first
paint is already themed) sets `<html data-theme>`. All text tokens are ≥ 4.5:1 and state marks ≥ 3:1 against every
surface they sit on, in both modes, including the darkest/lightest pixel of the texture.

## Open it

From the project folder:

```
python itinerary/serve.py          # python3 on macOS/Linux
```

then open <http://localhost:8765/itinerary/>. In the Claude desktop app, the orchestrator can do this for you:
copy the `itinerary` entry of `launch.example.json` into `.claude/launch.json` and run `preview_start`
(name `itinerary`), then navigate to `/itinerary/`. Or just ask Claude: "open the itinerary".

`serve.py` is plain standard-library Python: it serves the project folder on **127.0.0.1 only**, refuses
hidden paths (`.env`, `.git/`, `.claude/` …; public pipeline state is allowed, action inboxes and attachments are
private), and rebuilds
`state.json` whenever the page polls it (every 3 s, throttled to once per 2 s) — so the page is live.
`python -m http.server 8765` from the project root also works (then run `build-state.py` to refresh), but
it would also serve `.env` to the local browser — prefer `serve.py`.

**Files on your computer.** Every file row has **Show in folder** (Finder on macOS: the file selected in the file
manager), **Open** (its usual app) and **Copy path** (the full path); clicking the row reads it in the page. The
first two go through `serve.py` (`POST /__open {path, action: "reveal" | "open"}`) and are guarded: 127.0.0.1
only, Host/Origin must be localhost, a random per-run token (handed to the page by `GET /__config`, which other
sites cannot read) is required, JSON only, the path must resolve to an existing file or folder inside the project folder
(not the folder itself) that is not hidden (`.env`, `.git/`, `.claude/` …), and nothing goes through a shell. Add `?editor=code` to the page
URL to open files in VS Code (`code -g`) instead of the default app. Under a plain static server these two buttons
are hidden; Copy path still works. Files the pipeline wrote that no stage pattern names (`specs/**`, `reports/**`,
`PIPELINE_IMPROVEMENT_CRITIQUE/**`) are listed too, under the step that most plausibly made them ("More files"), or
under "Other project files" at the bottom of the overview.

**Demo:** `python itinerary/serve.py`, then <http://localhost:8765/itinerary/?state=demo/state.json> — a
made-up project ("Pantry Pal") frozen mid-build (see `demo/README.md`).

## Ask and Brief

Select context from the map, a file or the lens using the **+** on hover/focus, **Shift+click**, or **B** on a
focused element. With nothing selected there is no basket tray. With a selection, a slim line offers the count,
**Ask**, **Brief**, and Clear; click the count to inspect or remove individual selections.

Ask starts with a question field and Send. Brief starts with what Claude should do and Send; open **Your context and proposal**
to add constraints or personal knowledge. The context preview and suggested additions open on demand. Suggestions
describe recorded neighbours, multiple definitions or date-based review signals, not established conflicts or
missing requirements. They never change the selection without your action.

Sending **queues** the action locally for the Claude Code `UserPromptSubmit` hook, which attempts handoff with
your next chat message. It does not start a Claude run or prove the action was received. The preview shows the
frozen handoff body: a complete inline message, or an instruction to read a complete local attachment. Open
the attachment preview to inspect its contents. The hook sends whole packets or defers them; it never silently
cuts your request to fit. If relevant files change, Send opens a refreshed preview for review before resubmission.
**Copy full context**, **Keep the basket**, and **Messages** are available under More options. A queued message
also offers **View receipt**. Messages distinguishes queued, unconfirmed handoff, reported read acknowledgement
and failure; an explicit retry preserves the ID and payload and may repeat work. Read acknowledgements are
consumer-reported, not independent proof of reading or successful execution.

**Pinned comments.** Open **Notes** under More options to save a note about the selection. Notes survive page
reloads and live in `specs/itinerary-comments.jsonl`; they can be resolved or reopened without changing an item's
lifecycle. **Show all project notes** also reveals notes whose original items no longer exist. **Send as feedback**
adds the note to a Brief, preserving the current draft, proposal and selections. Review it and Send through the
same normal chat and iteration gates. Saving or resolving a note alone does not queue a message.

For development, `serve.py --inbox <temporary-file> --comments-root <temporary-directory>` keeps test actions
and notes out of the real project. From `itinerary/`, run `python -B -m unittest discover` for delivery, HTTP,
annotation and real hook checks; run `python build-state.py --check` for model checks. The real hook test needs
the parent pipeline hooks and Bash and reports a skip when either is absent.

## Problems and their views

Start from a problem, not from "the whole software". The header has one calm control, **Problems ▾** (it
reads **Problem: <title> ▾** while one is active). Its menu lists the open problems with their number of views,
**New problem…** and **Show resolved**. Choosing a problem makes it the *active* problem: it is remembered for the
browser tab and in the link (`&problem=<id>`, plus `&pview=<view_id>` for an open view).

While a problem is active, a slim row sits directly under the header: **Map · <view title · notation> · …**.
A view replaces the canvas with a white sheet (the map keeps its zoom and pan underneath; in the List view the sheet
takes the list's place). **− Fit +** zooms; large views scroll. Click (or focus and press Enter) a diagram item to see its
evidence (path:line and the source snippet; interpretations with reason and confidence). **Open on the map ›**
opens the item's `model_ref` as its cell or lens, and **Read <file> ›** opens the cited file in the reader. Inferred items
are blue and tagged; highlighted items are amber, as the renderer (`views/render.js`) draws them. Interpretations,
left-out items, open questions and "worth checking next" are under **Scope and open questions**. A problem without
views shows **No views yet — Investigate ›**, or **Views being prepared…** after an investigate request.

**New problem…** (menu) or **Investigate…** (basket tray, starting from the basket) asks for a title, what happens,
and whether to include the basket's items as starting points. **Save and investigate…** opens the frozen preview of
the new verb `investigate` — the same reviewed bridge as Ask/Brief (preview hash, source fingerprint, inbox,
receipts). Claude is told to follow `prompts/view-composer.md` exactly, extract facts with `facts/extract.py`
into the problem's `facts.json`, write up to three view specs into the problem's `views/` folder, validate each with
`views/viewspec.py` until valid, never change code, and report the views in the chat. The page picks the files up
by itself on its next poll. **About this problem…**, **Mark as resolved** / **Reopen**, **Investigate again…** and
**Stop showing this problem** are in the same menu.

Records (UI-owned, like notes; never pipeline files or map folders):

```
specs/problems/<id>/problem.json   {id, title, description, elements, status: open|resolved, created, updated, investigation?}
specs/problems/<id>/views/*.json   the composer's full output ({problem, hypotheses, views: [...], …}) or one view per file
specs/problems/<id>/facts.json     the fact catalog the views' fact-id evidence refers to (optional)
```

`build-state.py` lists every problem and its views in `state.json` (`problems`), validated with `viewspec.py`:
an invalid spec is listed with its errors (struck through in the row, errors on its sheet) and never drawn. It also
adds `problem:<id>` and `view:<id>/<view_id>` elements with `contains` relations to the model, so problems and views
can be selected and briefed like anything else. Only the facts a view cites are copied into `state.json`. The
optional view field `title` (2–5 words) labels the view in the row; otherwise the question is used. Valid views in
accepted C4/UML deployment views render nested nodes, instances/artifacts and connections; unsupported renderer forms fall back to an inspectable element list.
`POST /__problems {operation: list | create | update | resolve | reopen}` has the same guards as `/__action`
(token, Host/Origin, JSON, size cap); ids are confined to `specs/problems/`, writes are atomic and revision-checked.

The demo has one problem with the two example views: open
<http://localhost:8765/itinerary/?state=demo/state.json&view=graph&problem=items-saved-without-best-before>.
Its `facts.json` is a copy of `facts/demo-facts.json`; refresh both when the demo sources change.

## Change loop

A scoped change to existing code (design and contract: `CHANGE-LOOP.md`). The person says what and why, what must not
change and how we know it is done; Claude finds the files. Records live in `specs/changes/<id>/` and are written only
through `changes.py`: `change.json` (the brief), `scope.json` (Claude's scout proposal, checked by
`python itinerary/changes.py validate-scope <id>`), `review.json` (the person's approval), `progress.jsonl` (one line
per loop step, `changes.py progress …`). `POST /__changes {operation: list | create | update | status | review |
abandon}` saves them (token-guarded, revision-checked, 409 when stale); the verbs `scout` and `loop` on `/__action`
queue the fixed tasks through the reviewed bridge. While a loop runs, `specs/changes/active.json` switches on
`hooks/change-guard.sh`, which denies edits to frozen paths and check files. `state.json` lists each change with its
validated scope, progress summary and per-node status (`changes`), plus `change_guard` (the running change and whether
the hook is installed). Grex never edits code, commits or merges; the person approves the result.

## Research networks

The shared viewer also renders `research.network`: graphical cards for questions, options, recorded findings,
sources and decisions. Separate saved views show what a topic's research recorded and how it informed a choice.
Click a card or link for its exact local citation, open the source document, or add its context to a Brief.
There is no external-source fetch or autonomous research on refresh. `recorded` means present in the document,
not verified true; explicit `unverified` and `reasoning` labels remain visible. Dates appear only when recorded.

Architecture companions live in the existing `specs/architecture/views/` collection. Stage 06 uses
`specs/{feature}/slices/*/views/research/*.json` (include the slice ID in each view ID). Both use
`perspective: research` and the same exact-citation/source-snapshot checks as design views. These folders are
reserved viewer artifacts and never count as stage completion. The orchestrator creates the companions after
the restricted researcher returns; those agents keep their original scopes. See
[research-view-composer.md](prompts/research-view-composer.md).

Research networks disclose **Use Caramel checks for this research** under Scope and open questions. Default off; the saved preference applies to the next research pass. An explicit local exporter projects exact bound claim results, with check failures, support passages, reviewer independence, task/scope and source freshness. Refresh never starts research or a checker. Pantry Pal has no bound assessments, so enabling it shows no results yet. See [CARAMEL.md](CARAMEL.md) for setup and limits, and [USER-TESTING.md](USER-TESTING.md) for the manual test sequence. Every diagram has **Back to map**; Escape dismisses evidence first, then exits the diagram.

Demo: `?state=demo/state.json&view=graph&design=stage-architecture&pview=research-recipe-options`
shows recorded recipe research; `pview=research-decision` shows decision provenance. The research stage has
`?state=demo/state.json&view=graph&design=stage-research&pview=s02-date-research`.
The demo sources are illustrative saved records, not current product recommendations.

## Design views during the Jacquard build

Open the architecture, detailed specs or walking skeleton step and choose **Explore design ›**. The existing
view switcher shows that stage's saved diagrams. The same stage collections are available inside the existing
Problems menu. Views say **Planned design** or **Implementation view**, and use the same source evidence,
file reader, model links and context basket as an investigation. Stage collections have no problem-editing controls.

Jacquard's stage and agent instructions now produce these companions as part of their normal work:

- Architecture: one planned view per serious candidate before Gate B, then a separate chosen-architecture view.
- Feature design: a planned view when a concrete design question benefits from a diagram.
- Walking skeleton: a planned thin path before code, followed by observed implementation and, where useful,
  a comparison accounting for every planned part. Open **Scope and open questions** for the comparison and its evidence.

The browser discovers saved artifacts on refresh; it never starts an agent. Stage gates and source documents
remain authoritative. A source change makes an affected view stale, lists the reason, and prevents drawing it
until the composer regenerates and reviews it. Snapshot checks establish freshness, not semantic truth.

The profile's `view_sources` rules reserve dedicated artifact folders, whose contents do not count as pipeline
outputs or change the active feature. The current profile uses:

```
specs/architecture/views/*.json
specs/<feature>/views/design/*.json
specs/<feature>/views/skeleton/*.json  # colocated facts.json for implementation evidence
```

Follow [prompts/stage-view-composer.md](prompts/stage-view-composer.md). After composing, the orchestrator stamps
sources, validates notation, then runs the collection check. From the Jacquard checkout, for example:

```
python -B itinerary/stage_views.py stamp "<project-root>" "specs/architecture/views/*.json"
python -B itinerary/stage_views.py check "<project-root>" "specs/architecture/views/*.json"
```

Use concrete quoted roots; patterns resolve from the target project. `check` also checks exact source citations,
unique view IDs, comparison baselines, references and complete coverage. It prints errors per view and exits nonzero
when a collection is invalid. It does not approve a design or a stage. Existing artifacts require composition
once; the viewer cannot reconstruct a past architecture decision merely from its completion marker.

The demo has seven stage views: three candidates, the chosen architecture, feature design, skeleton plan and
implementation comparison. Open <http://localhost:8765/itinerary/?state=demo/state.json&view=graph&design=stage-skeleton&pview=skeleton-observed>.
Its report claims a browser tracer; the supplied code slice does not establish that path, so the comparison
marks it **not checked** instead of claiming a reproduced run.

## Where the data comes from (nothing is narrated)

| Source | Gives |
|---|---|
| `stages.json` | **The single source of truth for the diagram**: stages, phases, plain-language texts, gates, agents, outputs, completion rules. The page draws itself from it at runtime — no hand-drawn picture to drift. |
| `specs/**`, `tech-stack.md` | Whether each step is done (its files exist — the same rules as `hooks/validate-state.py`'s stage ladder), the files to link, decisions parsed from answer slots (`assumptions.md` Status + Operator resolution, `drivers.md` Q-NN answers, `candidates.md` Operator decision record, ADR status / decision). Parsing is forgiving: when a template changed, the file is linked instead. |
| `specs/.pipeline-state/continue.md` | The orchestrator's resume note: current stage, slice, pending gate / unanswered IDs. |
| `specs/.pipeline-state/events.jsonl` | Which helper ran when: one JSON line per `SubagentStart` / `SubagentStop`, written by the hook `.claude/hooks/itinerary-events.sh` (agent type + id, active slice, first 600 chars of its final message). **Tracked in git** — it is history a person continuing the project cannot recreate. |
| `specs/.pipeline-state/active-slice`, `current-stage` | Which piece is being built; whether a builder run was the walking skeleton. |
| `git log` (one call) | File dates that survive a clone; commits made while a helper ran; which regions and files changed recently. |
| The project's source (`facts/extract.py`) | The structure: regions, files, and the imports and calls between them (see "Plain repositories"). |
| `connections.json` + the files it names | The Document lens: per file, what it references (links, IDs, URLs) — see "connections.json". |

`build-state.py` combines them into `state.json` (derived, git-ignored). "Where we are" is, in order:
a helper running right now (events log) → the resume note → the first step whose files are missing. If the
resume note and the files disagree, the page says so instead of guessing. A start with no recorded finish
older than 12 h is shown as "no finish recorded".

```
python itinerary/build-state.py                                   # rebuild itinerary/state.json
python itinerary/build-state.py --repo itinerary/demo --out itinerary/demo/state.json
python itinerary/build-state.py --check                           # drift check (also run by hooks/test-hooks.sh)
python itinerary/build-state.py --connections other.json          # another pipeline's connection types
```

**Keeping it in sync with the pipeline.** After changing a stage, an agent or the ladder in
`validate-state.py`, edit `stages.json` and run `--check`: it fails if a `pipeline/NN-*.md` file, an agent in
`agents/`, or a ladder label in `validate-state.py` is not covered (or a referenced doc no longer exists).

No build step, no npm. Optional CDN scripts (pinned `marked` + `DOMPurify` from jsdelivr, loaded `async` so the
page never waits for them) render markdown nicely; offline, files are shown as plain text and everything else works.

**Windows desktop launcher.** `start-grex.ps1` starts the server quietly on port 8805 with testing feedback
enabled and opens the project chooser in your default browser. It reuses an already running Grex server.
The installed **Grex** desktop shortcut runs this script and uses `grex.ico`, converted from the supplied sponge illustration; startup logs are in `%TEMP%\Grex`.

**Testing feedback.** Start the viewer with `python itinerary/serve.py --port 8805 --testing` to enable the
compact bottom-right feedback window. Type or record; transcribed text appears in the same editable field.
Send stores the note and its automatic page snapshot in `itinerary/feedback/`, together with any recording.
The panel has Record and Send, with no photo or image-upload controls. Sending stores feedback locally;
it does not queue an agent request.

## Files

**Measured changes.** Stored feedback can seed a change through the `feedback-change` operation. Scout drafts scope and a repository recipe;
review the recipe once, then Run starts installed Claude Code with your subscription. Stop terminates the process
Grex started. The panel groups final measurements by requested behaviour, with logs/diff and resume details deeper
inside. API/provider credentials refuse launch. See [CHANGE-LOOP.md](CHANGE-LOOP.md) for the contract and verification
limits; this extends the previous chat-only loop.

The repository's `.grex/recipe.json` names existing scripts. Example:

```json
{
  "version": 1,
  "commands": {
    "unit": {"command": ["python", "-B", "-m", "unittest", "discover"], "paths": ["tests"], "timeout": 120}
  },
  "setup": [], "fixtures": [], "fast": ["unit"], "full": ["unit"]
}
```

Use actual executable paths where needed. Commands accept argv or shell text, a project-confined `cwd`, and
evaluator files/folders under `paths`; their contents also identify the evaluator. Optional `start` names a service
command and requires `readiness`, which must poll until ready within its timeout. Environment commands can use
`category: "environment"` and `transient: true` for one retry. Generated fixtures/build outputs belong in ignored
paths, so checks cannot silently change the application candidate. Editing the recipe requires approval again;
editing it during a run is refused.

```text
python itinerary/changes.py check CHANGE_ID unit --phase final --root PATH
python itinerary/changes.py progress CHANGE_ID --step 1 --turn 1 --receipt r-1 --diff-lines 0 --diff-files 0 --root PATH
python itinerary/changes.py reproduction CHANGE_ID unit --root PATH
python itinerary/changes.py cleanup CHANGE_ID --root PATH
```

`--phase baseline --expect fail` records a feedback reproduction before fixing application code; `--phase final`
establishes the final result. Measured progress derives outcomes/diff from receipts and Git; turns stay cumulative.
Records live in `specs/changes/` and `.grex/runtime/`; keep `.grex/runtime/` ignored. Candidate refs are local and
independent of branch commits. `demonstrate_subscription.py` is an opt-in disposable smoke test after signing into
Claude Code. It uses subscription usage; a successful live launch remains to be verified on this machine.

`index.html` · `app.js` · `graph.js` · `lens.js` (the Document lens) · `actions-ui.js` (selection and composer) ·
`actions.py` (context and inbox) · `problems.py` / `problems-ui.js` (problems and their views; drawing is `views/`) ·
`changes.py` (change-loop records, scope validation, progress CLI; the guard is `hooks/change-guard.sh`) · `style.css` · `theme.js` (the page) ·
`connections.json` (connection types) · `fonts/` (Geist + Geist Mono, OFL) · `stages.json` (catalogue) · `build-state.py` (state builder,
stdlib) · `serve.py` (local server, stdlib) · `launch.example.json` (desktop-app preview entry) · `demo/`
(fake project for development and screenshots). Outside this folder: `hooks/itinerary-events.sh` and its two
`settings.json` entries (`SubagentStart`, second `SubagentStop` group), plus `hooks/itinerary-inbox.sh` attached to
`UserPromptSubmit`; see `bootstrap/generate-claude-scaffolding.md`.

## Remove the feature

1. Delete `itinerary/` and `hooks/itinerary-events.sh` (in a bootstrapped project also `.claude/hooks/itinerary-events.sh`).
2. In `.claude/settings.json` (and the template in `bootstrap/generate-claude-scaffolding.md`) delete the
   `SubagentStart` block and the `SubagentStop` group that calls `itinerary-events.sh`; delete the `itinerary`
   entry from `.claude/launch.json` if you added one.
3. Optional: delete `specs/.pipeline-state/events.jsonl`, the `itinerary/**` lines in `.gitignore`, the
   "Grex" section of `00-START-HERE.md`, and the itinerary test block in `hooks/test-hooks.sh`
   (it skips itself when the files are gone).

In this repository the whole feature is one branch (`itinerary`): reverting its commit removes all of it.

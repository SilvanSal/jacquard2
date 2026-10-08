# Itinerary — a live map of the project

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
  Review · Handoff mini-stepper — one rib per step, longer each time, the current one carrying a node — and the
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

## Graph view

**List | Graph** in the header switches to a map of the whole pipeline (`?view=graph` links straight to it; the
choice is remembered per browser). Nothing in it is drawn by hand: `graph.js` builds it from `stages.json` +
`state.json` every time, and it never moves on its own (no physics).

- **Steps are black circles** (a little larger when the step weighs more: outputs, helpers, decisions), the name beside
  each, just under the line. Not started = a smaller grey circle, skipped = a grey ring.
- **The halo carries how finished a step is.** Around each circle: a soft, slightly asymmetric aura (six nested,
  blurred low-opacity contours whose centres drift to one seeded side) and fine hairline strands of the same seeded
  field, bundled into up to three **growth rings**, each strand fading out across the halo. Completion f sets the
  reach (about 1.8 → 3.9 × the circle's radius), the density and the number of rings (one per third of the work; a step that
  repeats for every piece grows a ring per piece of three, the ring being grown only partly drawn). No halo = not
  started · a small, loose halo = partly done · full, rounder, three rings = done · **now** = the halo is alive (it
  slowly morphs along its own field and breathes) with a faint accent tint · **waiting for you** = tinted with the
  theme's "waiting" colour. Shapes are seeded by the step's id, so they never change between polls. Only the current
  step animates; with "reduce motion" it is still.
- **Your decisions** are a tiny dot at a circle's upper right (filled = answered, warm = waiting, open = coming up);
  the tooltip says so and the step's panel has the details.
- **Lines are straight**: thin light grey, the travelled path a little darker. Two phases per row, every row read
  left → right; a "carriage return" leads from the end of one row to the start of the next. The per-piece loop is a
  straight bracket over the build steps ("every piece · 1 of 3 done"); the iteration loop is a short note at the last
  step ("then the next change"), and its ways back (like the other ways back) appear while you point at a step.
  Phases are just a small name in spaced capitals.
- **Files and folders** (level of detail) are small dots in a straight-lined tree under their step — solid = exists,
  dashed ring = not made yet; a piece folder has a thin progress ring. They show when zoomed in, or while their step
  is pointed at, focused or open in the panel; otherwise the map is only circles, halos, lines and names.
- **Moving around** — wheel / pinch zooms at the pointer, drag pans, double-click zooms in; buttons − + (now) Fit;
  keys `+` `−` `0` and the arrows; Tab walks the steps in reading order (a focused step opens its files to Tab into),
  Enter opens. Hovering or focusing a node keeps its neighbourhood and dims the rest, with a short tooltip. The first
  view is the whole map, fitted again if it changes size before you touch it (the face loading); only on small panes (narrower than about 620 px) does it then drift towards where the project is now.
- **Clicks** — a step grows into a **cell**: the map zooms so the step sits left of centre, the circle is redrawn
  large with its own seeded halo (alive if it is the current step), growing from its size on screen. Its files and
  folders orbit it as satellite dots (wide: two arcs on the left, clear of the flow line; narrow, < 720 px: an arc
  over the top, names on hover / focus) — click one to show it in the file manager (with the small card below). Its
  essentials (what happened, what the step does, who worked on it, your decisions) sit beside it (wide: right of
  the cell, under the flow line so the next step stays visible; narrow: underneath), with "All details →" for the
  full panel. The neighbours stay visible, smaller and faded. Behind it lies a **veil**: organic white dust built
  from the halos' own contour family — opaque under the laid-out content (the cell, every satellite and the card,
  measured from their real boxes plus a margin, so it fits at every zoom and pane width), then thinning out in
  seeded, blurred puffs in three ever softer layers; never a rectangle or a plain radial gradient, so no text sits
  on a line or label of the map. Esc, a click on empty canvas or × shrink it back to the exact former view (and
  focus returns to the step); Tab moves through the card and satellites; with "reduce motion" it opens and closes
  without animation. A file or folder that exists is shown in the file manager (folders open in it) through
  `serve.py`'s `/__open`, and a small card offers Open / Read here / Copy path / its step; under a plain static server
  the path is copied instead. A dashed one says which step will create it.

Any panel opened from the cell ("All details") is the same detail as the list, over the map; Back / Esc returns
to the map exactly as it was.

The graph view is one white surface: the map is pure white, and while it is shown the header (and the step panel)
use the theme's light variant on white, whatever the stored theme or the system's dark mode (`theme.js` flags it
before the first paint, so there is no dark flash). The list view keeps its theme and mode.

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
- **The span** (`drawSpan` in `app.js`), after Calatrava's ribbed structures (the Milwaukee brise-soleil, the Oculus,
  the cable-stayed spans): one continuous run of slender ribs across all six phases, every rib standing on a hairline
  spine and pointing away from one focal point far below the bar, so the run fans very slightly; rib lengths follow
  one asymmetric arch (rising to a crest at about 62 % of the width, falling back more gently); a fine tension line
  runs through all the tips. Each phase is a bay of the span (pitch 9 px; bays separated by a gap and a small joint
  on the spine). Done ribs are inked, the current bay's ribs up to its share done are in the accent and its leading
  rib carries a node, "waiting for you" is warm, ribs ahead are hairlines (≥ 3:1). The geometry is measured from the
  real button boxes on every render and resize, so it is crisp at any width; the drawing is `aria-hidden`, the
  buttons on top carry the labels. The same span, smaller, draws the narrow detail bar and the pieces bar.
- **Chrome**: List | Graph is a hairline segmented control (the chosen view inked); chips, cards and the zoom buttons
  have small, square-ish radii.

## Themes

Four looks, switchable under the legend ("Look"), remembered per browser; `?theme=linen|card|riso|clean` in the URL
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
hidden paths (`.env`, `.git/`, `.claude/` …; only `specs/.pipeline-state/` is allowed), and rebuilds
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

## Where the data comes from (nothing is narrated)

| Source | Gives |
|---|---|
| `stages.json` | **The single source of truth for the diagram**: stages, phases, plain-language texts, gates, agents, outputs, completion rules. The page draws itself from it at runtime — no hand-drawn picture to drift. |
| `specs/**`, `tech-stack.md` | Whether each step is done (its files exist — the same rules as `hooks/validate-state.py`'s stage ladder), the files to link, decisions parsed from answer slots (`assumptions.md` Status + Operator resolution, `drivers.md` Q-NN answers, `candidates.md` Operator decision record, ADR status / decision). Parsing is forgiving: when a template changed, the file is linked instead. |
| `specs/.pipeline-state/continue.md` | The orchestrator's resume note: current stage, slice, pending gate / unanswered IDs. |
| `specs/.pipeline-state/events.jsonl` | Which helper ran when: one JSON line per `SubagentStart` / `SubagentStop`, written by the hook `.claude/hooks/itinerary-events.sh` (agent type + id, active slice, first 600 chars of its final message). **Tracked in git** — it is history a person continuing the project cannot recreate. |
| `specs/.pipeline-state/active-slice`, `current-stage` | Which piece is being built; whether a builder run was the walking skeleton. |
| `git log` (one call) | File dates that survive a clone; commits made while a helper ran. |

`build-state.py` combines them into `state.json` (derived, git-ignored). "Where we are" is, in order:
a helper running right now (events log) → the resume note → the first step whose files are missing. If the
resume note and the files disagree, the page says so instead of guessing. A start with no recorded finish
older than 12 h is shown as "no finish recorded".

```
python itinerary/build-state.py                                   # rebuild itinerary/state.json
python itinerary/build-state.py --repo itinerary/demo --out itinerary/demo/state.json
python itinerary/build-state.py --check                           # drift check (also run by hooks/test-hooks.sh)
```

**Keeping it in sync with the pipeline.** After changing a stage, an agent or the ladder in
`validate-state.py`, edit `stages.json` and run `--check`: it fails if a `pipeline/NN-*.md` file, an agent in
`agents/`, or a ladder label in `validate-state.py` is not covered (or a referenced doc no longer exists).

No build step, no npm. Optional CDN scripts (pinned `marked` + `DOMPurify` from jsdelivr, loaded `async` so the
page never waits for them) render markdown nicely; offline, files are shown as plain text and everything else works.

## Files

`index.html` · `app.js` · `graph.js` · `style.css` · `theme.js` (the page) · `fonts/` (Geist + Geist Mono, OFL) · `stages.json` (catalogue) · `build-state.py` (state builder,
stdlib) · `serve.py` (local server, stdlib) · `launch.example.json` (desktop-app preview entry) · `demo/`
(fake project for development and screenshots). Outside this folder: `hooks/itinerary-events.sh` and its two
`settings.json` entries (`SubagentStart`, second `SubagentStop` group), see
`bootstrap/generate-claude-scaffolding.md`.

## Remove the feature

1. Delete `itinerary/` and `hooks/itinerary-events.sh` (in a bootstrapped project also `.claude/hooks/itinerary-events.sh`).
2. In `.claude/settings.json` (and the template in `bootstrap/generate-claude-scaffolding.md`) delete the
   `SubagentStart` block and the `SubagentStop` group that calls `itinerary-events.sh`; delete the `itinerary`
   entry from `.claude/launch.json` if you added one.
3. Optional: delete `specs/.pipeline-state/events.jsonl`, the `itinerary/**` lines in `.gitignore`, the
   "Itinerary" section of `00-START-HERE.md`, and the itinerary test block in `hooks/test-hooks.sh`
   (it skips itself when the files are gone).

In this repository the whole feature is one branch (`itinerary`): reverting its commit removes all of it.

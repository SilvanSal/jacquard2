# Itinerary — a live map of the project

A small web page that shows the pipeline as a flowchart and **where this project is right now**:
finished steps in green, the current one highlighted (amber when it is waiting for you), future ones greyed.
Click any step:

- **finished / current** — what the step does, what was actually decided there (your answers to the
  assumption questions, the architecture questions and the Gate-B choice in your own words, the ADRs),
  which helpers (subagents) ran with start / finish / duration / their final report, the files that
  changed while each ran, and links to every file the step produced (e.g. `specs/architecture/landscape/*.md`,
  `slices/*/knowledge.md`, ADRs). Files open in the side panel, rendered.
- **coming up** — what it will do, what you will be asked to decide, who does the work, what it produces.

The "building" phase shows every piece (slice) as a chip — done / being built / waiting — and which helper
is working right now. Made for the Claude desktop app's browser pane next to the chat, works in any
browser, light and dark, laptop width and narrower.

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

Browsers can't open files in Windows Explorer / Finder: each file has **Open raw** and **Copy path**; to
reveal it on your computer, ask Claude in the chat ("show me specs/architecture/candidates.md").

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

No build step, no npm. Optional CDN scripts (pinned `marked` + `DOMPurify` from jsdelivr) render markdown
nicely; offline, files are shown as plain text and everything else works.

## Files

`index.html` · `app.js` · `style.css` (the page) · `stages.json` (catalogue) · `build-state.py` (state builder,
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

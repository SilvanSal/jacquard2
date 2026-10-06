# Architecture Candidates: Pantry Pal

_Written by the Architect (Stage 02.5, Phase 2) · Created: 2026-10-02 · Gate B: closed — 2026-10-03_

## Drivers in play

What I optimized for: never losing your data; the expiry list always right · Where it runs: your laptop, in the browser (answered) · Hard limits: free recipe API, no paid hosting.

## Candidates

### Candidate A: Local web app with a real database — (recommended)

- **In plain words:** A small program on your laptop that you open in the browser. Your pantry is kept in a proper database file that cannot get half-written. Recipes come from Spoonacular.
- **At a glance:** Good at: safety of your data · Weaker at: no phone access · Main risk: the API's daily limit · Lock-in: low

| Layer | Choice (version) | Evidence |
|---|---|---|
| web-framework | FastAPI 0.115 + HTMX 2.0 | `landscape/web-framework.md` |
| data-store | SQLite 3.46 | `landscape/data-store.md` |
| recipe-api | Spoonacular | `landscape/recipe-api.md` |

### Candidate B: Spreadsheet-style app (Streamlit + JSON file)

- **In plain words:** Quicker to put on screen, but the list is kept in a plain file that a crash can damage.

### Candidate C: Desktop app (Tauri + SQLite)

- **In plain words:** A real desktop window instead of a browser tab; heavier to build and to update.

## Weighted decision matrix (3–5 criteria)

| Criterion | Weight | A | B | C |
|---|---|---|---|---|
| Fitness to schema | 5 | 5 | 3 | 5 |
| Data safety (D-01) | 4 | 5 | 2 | 5 |
| Evolvability | 3 | 4 | 2 | 3 |
| AI-agent suitability | 3 | 5 | 4 | 3 |
| **Weighted total** | | **72** | **44** | **63** |

## Recommendation

**Recommended: Candidate A — this is the best fit because** it keeps your data in a crash-safe database and is the simplest robust way to show it in a browser.

**Why the others lose:** B — a plain file can be corrupted, which breaks D-01; C — a desktop window adds build complexity without anything you asked for.

## Spike

- **Spike warranted:** no

## Operator decision record (the orchestrator fills this at Gate B)

- **Chosen candidate:** A — Local web app with a real database
- **Status:** accepted-recommendation
- **Sub-choice (if asked):** none
- **Operator's words (verbatim):** go with your recommendation
- **Date:** 2026-10-03

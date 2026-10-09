# ADR-001: Local web app with SQLite and Spoonacular

_Status: accepted · Date: 2026-10-03 · File: `specs/architecture/adr/ADR-001-overall-architecture.md`_
_Decision source: accepted-recommendation_

## Context and problem

One household tracks pantry items locally and wants recipe suggestions (schema P-1..P-3; A-02 forbids silent data loss).

## Considered options

1. **Local FastAPI + HTMX + SQLite + Spoonacular — chosen**
2. **Streamlit + JSON file — rejected** (no transactions)
3. **Tauri desktop + SQLite — rejected** (complexity without benefit)

## Decision

Chosen: **Option 1**, because SQLite is transactional (D-01) and Spoonacular searches several ingredients at once (P-3).

## Evidence

- [Candidates compared](../candidates.md) — the weighted matrix behind this choice
- Research: [recipe API](../landscape/recipe-api.md) · [data store](../landscape/data-store.md) · [web framework](../landscape/web-framework.md)

- Sources behind the decision: [SQLite: atomic commit](https://www.sqlite.org/atomiccommit.html) · [Spoonacular: ingredient search](https://spoonacular.com/food-api/docs)

## Consequences

- **Good:** crash-safe data; trivial backup (one file).
- **Bad / accepted trade-offs:** 150 API points per day.

# Architecture: Pantry Pal

_Version 1 · 2026-10-03 · Chosen: Candidate A (ADR-001)_

## System context

A single-user web app running on the operator's laptop (`http://localhost:8000`), calling the Spoonacular API.

## Components and boundaries

- **web** (FastAPI + HTMX): pages and form handlers
- **store** (SQLite via `sqlite3`): the PantryItem table
- **recipes** (HTTP client): Spoonacular `findByIngredients`

## Testing strategy

pytest; the recipe client is tested against recorded responses; golden case §2.3 runs headless.

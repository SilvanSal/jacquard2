# Design: Pantry tracker

## Architecture conformance
Conforms to ADR-001 (FastAPI + HTMX + SQLite + Spoonacular). Deviations: none.

## Data
- One stored entity: `contracts/pantry-item.schema.json`. Recipes are fetched, never stored (A-03).

## Feature view
- `GET /` pantry page · `POST /items` · `POST /items/{id}/thrown-away`
- `recipes.suggest(names) -> list[Recipe]` wraps `findByIngredients`.

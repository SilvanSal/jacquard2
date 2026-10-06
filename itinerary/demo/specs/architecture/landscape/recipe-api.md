# Landscape: recipe-api

_Written by a `stack-researcher` (Stage 02.5) · Layer: recipe API · Researched: 2026-10-02 · File: `specs/architecture/landscape/recipe-api.md`_

> Demo file — illustrative only, not real research.

## Question

Which public recipe API can search recipes by ingredient for free, and with what limits?

## Options

### TheMealDB
- **Search by ingredient:** `filter.php?i=<ingredient>` (one ingredient per call) — source: https://www.themealdb.com/api.php (accessed 2026-10-02)
- **Key:** test key `1` for development; supporter key for production — same source
- **Limits:** no published rate limit — `unverified`
- **AI-agent suitability:** simple REST + JSON, widely used in tutorials

### Spoonacular
- **Search by ingredients:** `GET /recipes/findByIngredients?ingredients=a,b` (several at once) — source: https://spoonacular.com/food-api/docs (accessed 2026-10-02)
- **Free tier:** 150 points per day — same source
- **AI-agent suitability:** well documented, typed SDKs exist

### Edamam
- Recipe search needs an app id + key; free developer tier — source: https://developer.edamam.com/edamam-recipe-api (accessed 2026-10-02)

## Per-layer lean

Spoonacular — the only option that searches by **several** ingredients in one call (P-3 uses every expiring item).

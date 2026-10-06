# Walking skeleton: Pantry tracker

**Verdict:** connects

Wired end to end: browser form → FastAPI route → SQLite insert → page lists the row. Stubbed: expiry logic, recipes.
Run: `uvicorn pantry.app:app --reload` · Tests: `pytest -q` (3 passed).

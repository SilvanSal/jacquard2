# Schema: Pantry tracker

_Feature: pantry-tracker · Converged: 2026-10-02 · Ledger: `assumptions.md`_

## 1. HAVE

- **PantryItem** { id, name (text, required), quantity (number + unit), best_before (date, required), added_on (date) }
- **RecipeSuggestion** { title, source_url, uses (list of PantryItem names) } — fetched, not stored (A-03)

## 2. PERFORM

- **P-1 add / edit / remove item** — name and best_before required.
- **P-2 list expiring** — items with best_before within **3 days** (A-01), soonest first; already-expired items shown separately (A-02).
- **P-3 suggest recipes** — up to 3 recipes using ≥1 expiring item (A-04).

### 2.3 Golden cases
- Today 2026-10-06; milk best_before 2026-10-07, rice 2026-12-01 → expiring = [milk].

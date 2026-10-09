# Evaluation spec: Pantry tracker

- **E-01.1** adding an item with no best-before date is rejected (unit) — REQ-01
- **E-02.1** golden case §2.3: today 2026-10-06 → expiring = [milk] (integration) — REQ-02, A-01
- **E-03.1** expired items appear under "Expired" (integration) — REQ-03, A-02
- **E-04.1** at most 3 recipes are shown; recorded API response (unit) — provisional (A-04)

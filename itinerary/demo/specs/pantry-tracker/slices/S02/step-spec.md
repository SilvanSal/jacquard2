# Step spec: S02 — See what expires soon

Satisfies E-02.1 (the 3-day window of A-01); names from the [S01 handoff](../S01/handoff.md).

1. RED: `test_e02_1_expiring_within_3_days_golden_case` → GREEN: `store.expiring(today, days=3)`
2. RED: `test_expiring_sorted_soonest_first` → GREEN: ORDER BY best_before

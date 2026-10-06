# Step spec: S02 — See what expires soon

1. RED: `test_expiring_within_3_days_golden_case` → GREEN: `store.expiring(today, days=3)`
2. RED: `test_expiring_sorted_soonest_first` → GREEN: ORDER BY best_before

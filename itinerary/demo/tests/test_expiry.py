"""Piece S02: what expires soon (golden case of the design, section 2.3)."""
from datetime import date

from pantry.expiry import expiring
from pantry.models import PantryItem

TODAY = date(2026, 10, 6)
MILK = PantryItem("milk", 1, date(2026, 10, 8))
RICE = PantryItem("rice", 1, date(2027, 3, 1))


# gates: E-02.1
def test_e02_1_expiring_within_3_days_golden_case():
    assert expiring([RICE, MILK], TODAY) == [MILK]


def test_expiring_sorted_soonest_first():
    eggs = PantryItem("eggs", 6, date(2026, 10, 7))
    assert expiring([MILK, eggs], TODAY) == [eggs, MILK]

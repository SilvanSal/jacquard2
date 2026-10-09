"""Piece S01: add and list pantry items."""
from datetime import date

import pytest

from pantry.models import PantryItem
from pantry.store import add_item, connect, list_items


# gates: E-01.1
def test_e01_1_add_item_requires_best_before():
    with pytest.raises(ValueError):
        PantryItem("milk", 1, None)


def test_items_listed_on_page(tmp_path):
    db = connect(str(tmp_path / "pantry.db"))
    add_item(db, PantryItem("milk", 1, date(2026, 10, 8)))
    assert [i.name for i in list_items(db)] == ["milk"]

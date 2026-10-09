"""PantryItem: the record behind the pantry-item.schema.json contract (piece S01)."""
from dataclasses import dataclass
from datetime import date


@dataclass(frozen=True)
class PantryItem:
    name: str
    quantity: int
    best_before: date  # required; E-01.1 rejects an item without one

    def __post_init__(self):
        if not self.name.strip():
            raise ValueError("name is required")
        if self.best_before is None:
            raise ValueError("best_before is required")

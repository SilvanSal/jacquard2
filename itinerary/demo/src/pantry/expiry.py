"""What expires soon (piece S02, being built): the 3-day window of A-01."""
from datetime import date, timedelta

from .models import PantryItem


def expiring(items: list[PantryItem], today: date, days: int = 3) -> list[PantryItem]:
    """Items whose best-before date falls within `days` of `today`, soonest first (E-02.1)."""
    end = today + timedelta(days=days)
    return sorted((i for i in items if today <= i.best_before <= end), key=lambda i: i.best_before)

"""SQLite store for pantry items (piece S01; one local file, as ADR-001 decided)."""
import sqlite3
from datetime import date

from pantry.models import PantryItem

SCHEMA = "CREATE TABLE IF NOT EXISTS items (name TEXT NOT NULL, qty INTEGER NOT NULL, best_before TEXT NOT NULL)"


def connect(path: str = "pantry.db") -> sqlite3.Connection:
    db = sqlite3.connect(path)
    db.execute(SCHEMA)
    return db


def add_item(db: sqlite3.Connection, item: PantryItem) -> None:
    # REQ-01: dates are stored as ISO text, compared with date.fromisoformat
    db.execute("INSERT INTO items VALUES (?, ?, ?)", (item.name, item.quantity, item.best_before.isoformat()))
    db.commit()


def list_items(db: sqlite3.Connection) -> list[PantryItem]:
    rows = db.execute("SELECT name, qty, best_before FROM items ORDER BY best_before").fetchall()
    return [PantryItem(n, q, date.fromisoformat(b)) for n, q, b in rows]

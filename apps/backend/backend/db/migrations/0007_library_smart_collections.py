"""Migration 0007: Smart collections, system collections, and opened tracking configuration.

- Add rule (JSON) and is_system (INTEGER) to library_lists.
- Record library.opened_tracking_started_at in app_settings.
- Seed the three design-matching system collections:
  1. Favorites: {"favorite": true}
  2. Wishlist and watchlist: {"state": "wishlist"}
  3. Not opened yet: {"unopened": true}
"""

from __future__ import annotations

import json
import logging
import sqlite3
from datetime import datetime, timezone

log = logging.getLogger(__name__)


def _get_columns(conn: sqlite3.Connection, table: str) -> set[str]:
    cursor = conn.execute(f"PRAGMA table_info({table})")
    return {row[1] for row in cursor.fetchall()}


def up(conn: sqlite3.Connection) -> None:
    cols = _get_columns(conn, "library_lists")
    if "rule" not in cols:
        conn.execute("ALTER TABLE library_lists ADD COLUMN rule TEXT DEFAULT NULL")
    if "is_system" not in cols:
        conn.execute("ALTER TABLE library_lists ADD COLUMN is_system INTEGER NOT NULL DEFAULT 0")

    # Record date opened-tracking started in app_settings
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS app_settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        )
        """
    )
    started_setting = conn.execute(
        "SELECT value FROM app_settings WHERE key = 'library.opened_tracking_started_at'"
    ).fetchone()
    if not started_setting:
        now_utc = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
        conn.execute(
            """
            INSERT INTO app_settings (key, value, updated_at)
            VALUES ('library.opened_tracking_started_at', ?, datetime('now'))
            ON CONFLICT(key) DO NOTHING
            """,
            (now_utc,),
        )

    # Seed the three system collections
    system_collections = [
        ("Favorites", "star", {"favorite": True}),
        ("Wishlist and watchlist", "bookmark", {"state": "wishlist"}),
        ("Not opened yet", "clock", {"unopened": True}),
    ]

    for title, icon, rule in system_collections:
        rule_json = json.dumps(rule)
        existing = conn.execute(
            "SELECT id FROM library_lists WHERE title = ? AND is_system = 1", (title,)
        ).fetchone()
        if not existing:
            conn.execute(
                """
                INSERT INTO library_lists (title, icon, is_smart, is_system, rule, created_at, updated_at)
                VALUES (?, ?, 1, 1, ?, datetime('now'), datetime('now'))
                """,
                (title, icon, rule_json),
            )


def down(conn: sqlite3.Connection) -> None:
    conn.execute("DELETE FROM library_lists WHERE is_system = 1")
    cols = _get_columns(conn, "library_lists")
    for col in ("rule", "is_system"):
        if col in cols:
            try:
                conn.execute(f"ALTER TABLE library_lists DROP COLUMN {col}")
            except sqlite3.OperationalError:
                pass

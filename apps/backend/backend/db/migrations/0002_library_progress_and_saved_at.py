"""Migration 0002: Add reading/playback progress, last_opened tracking, saved_at, and indexes.

- last_opened_at: TEXT (ISO timestamp, default NULL)
- opened_count: INTEGER NOT NULL DEFAULT 0
- position_value: REAL DEFAULT NULL
- position_unit: TEXT DEFAULT NULL (percent, seconds, page, step)
- position_total: REAL DEFAULT NULL
- saved_at: TEXT (ISO timestamp, backfilled from created_at first, then consumed_on)
- Indexes for last_opened, saved_at, (kind, saved_at), and title sort.
"""

from __future__ import annotations

import logging
import sqlite3

log = logging.getLogger(__name__)


def _get_columns(conn: sqlite3.Connection, table: str) -> set[str]:
    cursor = conn.execute(f"PRAGMA table_info({table})")
    return {row[1] for row in cursor.fetchall()}


def up(conn: sqlite3.Connection) -> None:
    cols = _get_columns(conn, "library_items")

    new_columns = [
        ("last_opened_at", "TEXT DEFAULT NULL"),
        ("opened_count", "INTEGER NOT NULL DEFAULT 0"),
        ("position_value", "REAL DEFAULT NULL"),
        ("position_unit", "TEXT DEFAULT NULL"),
        ("position_total", "REAL DEFAULT NULL"),
        ("saved_at", "TEXT DEFAULT NULL"),
    ]

    for col_name, col_def in new_columns:
        if col_name not in cols:
            conn.execute(f"ALTER TABLE library_items ADD COLUMN {col_name} {col_def}")
            log.info("Added column library_items.%s", col_name)

    # Backfill saved_at: created_at first, then consumed_on
    conn.execute(
        """
        UPDATE library_items
        SET saved_at = CASE
            WHEN created_at IS NOT NULL AND TRIM(created_at) != '' THEN created_at
            WHEN consumed_on IS NOT NULL AND TRIM(consumed_on) != '' THEN
                CASE
                    WHEN LENGTH(TRIM(consumed_on)) = 10 THEN TRIM(consumed_on) || ' 00:00:00'
                    ELSE TRIM(consumed_on)
                END
            ELSE datetime('now')
        END
        WHERE saved_at IS NULL OR TRIM(saved_at) = ''
        """
    )

    # Create indexes
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_library_last_opened ON library_items(last_opened_at DESC)"
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_library_saved_at ON library_items(saved_at DESC)"
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_library_kind_saved ON library_items(kind, saved_at DESC)"
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_library_title_sort ON library_items(title COLLATE NOCASE ASC)"
    )


def down(conn: sqlite3.Connection) -> None:
    conn.execute("DROP INDEX IF EXISTS idx_library_title_sort")
    conn.execute("DROP INDEX IF EXISTS idx_library_kind_saved")
    conn.execute("DROP INDEX IF EXISTS idx_library_saved_at")
    conn.execute("DROP INDEX IF EXISTS idx_library_last_opened")

    cols = _get_columns(conn, "library_items")
    columns_to_drop = [
        "last_opened_at",
        "opened_count",
        "position_value",
        "position_unit",
        "position_total",
        "saved_at",
    ]

    for col_name in columns_to_drop:
        if col_name in cols:
            try:
                conn.execute(f"ALTER TABLE library_items DROP COLUMN {col_name}")
            except sqlite3.OperationalError:
                pass

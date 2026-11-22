"""Migration 0006: Provider caching and summary fields.

- provider_cache: provider, key, response, fetched_at, expires_at (PRIMARY KEY (provider, key))
- library_items.summary_fields: JSON text column holding per-field status and source.
"""

from __future__ import annotations

import logging
import sqlite3

log = logging.getLogger(__name__)


def _get_columns(conn: sqlite3.Connection, table: str) -> set[str]:
    cursor = conn.execute(f"PRAGMA table_info({table})")
    return {row[1] for row in cursor.fetchall()}


def up(conn: sqlite3.Connection) -> None:
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS provider_cache (
            provider   TEXT NOT NULL,
            key        TEXT NOT NULL,
            response   TEXT NOT NULL,
            fetched_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            PRIMARY KEY (provider, key)
        )
        """
    )

    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_provider_cache_expiry ON provider_cache(provider, expires_at)"
    )

    cols = _get_columns(conn, "library_items")
    if "summary_fields" not in cols:
        conn.execute("ALTER TABLE library_items ADD COLUMN summary_fields TEXT DEFAULT NULL")


def down(conn: sqlite3.Connection) -> None:
    conn.execute("DROP INDEX IF EXISTS idx_provider_cache_expiry")
    conn.execute("DROP TABLE IF EXISTS provider_cache")

    cols = _get_columns(conn, "library_items")
    if "summary_fields" in cols:
        try:
            conn.execute("ALTER TABLE library_items DROP COLUMN summary_fields")
        except sqlite3.OperationalError:
            pass

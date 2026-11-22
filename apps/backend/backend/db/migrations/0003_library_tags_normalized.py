"""Migration 0003: Normalized tags tables with SQLite synchronization triggers.

- library_tags: id, name (COLLATE NOCASE UNIQUE), created_at
- library_item_tags: item_id, tag_id (PRIMARY KEY (item_id, tag_id))
- Triggers on library_items keep library_tags and library_item_tags in sync
  automatically whenever library_items.tags is written or modified (e.g. by sync engine).
"""

from __future__ import annotations

import json
import logging
import sqlite3

log = logging.getLogger(__name__)


def normalize_tag(tag: str) -> str:
    """Normalize tag: strip leading #, trim whitespace, convert to lowercase."""
    if not tag:
        return ""
    clean = str(tag).strip().lstrip("#").strip().lower()
    return clean


def up(conn: sqlite3.Connection) -> None:
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS library_tags (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            name       TEXT NOT NULL COLLATE NOCASE UNIQUE,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        )
        """
    )

    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS library_item_tags (
            item_id INTEGER NOT NULL REFERENCES library_items(id) ON DELETE CASCADE,
            tag_id  INTEGER NOT NULL REFERENCES library_tags(id) ON DELETE CASCADE,
            PRIMARY KEY (item_id, tag_id)
        )
        """
    )

    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_item_tags_tag ON library_item_tags(tag_id, item_id)"
    )

    # Backfill from existing library_items.tags JSON column
    rows = conn.execute("SELECT id, tags FROM library_items WHERE tags IS NOT NULL").fetchall()
    tag_id_cache: dict[str, int] = {}

    for row in rows:
        item_id = row[0]
        raw_tags = row[1]
        try:
            parsed = json.loads(raw_tags) if isinstance(raw_tags, str) else raw_tags
            if not isinstance(parsed, list):
                continue
            for raw_tag in parsed:
                norm = normalize_tag(str(raw_tag))
                if not norm:
                    continue
                if norm not in tag_id_cache:
                    conn.execute(
                        "INSERT INTO library_tags (name) VALUES (?) ON CONFLICT(name) DO NOTHING",
                        (norm,),
                    )
                    t_row = conn.execute(
                        "SELECT id FROM library_tags WHERE name = ? COLLATE NOCASE", (norm,)
                    ).fetchone()
                    if t_row:
                        tag_id_cache[norm] = t_row[0]

                tid = tag_id_cache.get(norm)
                if tid:
                    conn.execute(
                        "INSERT OR IGNORE INTO library_item_tags (item_id, tag_id) VALUES (?, ?)",
                        (item_id, tid),
                    )
        except Exception:
            continue

    # Create SQLite triggers to maintain normalization and sync on all writes
    conn.execute(
        """
        CREATE TRIGGER IF NOT EXISTS trg_library_items_tags_ai
        AFTER INSERT ON library_items
        WHEN NEW.tags IS NOT NULL AND json_valid(NEW.tags) = 1
        BEGIN
            INSERT INTO library_tags (name)
            SELECT lower(trim(replace(trim(value), '#', '')))
            FROM json_each(NEW.tags)
            WHERE trim(replace(trim(value), '#', '')) != ''
            ON CONFLICT(name) DO NOTHING;

            INSERT OR IGNORE INTO library_item_tags (item_id, tag_id)
            SELECT NEW.id, t.id
            FROM json_each(NEW.tags) j
            JOIN library_tags t ON t.name = lower(trim(replace(trim(j.value), '#', '')))
            WHERE trim(replace(trim(j.value), '#', '')) != '';
        END;
        """
    )

    conn.execute(
        """
        CREATE TRIGGER IF NOT EXISTS trg_library_items_tags_au
        AFTER UPDATE OF tags ON library_items
        BEGIN
            DELETE FROM library_item_tags WHERE item_id = OLD.id;

            INSERT INTO library_tags (name)
            SELECT lower(trim(replace(trim(value), '#', '')))
            FROM json_each(NEW.tags)
            WHERE NEW.tags IS NOT NULL AND json_valid(NEW.tags) = 1 AND trim(replace(trim(value), '#', '')) != ''
            ON CONFLICT(name) DO NOTHING;

            INSERT OR IGNORE INTO library_item_tags (item_id, tag_id)
            SELECT NEW.id, t.id
            FROM json_each(NEW.tags) j
            JOIN library_tags t ON t.name = lower(trim(replace(trim(j.value), '#', '')))
            WHERE NEW.tags IS NOT NULL AND json_valid(NEW.tags) = 1 AND trim(replace(trim(j.value), '#', '')) != '';
        END;
        """
    )

    conn.execute(
        """
        CREATE TRIGGER IF NOT EXISTS trg_library_items_tags_ad
        AFTER DELETE ON library_items
        BEGIN
            DELETE FROM library_item_tags WHERE item_id = OLD.id;
        END;
        """
    )


def down(conn: sqlite3.Connection) -> None:
    conn.execute("DROP TRIGGER IF EXISTS trg_library_items_tags_ad")
    conn.execute("DROP TRIGGER IF EXISTS trg_library_items_tags_au")
    conn.execute("DROP TRIGGER IF EXISTS trg_library_items_tags_ai")
    conn.execute("DROP INDEX IF EXISTS idx_item_tags_tag")
    conn.execute("DROP TABLE IF EXISTS library_item_tags")
    conn.execute("DROP TABLE IF EXISTS library_tags")

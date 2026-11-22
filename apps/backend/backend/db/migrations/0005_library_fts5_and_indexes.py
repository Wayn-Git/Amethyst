"""Migration 0005: Full-Text Search (FTS5) external content table with synchronization triggers.

- Virtual table: library_items_fts using fts5 with prefix='2 3'
- Content linked to library_items, rowid = library_items.id
- Synchronization triggers handle INSERT, UPDATE, DELETE with the exact FTS5 external content delete syntax.
"""

from __future__ import annotations

import logging
import sqlite3

log = logging.getLogger(__name__)


def up(conn: sqlite3.Connection) -> None:
    # 1. Create FTS5 virtual table
    conn.execute(
        """
        CREATE VIRTUAL TABLE IF NOT EXISTS library_items_fts USING fts5(
            title,
            summary,
            notes,
            tags,
            author,
            site,
            content='library_items',
            content_rowid='id',
            prefix='2 3'
        )
        """
    )

    # 2. Backfill existing items
    conn.execute(
        """
        INSERT INTO library_items_fts(rowid, title, summary, notes, tags, author, site)
        SELECT id, COALESCE(title, ''), COALESCE(summary, ''), COALESCE(notes, ''),
               COALESCE(tags, ''), COALESCE(author, ''), COALESCE(site, '')
        FROM library_items
        """
    )

    # 3. Create synchronization triggers
    conn.execute(
        """
        CREATE TRIGGER IF NOT EXISTS trg_library_items_fts_ai AFTER INSERT ON library_items BEGIN
            INSERT INTO library_items_fts(rowid, title, summary, notes, tags, author, site)
            VALUES (new.id, COALESCE(new.title, ''), COALESCE(new.summary, ''),
                    COALESCE(new.notes, ''), COALESCE(new.tags, ''),
                    COALESCE(new.author, ''), COALESCE(new.site, ''));
        END;
        """
    )

    conn.execute(
        """
        CREATE TRIGGER IF NOT EXISTS trg_library_items_fts_ad AFTER DELETE ON library_items BEGIN
            INSERT INTO library_items_fts(library_items_fts, rowid, title, summary, notes, tags, author, site)
            VALUES ('delete', old.id, COALESCE(old.title, ''), COALESCE(old.summary, ''),
                    COALESCE(old.notes, ''), COALESCE(old.tags, ''),
                    COALESCE(old.author, ''), COALESCE(old.site, ''));
        END;
        """
    )

    conn.execute(
        """
        CREATE TRIGGER IF NOT EXISTS trg_library_items_fts_au AFTER UPDATE ON library_items BEGIN
            INSERT INTO library_items_fts(library_items_fts, rowid, title, summary, notes, tags, author, site)
            VALUES ('delete', old.id, COALESCE(old.title, ''), COALESCE(old.summary, ''),
                    COALESCE(old.notes, ''), COALESCE(old.tags, ''),
                    COALESCE(old.author, ''), COALESCE(old.site, ''));
            INSERT INTO library_items_fts(rowid, title, summary, notes, tags, author, site)
            VALUES (new.id, COALESCE(new.title, ''), COALESCE(new.summary, ''),
                    COALESCE(new.notes, ''), COALESCE(new.tags, ''),
                    COALESCE(new.author, ''), COALESCE(new.site, ''));
        END;
        """
    )


def down(conn: sqlite3.Connection) -> None:
    conn.execute("DROP TRIGGER IF EXISTS trg_library_items_fts_au")
    conn.execute("DROP TRIGGER IF EXISTS trg_library_items_fts_ad")
    conn.execute("DROP TRIGGER IF EXISTS trg_library_items_fts_ai")
    conn.execute("DROP TABLE IF EXISTS library_items_fts")

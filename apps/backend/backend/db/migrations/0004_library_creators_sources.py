"""Migration 0004: Creators and sources relational tables.

- library_creators: id, name, platform, avatar_url, created_at, UNIQUE(platform, name)
- library_sources: id, host (lowercase, www. removed), name, icon_url, created_at
- library_items.creator_id and library_items.source_id linked and backfilled.
"""

from __future__ import annotations

import logging
import sqlite3
from urllib.parse import urlparse

log = logging.getLogger(__name__)


def normalize_host(host_or_url: str | None) -> str:
    """Extract and normalize host: lowercase with leading 'www.' removed."""
    if not host_or_url:
        return ""
    text = str(host_or_url).strip()
    if "://" in text:
        try:
            parsed = urlparse(text)
            text = parsed.netloc or parsed.path
        except Exception:
            pass
    elif "/" in text:
        text = text.split("/")[0]

    host = text.lower().strip()
    if host.startswith("www."):
        host = host[4:]
    return host


def derive_platform(host: str, url: str | None = None) -> str:
    """Derive platform identifier from host or URL."""
    check = f"{host} {url or ''}".lower()
    if "youtube.com" in check or "youtu.be" in check:
        return "youtube"
    if "twitter.com" in check or "x.com" in check:
        return "twitter"
    if "instagram.com" in check:
        return "instagram"
    if "github.com" in check:
        return "github"
    if "reddit.com" in check:
        return "reddit"
    if "spotify.com" in check:
        return "spotify"
    if "substack.com" in check:
        return "substack"
    if "medium.com" in check:
        return "medium"
    return host if host else "web"


def _get_columns(conn: sqlite3.Connection, table: str) -> set[str]:
    cursor = conn.execute(f"PRAGMA table_info({table})")
    return {row[1] for row in cursor.fetchall()}


def up(conn: sqlite3.Connection) -> None:
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS library_creators (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            name       TEXT NOT NULL COLLATE NOCASE,
            platform   TEXT NOT NULL COLLATE NOCASE,
            avatar_url TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            UNIQUE(platform, name)
        )
        """
    )

    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS library_sources (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            host       TEXT NOT NULL UNIQUE,
            name       TEXT,
            icon_url   TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        )
        """
    )

    cols = _get_columns(conn, "library_items")
    if "creator_id" not in cols:
        conn.execute("ALTER TABLE library_items ADD COLUMN creator_id INTEGER REFERENCES library_creators(id) ON DELETE SET NULL")
    if "source_id" not in cols:
        conn.execute("ALTER TABLE library_items ADD COLUMN source_id INTEGER REFERENCES library_sources(id) ON DELETE SET NULL")

    conn.execute("CREATE INDEX IF NOT EXISTS idx_library_creator ON library_items(creator_id)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_library_source ON library_items(source_id)")

    # Backfill from author, site, url
    rows = conn.execute("SELECT id, author, site, url FROM library_items").fetchall()
    source_cache: dict[str, int] = {}
    creator_cache: dict[tuple[str, str], int] = {}

    for row in rows:
        item_id, author, site, url = row
        norm_host = normalize_host(site or url)
        source_id = None
        if norm_host:
            if norm_host not in source_cache:
                conn.execute(
                    "INSERT INTO library_sources (host, name) VALUES (?, ?) ON CONFLICT(host) DO NOTHING",
                    (norm_host, site or norm_host),
                )
                s_row = conn.execute("SELECT id FROM library_sources WHERE host = ?", (norm_host,)).fetchone()
                if s_row:
                    source_cache[norm_host] = s_row[0]
            source_id = source_cache.get(norm_host)

        creator_id = None
        if author and author.strip():
            platform = derive_platform(norm_host, url)
            norm_name = author.strip()
            cache_key = (platform.lower(), norm_name.lower())
            if cache_key not in creator_cache:
                conn.execute(
                    "INSERT INTO library_creators (name, platform) VALUES (?, ?) ON CONFLICT(platform, name) DO NOTHING",
                    (norm_name, platform),
                )
                c_row = conn.execute(
                    "SELECT id FROM library_creators WHERE platform = ? COLLATE NOCASE AND name = ? COLLATE NOCASE",
                    (platform, norm_name),
                ).fetchone()
                if c_row:
                    creator_cache[cache_key] = c_row[0]
            creator_id = creator_cache.get(cache_key)

        if source_id or creator_id:
            conn.execute(
                "UPDATE library_items SET source_id = ?, creator_id = ? WHERE id = ?",
                (source_id, creator_id, item_id),
            )


def down(conn: sqlite3.Connection) -> None:
    conn.execute("DROP INDEX IF EXISTS idx_library_source")
    conn.execute("DROP INDEX IF EXISTS idx_library_creator")

    cols = _get_columns(conn, "library_items")
    for col in ("creator_id", "source_id"):
        if col in cols:
            try:
                conn.execute(f"ALTER TABLE library_items DROP COLUMN {col}")
            except sqlite3.OperationalError:
                pass

    conn.execute("DROP TABLE IF EXISTS library_sources")
    conn.execute("DROP TABLE IF EXISTS library_creators")

"""Rows for the library, and where its text lives on disk.

The repository idiom of `backend/db/repositories.py`: a connection injected or
taken from the process singleton, raw `sqlite3.Row` out, commits its own writes,
local-naive timestamps written by Python rather than by SQLite's UTC `now`.
"""

from __future__ import annotations

import json
import logging
import re
import sqlite3
import threading
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from backend.config import paths
from backend.db import connection as _db_conn
from backend.db.connection import get_connection
from backend.library.tag_utils import normalize_tags, parse_raw_tags

_BOOTSTRAP_LOCK = threading.Lock()
_BOOTSTRAPPED_CONNS: set[tuple[int, int]] = set()
_REQUIRED_LIBRARY_TABLES = frozenset(
    {
        "library_tags",
        "library_item_tags",
        "library_creators",
        "library_sources",
        "provider_cache",
        "library_items_fts",
        "library_extracted_links",
        "library_lists",
        "library_list_members",
    }
)
_REQUIRED_LIBRARY_TRIGGERS = frozenset(
    {
        "trg_library_items_fts_ai",
        "trg_library_items_fts_ad",
        "trg_library_items_fts_au",
    }
)

log = logging.getLogger(__name__)

#: What a library item can be. Not a CHECK constraint -- SQLite cannot alter one
#: in place, and this list will grow. The service validates against it and names
#: the accepted values in the error.
#:
#: `post` is a social post -- an X/Twitter status, a Reddit thread: a thing
#: with an author and a short body, which is neither an article nor a note
#: (a note is the user's own words).
KINDS = (
    "article",
    "book",
    "place",
    "idea",
    "video",
    "podcast",
    "music",
    "newsletter",
    "paper",
    "post",
    "note",
    "recipe",
    "movie",
    "game",
    "product",
    "other",
)

#: Longest slug in a filename, leaving room for the id prefix and the extension
#: inside the 255-byte limit every filesystem in play here shares.
MAX_SLUG_CHARS = 80

_UPDATABLE = frozenset(
    {
        "kind",
        "category",
        "title",
        "url",
        "author",
        "site",
        "published_on",
        "consumed_on",
        "notes",
        "rating",
        "document_id",
        "text_path",
        "capture_note",
        "word_count",
        # Enrichment and media. Every one of these has to be named here or
        # `update()` drops it silently -- no error, no write, and a column that
        # is simply always NULL for reasons nothing reports.
        "summary",
        "tags",
        "resources",
        "enrichment_note",
        "enrichment_model",
        "enriched_at",
        "text_source",
        "thumbnail_path",
        "media_path",
        "duration_seconds",
        "source_ref",
        "status",
        "entity",
        # SaveToList feature fields
        "progress",
        "is_pinned",
        "position",
        "remind_at",
        "remind_action",
        "reminded_at",
        "private_notes",
        # Checklist items for note/checklist captures: JSON array of {text, done}.
        "checklist",
        # Storage & migration fields
        "storage_provider",
        "external_id",
        "cached_locally",
        "sync_state",
        "checksum",
        "last_synced_at",
        "deleted_at",
        "latitude",
        "longitude",
        "extra_data",
        "is_favorite",
        # Phase 2: Progress, timestamps, relational links, and summary metadata
        "last_opened_at",
        "opened_count",
        "position_value",
        "position_unit",
        "position_total",
        "saved_at",
        "creator_id",
        "source_id",
        "summary_fields",
    }
)

_SLUG_STRIP = re.compile(r"[^a-z0-9]+")


def _now() -> str:
    return datetime.now().isoformat(sep=" ", timespec="seconds")


def _today() -> str:
    return date.today().isoformat()


def library_dir() -> Path:
    directory = paths().library_dir
    directory.mkdir(parents=True, exist_ok=True)
    return directory


def slugify(title: str) -> str:
    slug = _SLUG_STRIP.sub("-", (title or "").lower()).strip("-")
    return slug[:MAX_SLUG_CHARS].strip("-") or "untitled"


def text_path(item_id: int, title: str) -> Path:
    """Where one item's text is kept.

    The id leads, so two articles with the same title cannot collide -- which is
    also what makes `documents.path` UNIQUE impossible to trip.
    """
    return library_dir() / f"{item_id:06d}-{slugify(title)}.md"


def media_dir() -> Path:
    """Thumbnails and video, kept apart from the text.

    `~/.amethyst/library/` is a directory a person opens and reads; thirty megabytes
    of mp4 sitting between the markdown files is noise in the one place the
    filesystem-is-the-source-of-truth rule was supposed to pay off.
    """
    directory = paths().library_media_dir
    directory.mkdir(parents=True, exist_ok=True)
    return directory


def thumbnail_path(item_id: int) -> Path:
    return media_dir() / f"{item_id:06d}-thumb.jpg"


def opt_thumbnail_path(item_id: int) -> Path:
    return media_dir() / f"{item_id:06d}-thumb-opt.jpg"


def slide_path(item_id: int, index: int) -> Path:
    return media_dir() / f"{item_id:06d}-slide-{index}.jpg"


def media_path(item_id: int, suffix: str) -> Path:
    return media_dir() / f"{item_id:06d}{suffix if suffix.startswith('.') else '.' + suffix}"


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
    if "instagram.com" in check or "instagr.am" in check:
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


def ensure_library_normalized_tables(conn: sqlite3.Connection) -> None:
    """Ensure normalized tags, creators, sources, provider_cache, lists, links, and FTS5 tables exist."""
    existing_tables = {
        r[0]
        for r in conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table'"
        ).fetchall()
    }
    existing_triggers = {
        r[0]
        for r in conn.execute(
            "SELECT name FROM sqlite_master WHERE type='trigger'"
        ).fetchall()
    }
    if _REQUIRED_LIBRARY_TABLES.issubset(existing_tables) and _REQUIRED_LIBRARY_TRIGGERS.issubset(existing_triggers):
        return

    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS library_tags (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            name       TEXT NOT NULL COLLATE NOCASE UNIQUE,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS library_item_tags (
            item_id INTEGER NOT NULL REFERENCES library_items(id) ON DELETE CASCADE,
            tag_id  INTEGER NOT NULL REFERENCES library_tags(id) ON DELETE CASCADE,
            PRIMARY KEY (item_id, tag_id)
        );
        CREATE INDEX IF NOT EXISTS idx_item_tags_tag ON library_item_tags(tag_id, item_id);

        CREATE TABLE IF NOT EXISTS library_creators (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            name       TEXT NOT NULL COLLATE NOCASE,
            platform   TEXT NOT NULL COLLATE NOCASE,
            avatar_url TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            UNIQUE(platform, name)
        );

        CREATE TABLE IF NOT EXISTS library_sources (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            host       TEXT NOT NULL UNIQUE,
            name       TEXT,
            icon_url   TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS provider_cache (
            provider   TEXT NOT NULL,
            key        TEXT NOT NULL,
            response   TEXT NOT NULL,
            fetched_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            PRIMARY KEY (provider, key)
        );
        CREATE INDEX IF NOT EXISTS idx_provider_cache_expiry ON provider_cache(provider, expires_at);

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
        );

        CREATE TRIGGER IF NOT EXISTS trg_library_items_fts_ai AFTER INSERT ON library_items BEGIN
            INSERT INTO library_items_fts(rowid, title, summary, notes, tags, author, site)
            VALUES (new.id, COALESCE(new.title, ''), COALESCE(new.summary, ''),
                    COALESCE(new.notes, ''), COALESCE(new.tags, ''),
                    COALESCE(new.author, ''), COALESCE(new.site, ''));
        END;

        CREATE TRIGGER IF NOT EXISTS trg_library_items_fts_ad AFTER DELETE ON library_items BEGIN
            INSERT INTO library_items_fts(library_items_fts, rowid, title, summary, notes, tags, author, site)
            VALUES ('delete', old.id, COALESCE(old.title, ''), COALESCE(old.summary, ''),
                    COALESCE(old.notes, ''), COALESCE(old.tags, ''),
                    COALESCE(old.author, ''), COALESCE(old.site, ''));
        END;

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

        CREATE TABLE IF NOT EXISTS library_extracted_links (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            source_item_id INTEGER NOT NULL REFERENCES library_items(id) ON DELETE CASCADE,
            url TEXT NOT NULL,
            normalized_url TEXT NOT NULL,
            domain TEXT NOT NULL,
            title TEXT,
            created_at TEXT DEFAULT (datetime('now')),
            UNIQUE(source_item_id, normalized_url)
        );
        CREATE INDEX IF NOT EXISTS idx_extracted_links_norm ON library_extracted_links(normalized_url);
        CREATE INDEX IF NOT EXISTS idx_extracted_links_source ON library_extracted_links(source_item_id);
        CREATE INDEX IF NOT EXISTS idx_extracted_links_domain ON library_extracted_links(domain);

        CREATE TABLE IF NOT EXISTS library_lists (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uuid TEXT,
            title TEXT NOT NULL,
            description TEXT DEFAULT '',
            icon TEXT DEFAULT 'bookmark',
            is_smart BOOLEAN DEFAULT 0,
            rule TEXT DEFAULT NULL,
            is_system INTEGER NOT NULL DEFAULT 0,
            is_favorite INTEGER NOT NULL DEFAULT 0,
            created_at TEXT DEFAULT (datetime('now')),
            updated_at TEXT DEFAULT (datetime('now')),
            updated_hlc TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_library_lists_title ON library_lists(title);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_library_lists_uuid ON library_lists(uuid) WHERE uuid IS NOT NULL;

        CREATE TABLE IF NOT EXISTS library_list_members (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            list_id INTEGER NOT NULL REFERENCES library_lists(id) ON DELETE CASCADE,
            item_id INTEGER REFERENCES library_items(id) ON DELETE CASCADE,
            link_id INTEGER REFERENCES library_extracted_links(id) ON DELETE CASCADE,
            position INTEGER DEFAULT 0,
            added_at TEXT DEFAULT (datetime('now')),
            CHECK ((item_id IS NOT NULL AND link_id IS NULL) OR (item_id IS NULL AND link_id IS NOT NULL)),
            UNIQUE(list_id, item_id),
            UNIQUE(list_id, link_id)
        );
        CREATE INDEX IF NOT EXISTS idx_list_members_list ON library_list_members(list_id);
        CREATE INDEX IF NOT EXISTS idx_list_members_item ON library_list_members(item_id);
        CREATE INDEX IF NOT EXISTS idx_list_members_link ON library_list_members(link_id);
        """
    )
    has_items = conn.execute("SELECT 1 FROM library_items LIMIT 1").fetchone() is not None
    has_fts = conn.execute("SELECT 1 FROM library_items_fts LIMIT 1").fetchone() is not None
    if has_items and not has_fts:
        conn.execute("INSERT INTO library_items_fts(library_items_fts) VALUES('rebuild')")
    conn.commit()


def sync_item_tags(conn: sqlite3.Connection, item_id: int, norm_tags: list[str]) -> None:
    """Keep library_item_tags and library_tags strictly synced to normalized item tags."""
    conn.execute("DELETE FROM library_item_tags WHERE item_id = ?", (item_id,))
    for tag in norm_tags:
        if not tag:
            continue
        conn.execute(
            "INSERT INTO library_tags (name) VALUES (?) ON CONFLICT(name) DO NOTHING",
            (tag,),
        )
        t_row = conn.execute(
            "SELECT id FROM library_tags WHERE name = ? COLLATE NOCASE",
            (tag,),
        ).fetchone()
        if t_row:
            conn.execute(
                "INSERT OR IGNORE INTO library_item_tags (item_id, tag_id) VALUES (?, ?)",
                (item_id, t_row[0]),
            )


def sync_creator_and_source(
    conn: sqlite3.Connection,
    item_id: int,
    *,
    author: str | None = None,
    site: str | None = None,
    url: str | None = None,
) -> tuple[int | None, int | None]:
    """Ensure library_creators and library_sources rows and link creator_id/source_id."""
    norm_host = normalize_host(site or url)
    source_id: int | None = None
    if norm_host:
        conn.execute(
            "INSERT INTO library_sources (host, name) VALUES (?, ?) ON CONFLICT(host) DO NOTHING",
            (norm_host, (site or norm_host).strip()),
        )
        s_row = conn.execute("SELECT id FROM library_sources WHERE host = ?", (norm_host,)).fetchone()
        if s_row:
            source_id = int(s_row[0])

    creator_id: int | None = None
    clean_author = (author or "").strip()
    if clean_author:
        platform = derive_platform(norm_host, url)
        conn.execute(
            "INSERT INTO library_creators (name, platform) VALUES (?, ?) ON CONFLICT(platform, name) DO NOTHING",
            (clean_author, platform),
        )
        c_row = conn.execute(
            "SELECT id FROM library_creators WHERE platform = ? COLLATE NOCASE AND name = ? COLLATE NOCASE",
            (platform, clean_author),
        ).fetchone()
        if c_row:
            creator_id = int(c_row[0])

    conn.execute(
        "UPDATE library_items SET source_id = ?, creator_id = ? WHERE id = ?",
        (source_id, creator_id, item_id),
    )
    return creator_id, source_id


def app_tag_for_url(url: str | None) -> str | None:
    if not url:
        return None
    try:
        from urllib.parse import urlparse
        host = (urlparse(url).hostname or "").lower()
    except Exception:
        return None
    if host.startswith("www."):
        host = host[4:]
    if host.startswith("m."):
        host = host[2:]
    if "pinterest." in host or host == "pin.it":
        return "pinterest"
    if host in ("youtube.com", "youtu.be", "music.youtube.com"):
        return "youtube"
    if host in ("instagram.com", "instagr.am"):
        return "instagram"
    if host in ("threads.net", "threads.com"):
        return "threads"
    if host in ("x.com", "twitter.com", "mobile.twitter.com"):
        return "x"
    if host in ("github.com", "gist.github.com"):
        return "github"
    if host in ("reddit.com", "old.reddit.com"):
        return "reddit"
    if host in ("spotify.com", "open.spotify.com"):
        return "spotify"
    if host in ("music.apple.com",):
        return "apple-music"
    if host in ("soundcloud.com",):
        return "soundcloud"
    if "bandcamp.com" in host:
        return "bandcamp"
    if "substack.com" in host:
        return "substack"
    if host in ("medium.com",):
        return "medium"
    if host in ("arxiv.org",):
        return "arxiv"
    if host in ("linkedin.com",):
        return "linkedin"
    if host in ("tiktok.com",):
        return "tiktok"
    return None


class LibraryStore:
    def __init__(self, conn: sqlite3.Connection | None = None):
        self.conn = conn or get_connection()
        if self.conn.row_factory is None:
            self.conn.row_factory = sqlite3.Row

        gen = getattr(_db_conn, "_generation", 0)
        conn_key = (id(self.conn), gen)
        with _BOOTSTRAP_LOCK:
            stale = [k for k in _BOOTSTRAPPED_CONNS if k[1] != gen]
            for k in stale:
                _BOOTSTRAPPED_CONNS.discard(k)
            already_bootstrapped = conn_key in _BOOTSTRAPPED_CONNS

        if already_bootstrapped:
            has_tables = bool(
                self.conn.execute(
                    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='library_tags'"
                ).fetchone()
            )
            if has_tables:
                has_cols = any(
                    r[1] == "summary_fields"
                    for r in self.conn.execute("PRAGMA table_info(library_items)").fetchall()
                )
                if has_cols:
                    return

        self._ensure_columns()
        with _BOOTSTRAP_LOCK:
            _BOOTSTRAPPED_CONNS.add(conn_key)

    def _ensure_columns(self) -> None:
        try:
            self.conn.execute("ALTER TABLE library_items ADD COLUMN category TEXT")
            self.conn.commit()
        except (sqlite3.OperationalError, sqlite3.DatabaseError, Exception):
            pass

        try:
            self.conn.execute("ALTER TABLE library_items ADD COLUMN status TEXT DEFAULT 'ready'")
            self.conn.commit()
        except (sqlite3.OperationalError, sqlite3.DatabaseError, Exception):
            pass

        try:
            self.conn.execute("ALTER TABLE library_items ADD COLUMN entity TEXT")
            self.conn.commit()
        except (sqlite3.OperationalError, sqlite3.DatabaseError, Exception):
            pass

        # SaveToList + core enrichment columns migration (guards minimal test tables too)
        for col, col_type in (
            ("document_id", "INTEGER"),
            ("text_path", "TEXT"),
            ("capture_note", "TEXT"),
            ("word_count", "INTEGER"),
            ("summary", "TEXT"),
            ("tags", "TEXT"),
            ("resources", "TEXT"),
            ("enrichment_note", "TEXT"),
            ("enrichment_model", "TEXT"),
            ("enriched_at", "TEXT"),
            ("text_source", "TEXT"),
            ("thumbnail_path", "TEXT"),
            ("media_path", "TEXT"),
            ("duration_seconds", "INTEGER"),
            ("uuid", "TEXT"),
            ("updated_hlc", "TEXT"),
            ("progress", "TEXT DEFAULT 'unstarted'"),
            ("is_pinned", "INTEGER DEFAULT 0"),
            ("position", "INTEGER DEFAULT 0"),
            ("remind_at", "TEXT"),
            ("remind_action", "TEXT DEFAULT 'revisit'"),
            ("reminded_at", "TEXT"),
            ("private_notes", "TEXT"),
            ("checklist", "TEXT"),
            ("storage_provider", "TEXT DEFAULT 'local'"),
            ("external_id", "TEXT"),
            ("cached_locally", "INTEGER DEFAULT 1"),
            ("sync_state", "TEXT DEFAULT 'synced'"),
            ("checksum", "TEXT"),
            ("last_synced_at", "TEXT"),
            ("deleted_at", "TEXT"),
            ("latitude", "REAL"),
            ("longitude", "REAL"),
            ("extra_data", "TEXT"),
            ("is_favorite", "INTEGER DEFAULT 0"),
            ("saved_at", "TEXT"),
            ("last_opened_at", "TEXT"),
            ("opened_count", "INTEGER DEFAULT 0"),
            ("position_value", "REAL"),
            ("position_unit", "TEXT"),
            ("position_total", "REAL"),
            ("creator_id", "INTEGER"),
            ("source_id", "INTEGER"),
            ("summary_fields", "TEXT"),
        ):
            try:
                self.conn.execute(f"ALTER TABLE library_items ADD COLUMN {col} {col_type}")
                self.conn.commit()
            except (sqlite3.OperationalError, sqlite3.DatabaseError, Exception):
                pass

        # Ensure library_lists columns for sync & UUID
        for col, col_type in (
            ("uuid", "TEXT"),
            ("updated_hlc", "TEXT"),
            ("rule", "TEXT DEFAULT NULL"),
            ("is_system", "INTEGER NOT NULL DEFAULT 0"),
            ("is_favorite", "INTEGER NOT NULL DEFAULT 0"),
        ):
            try:
                self.conn.execute(f"ALTER TABLE library_lists ADD COLUMN {col} {col_type}")
                self.conn.commit()
            except (sqlite3.OperationalError, sqlite3.DatabaseError, Exception):
                pass

        # Backfill uuid for lists that lack it
        try:
            import uuid as _uuidlib
            unassigned = self.conn.execute("SELECT id FROM library_lists WHERE uuid IS NULL").fetchall()
            for r in unassigned:
                self.conn.execute("UPDATE library_lists SET uuid = ? WHERE id = ?", (str(_uuidlib.uuid4()), r[0]))
            if unassigned:
                self.conn.commit()
        except Exception:
            pass

        self.recover_stale_items()
        self._ensure_tables()

        try:
            rows = self.conn.execute("SELECT id, url, tags FROM library_items WHERE url IS NOT NULL").fetchall()
            changed = False
            for r in rows:
                app = app_tag_for_url(r["url"])
                if not app:
                    continue
                norm_tags = normalize_tags(parse_raw_tags(r["tags"]), apply_synonyms=True, max_tags=50)
                if app not in norm_tags:
                    norm_tags.append(app)
                    self.conn.execute("UPDATE library_items SET tags = ? WHERE id = ?", (json.dumps(norm_tags), r["id"]))
                    sync_item_tags(self.conn, r["id"], norm_tags)
                    changed = True
            if changed:
                self.conn.commit()
        except Exception:
            pass

    def _ensure_tables(self) -> None:
        try:
            ensure_library_normalized_tables(self.conn)
            has_rel_tags = self.conn.execute("SELECT 1 FROM library_item_tags LIMIT 1").fetchone() is not None
            if not has_rel_tags:
                rows = self.conn.execute("SELECT id, tags FROM library_items WHERE tags IS NOT NULL").fetchall()
                for r in rows:
                    norm_tags = normalize_tags(parse_raw_tags(r["tags"]), apply_synonyms=True, max_tags=50)
                    if norm_tags:
                        sync_item_tags(self.conn, r["id"], norm_tags)
                if rows:
                    self.conn.commit()
            missing_cs = self.conn.execute(
                "SELECT id, author, site, url FROM library_items "
                "WHERE ((author IS NOT NULL AND TRIM(author) != '') "
                "   OR (site IS NOT NULL AND TRIM(site) != '') "
                "   OR (url IS NOT NULL AND TRIM(url) != '')) "
                "AND creator_id IS NULL AND source_id IS NULL"
            ).fetchall()
            for r in missing_cs:
                sync_creator_and_source(self.conn, r["id"], author=r["author"], site=r["site"], url=r["url"])
            if missing_cs:
                self.conn.commit()
        except Exception:
            pass

    def recover_stale_items(self, max_age_seconds: int = 180) -> list[int]:
        """Reset items left in 'enriching', 'processing' or 'received' by a killed or interrupted process."""
        try:
            cutoff = (datetime.now() - timedelta(seconds=max_age_seconds)).strftime("%Y-%m-%d %H:%M:%S")
            rows = self.conn.execute(
                """
                SELECT id FROM library_items
                WHERE status IN ('enriching', 'processing', 'received')
                  AND (updated_at IS NULL OR updated_at < ?)
                """,
                (cutoff,),
            ).fetchall()
            if rows:
                ids = [r["id"] for r in rows]
                placeholders = ",".join("?" for _ in ids)
                self.conn.execute(
                    f"""
                    UPDATE library_items
                    SET status = 'ready',
                        enrichment_note = coalesce(enrichment_note, 'Enrichment timed out or was interrupted')
                    WHERE id IN ({placeholders})
                    """,
                    ids,
                )
                self.conn.commit()
                return ids
        except Exception:
            pass
        return []

    def create(
        self,
        *,
        item_id: int | None = None,
        kind: str,
        title: str,
        category: str | None = None,
        url: str | None = None,
        author: str | None = None,
        site: str | None = None,
        published_on: str | None = None,
        consumed_on: str | None = None,
        notes: str | None = None,
        rating: int | None = None,
        source_ref: str | None = None,
        tags: Any = None,
    ) -> int:
        now_ts = _now()
        norm_tags: list[str] = []
        if tags is not None:
            norm_tags = normalize_tags(parse_raw_tags(tags), apply_synonyms=True, max_tags=50)
        app_tag = app_tag_for_url(url)
        if app_tag and app_tag not in norm_tags:
            norm_tags.append(app_tag)
        tags_json: str | None = json.dumps(norm_tags, ensure_ascii=False) if norm_tags else None
        if item_id is not None:
            cursor = self.conn.execute(
                "INSERT OR REPLACE INTO library_items (id, kind, title, category, url, author, site, published_on,"
                " consumed_on, notes, rating, source_ref, tags, created_at, updated_at, saved_at)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    item_id,
                    kind,
                    title,
                    category,
                    url,
                    author,
                    site,
                    published_on,
                    consumed_on or _today(),
                    notes,
                    rating,
                    source_ref,
                    tags_json,
                    now_ts,
                    now_ts,
                    now_ts,
                ),
            )
            created_id = item_id
        else:
            cursor = self.conn.execute(
                "INSERT INTO library_items (kind, title, category, url, author, site, published_on,"
                " consumed_on, notes, rating, source_ref, tags, created_at, updated_at, saved_at)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    kind,
                    title,
                    category,
                    url,
                    author,
                    site,
                    published_on,
                    consumed_on or _today(),
                    notes,
                    rating,
                    source_ref,
                    tags_json,
                    now_ts,
                    now_ts,
                    now_ts,
                ),
            )
            created_id = int(cursor.lastrowid)
        sync_item_tags(self.conn, created_id, norm_tags)
        if author or site or url:
            sync_creator_and_source(self.conn, created_id, author=author, site=site, url=url)
        self.conn.commit()
        item_id = created_id
        try:
            from notifier.library_hook import on_library_item_saved

            on_library_item_saved(item_id=item_id, title=title, url=url, kind=kind)
        except Exception as hook_err:
            log.debug("Notifier library hook failed (ignored): %s", hook_err)
        return item_id

    def update(self, item_id: int, **fields) -> None:
        allowed = {k: v for k, v in fields.items() if k in _UPDATABLE}
        if not allowed:
            return
        tags_updated = "tags" in allowed
        norm_tags: list[str] = []
        if tags_updated:
            raw_t = allowed["tags"]
            if raw_t is None:
                norm_tags = []
                allowed["tags"] = None
            else:
                norm_tags = normalize_tags(parse_raw_tags(raw_t), apply_synonyms=True, max_tags=50)
                allowed["tags"] = json.dumps(norm_tags, ensure_ascii=False)
        clauses = ", ".join(f"{key} = ?" for key in allowed)
        self.conn.execute(
            f"UPDATE library_items SET {clauses}, updated_at = ? WHERE id = ?",
            (*allowed.values(), _now(), item_id),
        )
        if tags_updated:
            sync_item_tags(self.conn, item_id, norm_tags)
        if any(k in allowed for k in ("author", "site", "url")):
            row = self.conn.execute(
                "SELECT author, site, url FROM library_items WHERE id = ?",
                (item_id,),
            ).fetchone()
            if row:
                sync_creator_and_source(
                    self.conn,
                    item_id,
                    author=row["author"],
                    site=row["site"],
                    url=row["url"],
                )
        self.conn.commit()

    def get(self, item_id: int) -> sqlite3.Row | None:
        return self.conn.execute(
            "SELECT * FROM library_items WHERE id = ?", (item_id,)
        ).fetchone()

    def by_url(self, url: str) -> sqlite3.Row | None:
        """The most recent non-deleted item logged for this URL (canonicalized), if any."""
        raw = (url or "").strip()
        if not raw:
            return None
        row = self.conn.execute(
            "SELECT * FROM library_items WHERE deleted_at IS NULL AND url = ? ORDER BY id DESC LIMIT 1",
            (raw,),
        ).fetchone()
        if row is not None:
            return row
        from backend.library.enrich import normalize_url
        canon = normalize_url(raw) or raw
        base = canon.split("?")[0].rstrip("/")
        if canon != raw:
            row = self.conn.execute(
                "SELECT * FROM library_items WHERE deleted_at IS NULL AND url = ? ORDER BY id DESC LIMIT 1",
                (canon,),
            ).fetchone()
            if row is not None:
                return row
        # Match tracking-query variants or twitter.com/x.com/instagram.com/instagr.am equivalents
        path_part = base.split("://", 1)[-1]
        for host_prefix in ("www.", "twitter.com/", "x.com/", "instagram.com/", "www.instagram.com/", "instagr.am/"):
            if path_part.startswith(host_prefix):
                path_part = path_part[len(host_prefix):]
                break
        if len(path_part) >= 8:
            candidates = self.conn.execute(
                "SELECT * FROM library_items WHERE deleted_at IS NULL AND url LIKE ? ORDER BY id DESC LIMIT 20",
                (f"%{path_part}%",),
            ).fetchall()
            for cand in candidates:
                c_url = (cand["url"] or "").strip()
                if c_url and (normalize_url(c_url) or c_url).rstrip("/") == canon.rstrip("/"):
                    return cand
        return None

    def by_source_ref(self, ref: str) -> sqlite3.Row | None:
        """The most recent item logged under this external identity, if any."""
        return self.conn.execute(
            "SELECT * FROM library_items WHERE source_ref = ? ORDER BY id DESC LIMIT 1", (ref,)
        ).fetchone()

    def by_document(self, document_id: int) -> sqlite3.Row | None:
        return self.conn.execute(
            "SELECT * FROM library_items WHERE document_id = ?", (document_id,)
        ).fetchone()

    def by_document_ids(self, document_ids: list[int]) -> dict[int, sqlite3.Row]:
        if not document_ids:
            return {}
        placeholders = ",".join("?" * len(document_ids))
        rows = self.conn.execute(
            f"SELECT * FROM library_items WHERE document_id IN ({placeholders})", document_ids
        ).fetchall()
        return {row["document_id"]: row for row in rows}

    def filter_ids_by_tags(self, item_ids: list[int], tags: list[str]) -> set[int]:
        """Return the subset of `item_ids` possessing every tag in `tags`."""
        from backend.library.query import normalize_filter_tags

        if not item_ids:
            return set()
        norm_tags = normalize_filter_tags(tags=tags)
        clean_ids = [int(i) for i in item_ids]
        if not norm_tags:
            return set(clean_ids)
        id_placeholders = ",".join("?" for _ in clean_ids)
        tag_placeholders = ",".join("?" for _ in norm_tags)
        rows = self.conn.execute(
            f"SELECT it.item_id "
            f"FROM library_item_tags it "
            f"JOIN library_tags t ON t.id = it.tag_id "
            f"WHERE it.item_id IN ({id_placeholders}) "
            f"  AND LOWER(t.name) IN ({tag_placeholders}) "
            f"GROUP BY it.item_id "
            f"HAVING COUNT(DISTINCT LOWER(t.name)) = ?",
            (*clean_ids, *norm_tags, len(norm_tags)),
        ).fetchall()
        return {int(r[0]) for r in rows}

    def list(
        self,
        *,
        kind: str | None = None,
        kinds: list[str] | tuple[str, ...] | None = None,
        category: str | None = None,
        tag: str | None = None,
        tags: list[str] | tuple[str, ...] | str | None = None,
        list_id: int | None = None,
        order: str = "desc",
        since: str | None = None,
        status: str | None = None,
        sort: str | None = None,
        include_deleted: bool = False,
        limit: int | None = 50,
        offset: int = 0,
    ) -> list[sqlite3.Row]:
        from backend.library.query import compile_smart_rule, normalize_filter_tags

        sql = "SELECT DISTINCT library_items.* FROM library_items"
        joins = []
        params: list = []
        where = []
        if not include_deleted:
            where.append("(library_items.deleted_at IS NULL OR library_items.deleted_at = '')")
        if status:
            where.append("(library_items.status = ? OR library_items.progress = ?)")
            params.extend([status, status])
        if list_id is not None:
            list_row = self.conn.execute(
                "SELECT is_smart, rule FROM library_lists WHERE id = ?", (list_id,)
            ).fetchone()
            if list_row and list_row[0] and list_row[1]:
                r_where, r_params, r_joins = compile_smart_rule(self.conn, list_row[1])
                where.extend(r_where)
                params.extend(r_params)
                joins.extend(r_joins)
            else:
                joins.append("JOIN library_list_members ON library_items.id = library_list_members.item_id")
                where.append("library_list_members.list_id = ?")
                params.append(list_id)
        norm_tags = normalize_filter_tags(tag, tags)
        for norm_tag in norm_tags:
            where.append(
                "EXISTS (SELECT 1 FROM library_item_tags it JOIN library_tags t ON it.tag_id = t.id "
                "WHERE it.item_id = library_items.id AND t.name = ? COLLATE NOCASE)"
            )
            params.append(norm_tag)
        clean_kinds = [str(k).strip() for k in (kinds or []) if str(k).strip()]
        if kind and kind.strip():
            clean_kinds.append(kind.strip())
        clean_kinds = list(dict.fromkeys(clean_kinds))
        if len(clean_kinds) == 1:
            where.append("library_items.kind = ?")
            params.append(clean_kinds[0])
        elif len(clean_kinds) > 1:
            placeholders = ",".join("?" for _ in clean_kinds)
            where.append(f"library_items.kind IN ({placeholders})")
            params.extend(clean_kinds)
        if category:
            where.append("category = ?")
            params.append(category)
        if since:
            where.append("consumed_on >= ?")
            params.append(since)
        if joins:
            sql += " " + " ".join(joins)
        if where:
            sql += " WHERE " + " AND ".join(where)

        order_lower = str(sort or order).lower()
        date_expr = (
            "COALESCE("
            "NULLIF(substr(library_items.consumed_on, 1, 10), ''), "
            "NULLIF(substr(library_items.saved_at, 1, 10), ''), "
            "substr(library_items.created_at, 1, 10)"
            ")"
        )
        ts_expr = "COALESCE(library_items.saved_at, library_items.created_at, library_items.consumed_on)"
        sql_limit = -1 if limit is None else int(limit)
        if order_lower == "manual":
            sql += f" ORDER BY library_items.is_pinned DESC, library_items.position ASC, {date_expr} DESC, library_items.id DESC LIMIT ? OFFSET ?"
        elif order_lower == "newest":
            sql += f" ORDER BY library_items.is_pinned DESC, {date_expr} DESC, {ts_expr} DESC, library_items.id DESC LIMIT ? OFFSET ?"
        elif order_lower == "oldest":
            sql += f" ORDER BY library_items.is_pinned DESC, {date_expr} ASC, {ts_expr} ASC, library_items.id ASC LIMIT ? OFFSET ?"
        elif order_lower in ("a_to_z", "az", "title"):
            sql += " ORDER BY library_items.title COLLATE NOCASE ASC, library_items.id DESC LIMIT ? OFFSET ?"
        elif order_lower == "last_opened":
            sql += (
                " ORDER BY library_items.is_pinned DESC, "
                " (CASE WHEN library_items.last_opened_at IS NOT NULL AND TRIM(library_items.last_opened_at) != '' THEN 0 ELSE 1 END), "
                " library_items.last_opened_at DESC, "
                f" {ts_expr} DESC, "
                " library_items.id DESC LIMIT ? OFFSET ?"
            )
        else:
            order_dir = "ASC" if order_lower == "asc" else "DESC"
            sql += f" ORDER BY library_items.is_pinned DESC, {date_expr} {order_dir}, {ts_expr} {order_dir}, library_items.id {order_dir} LIMIT ? OFFSET ?"
        params.extend([sql_limit, offset])
        return self.conn.execute(sql, params).fetchall()

    def query(
        self,
        *,
        kind: str | None = None,
        kinds: list[str] | tuple[str, ...] | None = None,
        category: str | None = None,
        tag: str | None = None,
        tags: list[str] | tuple[str, ...] | str | None = None,
        list_id: int | None = None,
        state: str | None = None,
        save_state: str | None = None,
        status: str | None = None,
        since: str | None = None,
        saved_within: str | None = None,
        sort: str = "newest",
        cursor: str | None = None,
        include_deleted: bool = False,
        limit: int = 40,
        offset: int = 0,
        q: str | None = None,
    ) -> dict[str, Any]:
        from backend.library.query import build_library_query, encode_cursor

        limit = max(1, min(limit, 100))
        list_sql, list_params, _, _, _ = build_library_query(
            self.conn,
            kind=kind,
            kinds=kinds,
            category=category,
            tag=tag,
            tags=tags,
            list_id=list_id,
            state=state,
            save_state=save_state,
            status=status,
            since=since,
            saved_within=saved_within,
            sort=sort,
            cursor=cursor,
            include_deleted=include_deleted,
            limit=limit,
            offset=offset,
            q=q,
        )
        raw_rows = self.conn.execute(list_sql, list_params).fetchall()
        has_more = len(raw_rows) > limit
        page_rows = raw_rows[:limit]
        next_cursor = None
        if has_more and page_rows:
            last = page_rows[-1]
            last_dict = dict(last)
            norm_sort = sort.lower().strip() if sort else "newest"
            p = last_dict.get("is_pinned", 0)
            iid = last_dict["id"]
            if norm_sort in ("newest", "oldest"):
                v = last_dict.get("saved_at") or last_dict.get("created_at") or ""
                next_cursor = encode_cursor({"sort": norm_sort, "p": p, "v": v, "id": iid})
            elif norm_sort == "a_to_z":
                v = last_dict.get("title") or ""
                next_cursor = encode_cursor({"sort": norm_sort, "p": p, "v": v, "id": iid})
            elif norm_sort == "last_opened":
                last_opened = (last_dict.get("last_opened_at") or "").strip()
                ho = 0 if last_opened else 1
                sv = last_dict.get("saved_at") or last_dict.get("created_at") or ""
                next_cursor = encode_cursor(
                    {"sort": norm_sort, "p": p, "ho": ho, "lo": last_opened, "sv": sv, "id": iid}
                )
            elif norm_sort == "manual":
                v = last_dict.get("position", 0)
                next_cursor = encode_cursor({"sort": norm_sort, "p": p, "v": v, "id": iid})

        return {
            "rows": page_rows,
            "has_more": has_more,
            "next_cursor": next_cursor,
        }

    def count_query(
        self,
        *,
        kind: str | None = None,
        kinds: list[str] | tuple[str, ...] | None = None,
        category: str | None = None,
        tag: str | None = None,
        tags: list[str] | tuple[str, ...] | str | None = None,
        list_id: int | None = None,
        state: str | None = None,
        save_state: str | None = None,
        status: str | None = None,
        since: str | None = None,
        saved_within: str | None = None,
        include_deleted: bool = False,
        q: str | None = None,
    ) -> int:
        from backend.library.query import build_library_query

        _, _, count_sql, count_params, _ = build_library_query(
            self.conn,
            kind=kind,
            kinds=kinds,
            category=category,
            tag=tag,
            tags=tags,
            list_id=list_id,
            state=state,
            save_state=save_state,
            status=status,
            since=since,
            saved_within=saved_within,
            include_deleted=include_deleted,
            q=q,
        )
        return self.conn.execute(count_sql, count_params).fetchone()[0]

    def soft_delete(self, item_id: int) -> bool:
        cursor = self.conn.execute(
            "UPDATE library_items SET deleted_at = ?, updated_at = ? WHERE id = ?",
            (_now(), _now(), item_id),
        )
        self.conn.commit()
        return cursor.rowcount > 0

    def restore(self, item_id: int) -> bool:
        cursor = self.conn.execute(
            "UPDATE library_items SET deleted_at = NULL, updated_at = ? WHERE id = ?",
            (_now(), item_id),
        )
        self.conn.commit()
        return cursor.rowcount > 0

    def bulk_soft_delete_details(self, item_ids: list[int]) -> tuple[list[int], list[int]]:
        if not item_ids:
            return [], []
        capped = [int(i) for i in item_ids[:100]]
        placeholders = ",".join("?" * len(capped))
        found_rows = self.conn.execute(
            f"SELECT id FROM library_items WHERE id IN ({placeholders})", capped
        ).fetchall()
        found_ids = {r[0] for r in found_rows}
        succeeded = [i for i in capped if i in found_ids]
        failed = [i for i in capped if i not in found_ids]
        if succeeded:
            now_str = _now()
            succ_placeholders = ",".join("?" * len(succeeded))
            self.conn.execute(
                f"UPDATE library_items SET deleted_at = ?, updated_at = ? WHERE id IN ({succ_placeholders})",
                (now_str, now_str, *succeeded),
            )
            self.conn.commit()
        return succeeded, failed

    def bulk_soft_delete(self, item_ids: list[int]) -> int:
        succeeded, _ = self.bulk_soft_delete_details(item_ids)
        return len(succeeded)

    def bulk_restore_details(self, item_ids: list[int]) -> tuple[list[int], list[int]]:
        if not item_ids:
            return [], []
        capped = [int(i) for i in item_ids[:100]]
        placeholders = ",".join("?" * len(capped))
        found_rows = self.conn.execute(
            f"SELECT id FROM library_items WHERE id IN ({placeholders})", capped
        ).fetchall()
        found_ids = {r[0] for r in found_rows}
        succeeded = [i for i in capped if i in found_ids]
        failed = [i for i in capped if i not in found_ids]
        if succeeded:
            now_str = _now()
            succ_placeholders = ",".join("?" * len(succeeded))
            self.conn.execute(
                f"UPDATE library_items SET deleted_at = NULL, updated_at = ? WHERE id IN ({succ_placeholders})",
                (now_str, *succeeded),
            )
            self.conn.commit()
        return succeeded, failed

    def bulk_restore(self, item_ids: list[int]) -> int:
        succeeded, _ = self.bulk_restore_details(item_ids)
        return len(succeeded)

    def bulk_add_to_list_details(self, list_id: int, item_ids: list[int]) -> tuple[list[int], list[int]]:
        if not item_ids:
            return [], []
        capped = [int(i) for i in item_ids[:100]]
        list_exists = self.conn.execute("SELECT id FROM library_lists WHERE id = ?", (list_id,)).fetchone()
        if not list_exists:
            return [], list(capped)
        placeholders = ",".join("?" * len(capped))
        found_rows = self.conn.execute(
            f"SELECT id FROM library_items WHERE id IN ({placeholders}) AND (deleted_at IS NULL OR deleted_at = '')",
            capped,
        ).fetchall()
        valid_ids = {r[0] for r in found_rows}
        succeeded = []
        failed = []
        for i in capped:
            if i in valid_ids:
                try:
                    self.conn.execute(
                        "INSERT INTO library_list_members (list_id, item_id) VALUES (?, ?) "
                        "ON CONFLICT(list_id, item_id) DO NOTHING",
                        (list_id, i),
                    )
                    succeeded.append(i)
                except Exception:
                    failed.append(i)
            else:
                failed.append(i)
        self.conn.commit()
        return succeeded, failed

    def bulk_add_to_list(self, list_id: int, item_ids: list[int]) -> int:
        succeeded, _ = self.bulk_add_to_list_details(list_id, item_ids)
        return len(succeeded)

    def bulk_tag_details(self, item_ids: list[int], tags: list[str]) -> tuple[list[int], list[int]]:
        if not item_ids:
            return [], []
        capped = [int(i) for i in item_ids[:100]]
        incoming = normalize_tags(parse_raw_tags(tags), apply_synonyms=True, max_tags=50)
        if not incoming:
            return [], capped

        placeholders = ",".join("?" * len(capped))
        found_rows = self.conn.execute(
            f"SELECT id, tags FROM library_items WHERE id IN ({placeholders}) AND (deleted_at IS NULL OR deleted_at = '')",
            capped,
        ).fetchall()
        found_map = {r["id"]: r["tags"] for r in found_rows}
        succeeded = []
        failed = []
        now_str = _now()
        for i in capped:
            if i in found_map:
                try:
                    existing = normalize_tags(parse_raw_tags(found_map[i]), apply_synonyms=True, max_tags=50)
                    merged = normalize_tags(existing + incoming, apply_synonyms=True, max_tags=50)
                    self.conn.execute(
                        "UPDATE library_items SET tags = ?, updated_at = ? WHERE id = ?",
                        (json.dumps(merged, ensure_ascii=False), now_str, i),
                    )
                    sync_item_tags(self.conn, i, merged)
                    succeeded.append(i)
                except Exception:
                    failed.append(i)
            else:
                failed.append(i)
        self.conn.commit()
        return succeeded, failed

    def bulk_tag(self, item_ids: list[int], tags: list[str]) -> int:
        succeeded, _ = self.bulk_tag_details(item_ids, tags)
        return len(succeeded)

    def get_resume_items(self, limit: int = 2) -> list[sqlite3.Row]:
        sql = (
            "SELECT * FROM library_items WHERE (deleted_at IS NULL OR deleted_at = '') "
            "AND (progress IN ('in_progress', 'watching', 'reading', 'cooking', 'listening', 'playing') "
            "     OR (checklist IS NOT NULL AND checklist != '[]' AND checklist != '')) "
            "ORDER BY (CASE WHEN last_opened_at IS NOT NULL AND TRIM(last_opened_at) != '' THEN 0 ELSE 1 END), "
            "last_opened_at DESC, COALESCE(saved_at, created_at) DESC, id DESC LIMIT ?"
        )
        return self.conn.execute(sql, (limit,)).fetchall()

    def record_open(self, item_id: int) -> dict[str, Any] | None:
        """Record open event: update last_opened_at and increment opened_count without modifying updated_at."""
        cursor = self.conn.execute(
            """
            UPDATE library_items
            SET last_opened_at = datetime('now'),
                opened_count = COALESCE(opened_count, 0) + 1
            WHERE id = ?
            """,
            (item_id,),
        )
        self.conn.commit()
        if cursor.rowcount == 0:
            return None
        row = self.conn.execute(
            "SELECT last_opened_at, opened_count FROM library_items WHERE id = ?", (item_id,)
        ).fetchone()
        return dict(row) if row else None

    def update_position(
        self,
        item_id: int,
        value: float | None = None,
        unit: str | None = None,
        total: float | None = None,
    ) -> dict[str, Any] | None:
        """Update reading/playback position. Safe to call often; ignores unit mismatches."""
        allowed_units = {"percent", "seconds", "page", "step"}
        existing = self.conn.execute(
            "SELECT position_value, position_unit, position_total FROM library_items WHERE id = ?",
            (item_id,),
        ).fetchone()
        if not existing:
            return None

        current_val, current_unit, current_total = existing

        final_unit = current_unit
        if unit:
            clean_unit = str(unit).strip().lower()
            if clean_unit in allowed_units:
                final_unit = clean_unit

        final_val = value if value is not None else current_val
        final_total = total if total is not None else current_total

        self.conn.execute(
            """
            UPDATE library_items
            SET position_value = ?,
                position_unit = ?,
                position_total = ?,
                updated_at = datetime('now')
            WHERE id = ?
            """,
            (final_val, final_unit, final_total, item_id),
        )
        self.conn.commit()
        return {
            "position_value": final_val,
            "position_unit": final_unit,
            "position_total": final_total,
        }

    def rename_tag(self, old_tag: str, new_tag: str) -> int:
        old_parsed = parse_raw_tags(old_tag)
        new_norm = normalize_tags(parse_raw_tags(new_tag), apply_synonyms=True, max_tags=1)
        if not old_parsed or not new_norm:
            return 0
        norm_old = old_parsed[0]
        norm_new = new_norm[0]

        # 1. Relational tag rename/merge
        try:
            existing_target = self.conn.execute(
                "SELECT id FROM library_tags WHERE name = ? COLLATE NOCASE", (norm_new,)
            ).fetchone()
            existing_old = self.conn.execute(
                "SELECT id FROM library_tags WHERE name = ? COLLATE NOCASE", (norm_old,)
            ).fetchone()

            if existing_old:
                old_id = existing_old[0]
                if existing_target and existing_target[0] != old_id:
                    target_id = existing_target[0]
                    self.conn.execute(
                        "UPDATE OR IGNORE library_item_tags SET tag_id = ? WHERE tag_id = ?",
                        (target_id, old_id),
                    )
                    self.conn.execute("DELETE FROM library_item_tags WHERE tag_id = ?", (old_id,))
                    self.conn.execute("DELETE FROM library_tags WHERE id = ?", (old_id,))
                elif not existing_target:
                    self.conn.execute(
                        "UPDATE library_tags SET name = ? WHERE id = ?",
                        (norm_new, old_id),
                    )
        except Exception as e:
            log.debug("Relational tag rename fallback: %s", e)

        # 2. JSON column update + 1:1 relational re-sync
        rows = self.conn.execute("SELECT id, tags FROM library_items WHERE tags IS NOT NULL").fetchall()
        updated = 0
        now_str = _now()
        for row in rows:
            parsed = parse_raw_tags(row["tags"])
            if norm_old not in parsed:
                continue
            replaced = [norm_new if t == norm_old else t for t in parsed]
            clean_new = normalize_tags(replaced, apply_synonyms=True, max_tags=50)
            self.conn.execute(
                "UPDATE library_items SET tags = ?, updated_at = ? WHERE id = ?",
                (json.dumps(clean_new, ensure_ascii=False), now_str, row["id"]),
            )
            sync_item_tags(self.conn, row["id"], clean_new)
            updated += 1
        self.conn.commit()
        return updated

    def merge_tags(self, source_tags: list[str], target_tag: str) -> int:
        target_norm = normalize_tags(parse_raw_tags(target_tag), apply_synonyms=True, max_tags=1)
        if not target_norm:
            return 0
        norm_target = target_norm[0]
        total_updated = 0
        for src in parse_raw_tags(source_tags):
            total_updated += self.rename_tag(src, norm_target)
        return total_updated

    def merge_tag(self, source_tags: list[str] | str, target_tag: str) -> int:
        return self.merge_tags(parse_raw_tags(source_tags), target_tag)

    def delete_tag(self, tag: str) -> int:
        parsed_target = parse_raw_tags(tag)
        if not parsed_target:
            return 0
        norm = parsed_target[0]

        # 1. Relational delete
        try:
            self.conn.execute("DELETE FROM library_tags WHERE name = ? COLLATE NOCASE", (norm,))
        except Exception as e:
            log.debug("Relational tag delete fallback: %s", e)

        # 2. JSON column update + 1:1 relational re-sync
        rows = self.conn.execute("SELECT id, tags FROM library_items WHERE tags IS NOT NULL").fetchall()
        updated = 0
        now_str = _now()
        for row in rows:
            parsed = parse_raw_tags(row["tags"])
            if norm not in parsed:
                continue
            remaining = [t for t in parsed if t != norm]
            clean_tags = normalize_tags(remaining, apply_synonyms=True, max_tags=50)
            self.conn.execute(
                "UPDATE library_items SET tags = ?, updated_at = ? WHERE id = ?",
                (json.dumps(clean_tags, ensure_ascii=False), now_str, row["id"]),
            )
            sync_item_tags(self.conn, row["id"], clean_tags)
            updated += 1
        self.conn.commit()
        return updated

    def unsummarized(
        self,
        limit: int = 50,
        exclude_ids: tuple[int, ...] = (),
        *,
        include_stale: bool = False,
    ) -> list[sqlite3.Row]:
        """Items that need initial or upgraded enrichment and are not currently enriching."""
        not_note = "(COALESCE(kind, '') != 'note' AND COALESCE(text_source, '') NOT IN ('note', 'notes', 'manual'))"
        if include_stale:
            need_clause = f"""(
                (summary IS NULL OR summary = '')
                OR (
                    {not_note}
                    AND (
                        enrichment_model IS NULL
                        OR enrichment_model = ''
                        OR enrichment_model LIKE 'local%'
                        OR enrichment_model LIKE '%flash-lite%'
                        OR LENGTH(TRIM(COALESCE(summary, ''))) < 120
                    )
                )
            )"""
            order_clause = f"""
                CASE
                    WHEN (summary IS NULL OR summary = '') THEN 0
                    WHEN {not_note} AND (enrichment_model IS NULL OR enrichment_model = '' OR enrichment_model LIKE 'local%' OR enrichment_model LIKE '%flash-lite%') THEN 1
                    ELSE 2
                END ASC,
                id DESC
            """
        else:
            need_clause = "(summary IS NULL OR summary = '')"
            order_clause = "id DESC"

        exclude_sql = ""
        params: list[Any] = []
        if exclude_ids:
            placeholders = ",".join("?" * len(exclude_ids))
            exclude_sql = f"AND id NOT IN ({placeholders})"
            params.extend(exclude_ids)
        params.append(limit)

        return self.conn.execute(
            f"""
            SELECT * FROM library_items
            WHERE {need_clause}
              AND status != 'enriching'
              AND (deleted_at IS NULL OR deleted_at = '')
              {exclude_sql}
            ORDER BY {order_clause}
            LIMIT ?
            """,
            tuple(params),
        ).fetchall()

    def unfiled(
        self,
        *,
        kind: str | None = None,
        kinds: list[str] | tuple[str, ...] | None = None,
        tag: str | None = None,
        tags: list[str] | tuple[str, ...] | str | None = None,
        list_id: int | None = None,
        since: str | None = None,
        status: str | None = None,
        include_deleted: bool = False,
        order: str = "desc",
    ) -> list[sqlite3.Row]:
        """Rows with no category of their own.

        `LibraryService.as_dict` infers a category for exactly these, so a
        filter or a count that only looked at the stored column disagreed with
        what the same items say when they are listed -- a chip reading 21 that
        showed 19 when clicked. Narrowed in SQL so the inference, which is
        Python, runs over the unfiled rows rather than the whole table.
        """
        from backend.library.query import compile_smart_rule, normalize_filter_tags

        sql = "SELECT DISTINCT library_items.* FROM library_items"
        joins: list[str] = []
        params: list[Any] = []
        where = ["(library_items.category IS NULL OR library_items.category = '' OR library_items.category = 'general')"]
        if not include_deleted:
            where.append("(library_items.deleted_at IS NULL OR library_items.deleted_at = '')")
        if status:
            where.append("(library_items.status = ? OR library_items.progress = ?)")
            params.extend([status, status])
        if list_id is not None:
            list_row = self.conn.execute(
                "SELECT is_smart, rule FROM library_lists WHERE id = ?", (list_id,)
            ).fetchone()
            if list_row and list_row[0] and list_row[1]:
                r_where, r_params, r_joins = compile_smart_rule(self.conn, list_row[1])
                where.extend(r_where)
                params.extend(r_params)
                joins.extend(r_joins)
            else:
                joins.append("JOIN library_list_members ON library_items.id = library_list_members.item_id")
                where.append("library_list_members.list_id = ?")
                params.append(list_id)
        for norm_tag in normalize_filter_tags(tag, tags):
            where.append(
                "EXISTS (SELECT 1 FROM library_item_tags it JOIN library_tags t ON it.tag_id = t.id "
                "WHERE it.item_id = library_items.id AND t.name = ? COLLATE NOCASE)"
            )
            params.append(norm_tag)
        clean_kinds = [str(k).strip() for k in (kinds or []) if str(k).strip()]
        if kind and kind.strip():
            clean_kinds.append(kind.strip())
        clean_kinds = list(dict.fromkeys(clean_kinds))
        if len(clean_kinds) == 1:
            where.append("library_items.kind = ?")
            params.append(clean_kinds[0])
        elif len(clean_kinds) > 1:
            placeholders = ",".join("?" for _ in clean_kinds)
            where.append(f"library_items.kind IN ({placeholders})")
            params.extend(clean_kinds)
        if since:
            where.append("library_items.consumed_on >= ?")
            params.append(since)
        if joins:
            sql += " " + " ".join(joins)
        sql += " WHERE " + " AND ".join(where)
        order_dir = "ASC" if str(order).lower() == "asc" else "DESC"
        sql += (
            f" ORDER BY library_items.consumed_on {order_dir}, library_items.id {order_dir}"
        )
        return self.conn.execute(sql, params).fetchall()

    def consumed_on(self, day: str) -> list[sqlite3.Row]:
        """Everything logged for one local calendar day. The journal's signal."""
        return self.conn.execute(
            "SELECT * FROM library_items WHERE consumed_on = ? ORDER BY id", (day,)
        ).fetchall()

    def consumed_between(self, start: str, end: str) -> list[sqlite3.Row]:
        return self.conn.execute(
            "SELECT * FROM library_items WHERE consumed_on >= ? AND consumed_on <= ?"
            " ORDER BY consumed_on, id",
            (start, end),
        ).fetchall()

    def counts(self) -> dict[str, int]:
        rows = self.conn.execute(
            "SELECT kind, COUNT(*) AS n FROM library_items WHERE (deleted_at IS NULL OR deleted_at = '') GROUP BY kind"
        ).fetchall()
        return {row["kind"]: row["n"] for row in rows}

    def category_counts(self) -> dict[str, int]:
        rows = self.conn.execute(
            "SELECT category, COUNT(*) AS n FROM library_items"
            " WHERE category IS NOT NULL AND (deleted_at IS NULL OR deleted_at = '') GROUP BY category"
        ).fetchall()
        return {row["category"]: row["n"] for row in rows}

    def delete(self, item_id: int) -> bool:
        self.conn.execute("DELETE FROM library_list_members WHERE item_id = ?", (item_id,))
        try:
            self.conn.execute("DELETE FROM library_extracted_links WHERE item_id = ?", (item_id,))
        except Exception:
            pass
        cursor = self.conn.execute("DELETE FROM library_items WHERE id = ?", (item_id,))
        self.conn.commit()
        return cursor.rowcount > 0

    def hard_delete(self, item_id: int) -> bool:
        return self.delete(item_id)

    def reorder(self, item_ids: list[int]) -> None:
        """Set manual sort position for a sequence of item ids."""
        if not item_ids:
            return
        self.conn.executemany(
            "UPDATE library_items SET position = ? WHERE id = ?",
            [(idx, item_id) for idx, item_id in enumerate(item_ids)],
        )
        self.conn.commit()

    def search_text(self, query: str, limit: int | None = 50) -> list[sqlite3.Row]:
        """Search library items by `#tag`, FTS5, tags, resources, and extracted links."""
        from backend.library.query import (
            build_fts_match_expr,
            parse_search_query,
            token_like_clause,
        )

        clean_q = (query or "").strip()
        if not clean_q:
            return []

        sql_limit = -1 if limit is None else int(limit)
        tag_filters, text_tokens = parse_search_query(clean_q)
        tag_where: list[str] = []
        tag_params: list[Any] = []
        for t_name in tag_filters:
            tag_where.append(
                "EXISTS (SELECT 1 FROM library_item_tags it JOIN library_tags t ON it.tag_id = t.id "
                "WHERE it.item_id = i.id AND t.name = ? COLLATE NOCASE)"
            )
            tag_params.append(t_name)

        if not text_tokens:
            if not tag_where:
                return []
            sql = f"""
                SELECT i.* FROM library_items i
                WHERE (i.deleted_at IS NULL OR i.deleted_at = '')
                  AND {' AND '.join(tag_where)}
                ORDER BY i.is_pinned DESC, i.position ASC, i.id DESC
                LIMIT ?
            """
            return self.conn.execute(sql, (*tag_params, sql_limit)).fetchall()

        has_links = bool(
            self.conn.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='library_extracted_links'"
            ).fetchone()
        )
        has_fts = bool(
            self.conn.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='library_items_fts'"
            ).fetchone()
        )

        def _run_pass(*, match_all: bool) -> list[sqlite3.Row]:
            merged: list[sqlite3.Row] = []
            seen_ids: set[int] = set()

            if has_fts:
                fts_op = "AND" if match_all else "OR"
                fts_query = build_fts_match_expr(text_tokens, operator=fts_op)
                if fts_query:
                    try:
                        tag_sql = f" AND {' AND '.join(tag_where)}" if tag_where else ""
                        fts_sql = f"""
                            SELECT i.* FROM library_items_fts f
                            JOIN library_items i ON f.rowid = i.id
                            WHERE library_items_fts MATCH ?
                              AND (i.deleted_at IS NULL OR i.deleted_at = '')
                              {tag_sql}
                            ORDER BY bm25(library_items_fts)
                            LIMIT ?
                        """
                        for row in self.conn.execute(fts_sql, (fts_query, *tag_params, sql_limit)).fetchall():
                            if row["id"] not in seen_ids:
                                seen_ids.add(row["id"])
                                merged.append(row)
                    except Exception:
                        pass

            if limit is None or len(merged) < limit:
                tok_clauses: list[str] = []
                tok_params: list[Any] = []
                for tok in text_tokens:
                    cl, bp = token_like_clause(tok, alias="i", include_extracted_links=has_links)
                    tok_clauses.append(cl)
                    tok_params.extend(bp)
                joiner = " AND " if match_all else " OR "
                where_parts = ["(i.deleted_at IS NULL OR i.deleted_at = '')", *tag_where, f"({joiner.join(tok_clauses)})"]
                like_sql = f"""
                    SELECT i.* FROM library_items i
                    WHERE {' AND '.join(where_parts)}
                    ORDER BY i.is_pinned DESC, i.position ASC, i.id DESC
                    LIMIT ?
                """
                for row in self.conn.execute(like_sql, (*tag_params, *tok_params, sql_limit)).fetchall():
                    if row["id"] not in seen_ids:
                        seen_ids.add(row["id"])
                        merged.append(row)
                        if limit is not None and len(merged) >= limit:
                            break

            return merged if limit is None else merged[:limit]

        results = _run_pass(match_all=True)
        if not results and len(text_tokens) > 1:
            results = _run_pass(match_all=False)
        return results if limit is None else results[:limit]

    def get_creators(self, limit: int = 50, offset: int = 0) -> list[dict]:
        """Fetch creators list with counts, excluding soft-deleted items."""
        sql = """
            SELECT c.id, c.name, c.platform, c.avatar_url,
                   COUNT(i.id) as item_count
            FROM library_creators c
            JOIN library_items i ON i.creator_id = c.id
            WHERE (i.deleted_at IS NULL OR i.deleted_at = '')
            GROUP BY c.id
            HAVING item_count > 0
            ORDER BY item_count DESC, c.name ASC
            LIMIT ? OFFSET ?
        """
        try:
            rows = self.conn.execute(sql, (limit, offset)).fetchall()
            return [dict(r) for r in rows]
        except Exception:
            return []

    def get_sources(self, limit: int = 50, offset: int = 0) -> list[dict]:
        """Fetch sources list with counts, excluding soft-deleted items."""
        sql = """
            SELECT s.id, s.host, s.name, s.icon_url,
                   COUNT(i.id) as item_count
            FROM library_sources s
            JOIN library_items i ON i.source_id = s.id
            WHERE (i.deleted_at IS NULL OR i.deleted_at = '')
            GROUP BY s.id
            HAVING item_count > 0
            ORDER BY item_count DESC, s.host ASC
            LIMIT ? OFFSET ?
        """
        try:
            rows = self.conn.execute(sql, (limit, offset)).fetchall()
            return [dict(r) for r in rows]
        except Exception:
            return []

    def save_extracted_link(
        self,
        source_item_id: int,
        url: str,
        normalized_url: str,
        domain: str,
        title: str | None = None,
    ) -> int | None:
        """Insert or return an extracted link for a source item."""
        cursor = self.conn.execute(
            """
            INSERT INTO library_extracted_links (source_item_id, url, normalized_url, domain, title)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(source_item_id, normalized_url) DO UPDATE SET
                url = excluded.url,
                title = COALESCE(excluded.title, library_extracted_links.title)
            RETURNING id
            """,
            (source_item_id, url, normalized_url, domain, title),
        )
        row = cursor.fetchone()
        self.conn.commit()
        return row[0] if row else None

    def get_extracted_links(self, item_id: int | None = None, limit: int = 100) -> list[dict]:
        """Fetch extracted outbound links."""
        if item_id is not None:
            rows = self.conn.execute(
                "SELECT * FROM library_extracted_links WHERE source_item_id = ? ORDER BY id DESC LIMIT ?",
                (item_id, limit),
            ).fetchall()
        else:
            rows = self.conn.execute(
                "SELECT * FROM library_extracted_links ORDER BY id DESC LIMIT ?",
                (limit,),
            ).fetchall()
        return [dict(r) for r in rows]

    def create_list(
        self,
        title: str,
        description: str = "",
        icon: str = "bookmark",
        is_smart: bool = False,
        uuid: str | None = None,
    ) -> int:
        """Create a new library list."""
        import uuid as _uuidlib
        row_uuid = uuid or str(_uuidlib.uuid4())
        cursor = self.conn.execute(
            """
            INSERT INTO library_lists (title, description, icon, is_smart, uuid, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, datetime('now'), datetime('now'))
            """,
            (title.strip(), description.strip(), icon.strip(), 1 if is_smart else 0, row_uuid),
        )
        self.conn.commit()
        return cursor.lastrowid

    def get_lists(self, include_empty: bool = True) -> list[dict]:
        """Fetch all lists with member counts, cover thumbnail, and sample item thumbnails."""
        having_clause = "" if include_empty else "HAVING item_count > 0"
        rows = self.conn.execute(
            f"""
            SELECT l.*,
                   COUNT(DISTINCT CASE WHEN i.deleted_at IS NULL OR i.deleted_at = '' THEN m.item_id END) as item_count,
                   COUNT(DISTINCT m.link_id) as link_count,
                   (
                       SELECT m2.item_id 
                       FROM library_list_members m2
                       JOIN library_items i2 ON m2.item_id = i2.id
                       WHERE m2.list_id = l.id 
                         AND (i2.deleted_at IS NULL OR i2.deleted_at = '')
                         AND i2.thumbnail_path IS NOT NULL
                       ORDER BY m2.position ASC, m2.added_at DESC
                       LIMIT 1
                   ) as cover_item_id
            FROM library_lists l
            LEFT JOIN library_list_members m ON l.id = m.list_id
            LEFT JOIN library_items i ON m.item_id = i.id
            GROUP BY l.id
            {having_clause}
            ORDER BY l.is_smart DESC, l.title ASC
            """
        ).fetchall()
        result = []
        for r in rows:
            d = dict(r)
            if d.get("is_smart") and d.get("rule"):
                try:
                    from backend.library.query import compile_smart_rule
                    r_where, r_params, r_joins = compile_smart_rule(self.conn, d["rule"])
                    w_list = ["(library_items.deleted_at IS NULL OR library_items.deleted_at = '')"] + r_where
                    j_str = " " + " ".join(r_joins) if r_joins else ""
                    w_str = " WHERE " + " AND ".join(w_list)
                    count_sql = f"SELECT COUNT(DISTINCT library_items.id) FROM library_items{j_str}{w_str}"
                    d["item_count"] = self.conn.execute(count_sql, r_params).fetchone()[0]

                    # Live sample thumbnails for smart collection
                    sample_sql = (
                        f"SELECT library_items.id, library_items.thumbnail_path, library_items.url "
                        f"FROM library_items{j_str}{w_str} "
                        f"ORDER BY COALESCE(library_items.saved_at, library_items.created_at) DESC LIMIT 4"
                    )
                    sample_rows = self.conn.execute(sample_sql, r_params).fetchall()
                    sample_thumbs = []
                    for sr in sample_rows:
                        sample_thumbs.append({
                            "item_id": sr[0],
                            "thumbnail_url": f"/api/library/{sr[0]}/thumbnail",
                            "url": sr[2],
                        })
                    d["sample_thumbnails"] = sample_thumbs
                    d["sample_items"] = sample_thumbs
                    if sample_thumbs:
                        d["cover_item_id"] = sample_thumbs[0]["item_id"]
                        d["thumbnail_url"] = sample_thumbs[0]["thumbnail_url"]
                except Exception as e:
                    log.warning("Could not compute live smart collection counts for list %s: %s", d.get("id"), e)
            else:
                if d.get("cover_item_id"):
                    d["thumbnail_url"] = f"/api/library/{d['cover_item_id']}/thumbnail"

                # Query up to 4 sample item thumbnails for Apple-style folder collage (excluding deleted items)
                sample_rows = self.conn.execute(
                    """
                    SELECT m.item_id, i.thumbnail_path, i.url
                    FROM library_list_members m
                    JOIN library_items i ON m.item_id = i.id
                    WHERE m.list_id = ?
                      AND (i.deleted_at IS NULL OR i.deleted_at = '')
                    ORDER BY m.position ASC, m.added_at DESC
                    LIMIT 4
                    """,
                    (d["id"],),
                ).fetchall()
                sample_thumbs = []
                for sr in sample_rows:
                    s_dict = dict(sr)
                    thumb_u = f"/api/library/{s_dict['item_id']}/thumbnail" if s_dict.get("thumbnail_path") or s_dict.get("item_id") else None
                    sample_thumbs.append({
                        "item_id": s_dict["item_id"],
                        "thumbnail_url": thumb_u,
                        "url": s_dict.get("url"),
                    })
                d["sample_thumbnails"] = sample_thumbs
            result.append(d)
        return result

    def get_list(self, list_id: int) -> dict | None:
        """Fetch a single list by ID."""
        row = self.conn.execute("SELECT * FROM library_lists WHERE id = ?", (list_id,)).fetchone()
        return dict(row) if row else None

    def delete_list(self, list_id: int) -> bool:
        """Delete a list and its member relations. System lists are protected."""
        is_sys = self.conn.execute("SELECT is_system FROM library_lists WHERE id = ?", (list_id,)).fetchone()
        if is_sys and is_sys[0]:
            raise PermissionError("System collections cannot be deleted")
        self.conn.execute("DELETE FROM library_list_members WHERE list_id = ?", (list_id,))
        cursor = self.conn.execute("DELETE FROM library_lists WHERE id = ?", (list_id,))
        self.conn.commit()
        return cursor.rowcount > 0

    def update_list(
        self,
        list_id: int,
        title: str | None = None,
        description: str | None = None,
        icon: str | None = None,
        is_favorite: int | bool | None = None,
    ) -> bool:
        """Update list metadata."""
        sets = []
        params = []
        if title is not None:
            sets.append("title = ?")
            params.append(title.strip())
        if description is not None:
            sets.append("description = ?")
            params.append(description.strip())
        if icon is not None:
            sets.append("icon = ?")
            params.append(icon.strip())
        if is_favorite is not None:
            sets.append("is_favorite = ?")
            params.append(1 if is_favorite else 0)
        if not sets:
            return False
        sets.append("updated_at = datetime('now')")
        params.append(list_id)
        cursor = self.conn.execute(
            f"UPDATE library_lists SET {', '.join(sets)} WHERE id = ?",
            params,
        )
        self.conn.commit()
        return cursor.rowcount > 0

    def get_items_collections_batch(self, item_ids: list[int]) -> dict[int, list[dict]]:
        """Fetch collections for multiple item IDs in a single query."""
        if not item_ids:
            return {}
        result: dict[int, list[dict]] = {iid: [] for iid in item_ids}
        placeholders = ",".join("?" for _ in item_ids)
        rows = self.conn.execute(
            f"""
            SELECT m.item_id, l.id, l.title, l.icon, l.is_smart
            FROM library_lists l
            JOIN library_list_members m ON l.id = m.list_id
            WHERE m.item_id IN ({placeholders})
            ORDER BY l.title ASC
            """,
            item_ids,
        ).fetchall()
        for r in rows:
            d = dict(r)
            iid = d.pop("item_id")
            if iid in result:
                result[iid].append(d)
        return result

    def get_item_collections(self, item_id: int) -> list[dict]:
        """Fetch all collections/lists that an item belongs to."""
        return self.get_items_collections_batch([item_id]).get(item_id, [])

    def add_list_member(
        self,
        list_id: int,
        item_id: int | None = None,
        link_id: int | None = None,
        position: int = 0,
    ) -> bool:
        """Add an item or extracted link to a list. Returns False if already in list."""
        if (item_id is None and link_id is None) or (item_id is not None and link_id is not None):
            return False
        cursor = self.conn.execute(
            """
            INSERT OR IGNORE INTO library_list_members (list_id, item_id, link_id, position)
            VALUES (?, ?, ?, ?)
            """,
            (list_id, item_id, link_id, position),
        )
        self.conn.commit()
        return cursor.rowcount > 0

    def remove_list_member(
        self,
        list_id: int,
        item_id: int | None = None,
        link_id: int | None = None,
    ) -> bool:
        """Remove a member from a list."""
        if item_id is not None:
            cursor = self.conn.execute(
                "DELETE FROM library_list_members WHERE list_id = ? AND item_id = ?",
                (list_id, item_id),
            )
        elif link_id is not None:
            cursor = self.conn.execute(
                "DELETE FROM library_list_members WHERE list_id = ? AND link_id = ?",
                (list_id, link_id),
            )
        else:
            return False
        self.conn.commit()
        return cursor.rowcount > 0

    def get_list_members(self, list_id: int) -> dict[str, list]:
        """Fetch all items and extracted links belonging to a list."""
        item_rows = self.conn.execute(
            """
            SELECT i.*, m.position as member_position, m.added_at as member_added_at
            FROM library_items i
            JOIN library_list_members m ON i.id = m.item_id
            WHERE m.list_id = ?
              AND (i.deleted_at IS NULL OR i.deleted_at = '')
            ORDER BY m.position ASC, m.added_at DESC
            """,
            (list_id,),
        ).fetchall()

        link_rows = self.conn.execute(
            """
            SELECT l.*, m.position as member_position, m.added_at as member_added_at
            FROM library_extracted_links l
            JOIN library_list_members m ON l.id = m.link_id
            WHERE m.list_id = ?
            ORDER BY m.position ASC, m.added_at DESC
            """,
            (list_id,),
        ).fetchall()

        from backend.library.service import as_dict
        formatted_items = []
        for r in item_rows:
            d = as_dict(r, include_content=False, store=self)
            d["member_position"] = r["member_position"]
            d["member_added_at"] = r["member_added_at"]
            formatted_items.append(d)

        return {
            "items": formatted_items,
            "links": [dict(r) for r in link_rows],
        }

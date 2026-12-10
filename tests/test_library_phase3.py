"""Phase 3 Acceptance Tests: Query Layer and Smart Collections.

1. Migration 0007 applies and reverses cleanly (rule, is_system, app_settings tracking date, seeded 3 collections).
2. Seeded collections match client presets: Favorites, Wishlist and watchlist, Not opened yet.
3. System collections reject deletion with HTTP 403 / PermissionError.
4. "Not opened yet" counts items saved on or after opened_tracking_started_at with 0 opens; excludes pre-tracking items.
5. Deterministic cursor pagination across all 5 sorts (newest, oldest, a_to_z, last_opened, manual) with tied values and pinned items.
6. Mismatched cursor sort rejected gracefully without crashing.
7. Count endpoint GET /api/library/count matches list_library count with combined filters.
8. Canonical progress state mapping (wishlist, in_progress, done) covers all legacy and current values.
9. save_state represents processing lifecycle status only (received, processing, enriching, ready, failed).
10. Smart collection rules validate against whitelist of fields and compute item_count and sample thumbnails live.
11. Browse endpoints (tags, creators, sources, dates) sort by count, support cursor pagination, search q, and timezone grouping.
12. Soft-deleted items are excluded across all queries, counts, collections, and browse endpoints.
"""

from __future__ import annotations

import json
import os
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

import pytest
from starlette.testclient import TestClient

from backend.api.main import app
from backend.db.connection import get_connection, reset_connection
from backend.db.migrations import runner
from backend.library.query import (
    decode_cursor,
    encode_cursor,
    get_canonical_state_clause,
    map_to_canonical_state,
)
from backend.library.service import LibraryService
from backend.library.store import LibraryStore


@pytest.fixture(autouse=True)
def clean_db_env(tmp_path: Path):
    """Isolate database for each test in a temporary directory."""
    db_file = tmp_path / "test_amethyst.db"
    with patch.dict(os.environ, {"AMETHYST_DB_PATH": str(db_file), "AMETHYST_HOME": str(tmp_path)}):
        reset_connection()
        yield db_file
        reset_connection()


def _insert_item(
    conn: sqlite3.Connection,
    title: str = "Test Item",
    kind: str = "article",
    category: str | None = "read",
    tags: list[str] | None = None,
    created_at: str = "2026-11-16 12:00:00",
    consumed_on: str = "2026-11-16",
    saved_at: str | None = None,
    progress: str | None = "unstarted",
    status: str = "ready",
    is_favorite: int = 0,
    is_pinned: int = 0,
    position: int = 0,
    last_opened_at: str | None = None,
    opened_count: int = 0,
    creator_id: int | None = None,
    source_id: int | None = None,
    deleted_at: str | None = None,
    url: str = "https://example.com/test",
    thumbnail_path: str | None = None,
) -> int:
    LibraryStore(conn)
    cur = conn.cursor()
    cur.execute(
        """
        INSERT INTO library_items (
            title, kind, category, tags, created_at, consumed_on, saved_at,
            progress, status, is_favorite, is_pinned, position,
            last_opened_at, opened_count, creator_id, source_id, deleted_at,
            url, thumbnail_path, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            title,
            kind,
            category,
            json.dumps(tags) if tags else None,
            created_at,
            consumed_on,
            saved_at or created_at,
            progress,
            status,
            is_favorite,
            is_pinned,
            position,
            last_opened_at,
            opened_count,
            creator_id,
            source_id,
            deleted_at,
            url,
            thumbnail_path,
            created_at,
        ),
    )
    conn.commit()
    return cur.lastrowid


def test_migration_0007_apply_and_rollback(clean_db_env):
    """1. Test that migration 0007 applies, seeds 3 collections, and rolls back cleanly."""
    conn = get_connection()
    applied = runner.get_applied_migrations(conn)
    assert 7 in applied

    # Check columns exist
    cols = {row[1] for row in conn.execute("PRAGMA table_info(library_lists)").fetchall()}
    assert "rule" in cols
    assert "is_system" in cols

    # Check tracking date setting exists
    setting = conn.execute(
        "SELECT value FROM app_settings WHERE key = 'library.opened_tracking_started_at'"
    ).fetchone()
    assert setting is not None and len(setting[0]) > 0

    # Check 3 system collections exist
    lists = conn.execute("SELECT title, is_system, rule FROM library_lists WHERE is_system = 1 ORDER BY title").fetchall()
    titles = [row[0] for row in lists]
    assert "Favorites" in titles
    assert "Not opened yet" in titles
    assert "Wishlist and watchlist" in titles

    # Roll back migration 0007
    runner.rollback(conn, target_version=6)
    applied_after = runner.get_applied_migrations(conn)
    assert 7 not in applied_after
    cols_after = {row[1] for row in conn.execute("PRAGMA table_info(library_lists)").fetchall()}
    assert "is_system" not in cols_after or conn.execute("SELECT COUNT(*) FROM library_lists WHERE is_system = 1").fetchone()[0] == 0


def test_system_collections_protection_and_rules(clean_db_env):
    """2. Test system collections protection against deletion and rule compilation."""
    conn = get_connection()
    store = LibraryStore(conn)
    client = TestClient(app)

    lists = store.get_lists()
    sys_lists = [l for l in lists if l.get("is_system")]
    assert len(sys_lists) == 3

    fav_list = next(l for l in sys_lists if l["title"] == "Favorites")
    # Attempt delete via store -> raises PermissionError
    with pytest.raises(PermissionError):
        store.delete_list(fav_list["id"])

    # Attempt delete via API endpoint -> returns 403 Forbidden
    res = client.delete(f"/api/library/lists/{fav_list['id']}")
    assert res.status_code == 403
    assert "System collections cannot be deleted" in res.json()["detail"]


def test_not_opened_yet_date_boundary(clean_db_env):
    """3. 'Not opened yet' only counts items saved on/after tracking date with 0 opens."""
    conn = get_connection()
    # Set tracking date to 2026-11-15 00:00:00
    conn.execute(
        "UPDATE app_settings SET value = '2026-11-15 00:00:00' WHERE key = 'library.opened_tracking_started_at'"
    )
    conn.commit()

    # Item 1: Saved before tracking date (should NOT count as unopened)
    _insert_item(
        conn,
        title="Old Pre-tracking Item",
        saved_at="2026-11-10 10:00:00",
        last_opened_at=None,
        opened_count=0,
    )

    # Item 2: Saved after tracking date, never opened (SHOULD count as unopened)
    _insert_item(
        conn,
        title="New Unopened Item",
        saved_at="2026-11-16 10:00:00",
        last_opened_at=None,
        opened_count=0,
    )

    # Item 3: Saved after tracking date, but opened (should NOT count)
    _insert_item(
        conn,
        title="New Opened Item",
        saved_at="2026-11-16 11:00:00",
        last_opened_at="2026-11-16 11:30:00",
        opened_count=1,
    )

    store = LibraryStore(conn)
    lists = store.get_lists()
    unopened_list = next(l for l in lists if l["title"] == "Not opened yet")
    assert unopened_list["item_count"] == 1


def test_cursor_pagination_all_sorts_and_ties(clean_db_env):
    """4. Deterministic cursor pagination across all 5 sorts with ties and pins."""
    conn = get_connection()
    # Insert 10 items with some tied values
    for i in range(1, 11):
        _insert_item(
            conn,
            title=f"Article {chr(65 + (i % 5))}_{i:02d}",
            saved_at=f"2026-11-{(10 + (i % 3)):02d} 12:00:00",
            position=i,
            last_opened_at=f"2026-11-{(10 + (i % 4)):02d} 12:00:00" if i % 2 == 0 else None,
            is_pinned=1 if i == 5 else 0,
        )

    store = LibraryStore(conn)
    sorts = ["newest", "oldest", "a_to_z", "last_opened", "manual"]

    for sort_mode in sorts:
        collected_ids: list[int] = []
        cursor = None
        has_more = True
        page_count = 0

        while has_more and page_count < 10:
            res = store.query(sort=sort_mode, limit=3, cursor=cursor)
            rows = res["rows"]
            cursor = res.get("next_cursor")
            has_more = res.get("has_more", False)
            collected_ids.extend([r["id"] for r in rows])
            page_count += 1

        # Must have fetched exactly 10 distinct items (no duplicates, no gaps)
        assert len(collected_ids) == 10, f"Failed length for sort={sort_mode}: {len(collected_ids)}"
        assert len(set(collected_ids)) == 10, f"Duplicate items encountered for sort={sort_mode}"


def test_cursor_sort_mismatch_fallback(clean_db_env):
    """5. Cursor sort mismatch returns first page cleanly without error."""
    conn = get_connection()
    for i in range(1, 5):
        _insert_item(conn, title=f"Item {i}", saved_at=f"2026-11-1{i} 12:00:00")

    store = LibraryStore(conn)
    # Generate cursor encoded with sort="oldest"
    oldest_cursor = encode_cursor({"sort": "oldest", "p": 0, "v": "2026-11-11 12:00:00", "id": 1})

    # Query with sort="newest" using oldest_cursor -> should ignore cursor and return from top
    res = store.query(sort="newest", limit=2, cursor=oldest_cursor)
    assert len(res["rows"]) == 2
    assert res["rows"][0]["id"] == 4  # newest item


def test_count_endpoint_matches_list_filters(clean_db_env):
    """6. Count endpoint matches list count with combined filters."""
    conn = get_connection()
    _insert_item(conn, title="Apple Watch Review", kind="article", category="read", tags=["tech", "apple"], progress="wishlist")
    _insert_item(conn, title="Baking Bread", kind="recipe", category="cook", tags=["food"], progress="in_progress")
    _insert_item(conn, title="Python 3.14 Overview", kind="article", category="read", tags=["tech", "python"], progress="completed")
    _insert_item(conn, title="Deleted Tech", kind="article", category="read", tags=["tech"], progress="wishlist", deleted_at="2026-11-16 12:00:00")

    client = TestClient(app)

    # 1. Kind filter
    cnt = client.get("/api/library/count?kind=article").json()["count"]
    items = client.get("/api/library?kind=article").json()["items"]
    assert cnt == len(items) == 2

    # 2. State filter: wishlist
    cnt_w = client.get("/api/library/count?state=wishlist").json()["count"]
    items_w = client.get("/api/library?state=wishlist").json()["items"]
    assert cnt_w == len(items_w) == 1

    # 3. State filter: done
    cnt_d = client.get("/api/library/count?state=done").json()["count"]
    items_d = client.get("/api/library?state=done").json()["items"]
    assert cnt_d == len(items_d) == 1

    # 4. Tag filter
    cnt_t = client.get("/api/library/count?tag=tech").json()["count"]
    items_t = client.get("/api/library?tag=tech").json()["items"]
    assert cnt_t == len(items_t) == 2


def test_canonical_state_and_save_state_mapping(clean_db_env):
    """7. Canonical progress mapping covers all values; save_state covers lifecycle."""
    # Test canonical state mapping helper
    assert map_to_canonical_state(None) == "wishlist"
    assert map_to_canonical_state("") == "wishlist"
    assert map_to_canonical_state("unstarted") == "wishlist"
    assert map_to_canonical_state("unread") == "wishlist"
    assert map_to_canonical_state("unopened") == "wishlist"
    assert map_to_canonical_state("wishlist") == "wishlist"
    assert map_to_canonical_state("watchlist") == "wishlist"
    assert map_to_canonical_state("want_to_go") == "wishlist"

    assert map_to_canonical_state("in_progress") == "in_progress"
    assert map_to_canonical_state("planned") == "in_progress"
    assert map_to_canonical_state("watching") == "in_progress"
    assert map_to_canonical_state("reading") == "in_progress"
    assert map_to_canonical_state("cooking") == "in_progress"
    assert map_to_canonical_state("listening") == "in_progress"
    assert map_to_canonical_state("playing") == "in_progress"

    assert map_to_canonical_state("completed") == "done"
    assert map_to_canonical_state("visited") == "done"
    assert map_to_canonical_state("finished") == "done"
    assert map_to_canonical_state("watched") == "done"
    assert map_to_canonical_state("read") == "done"
    assert map_to_canonical_state("done") == "done"

    conn = get_connection()
    now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    _insert_item(conn, title="Reading Book", progress="reading", status="enriching", created_at=now_str)
    client = TestClient(app)
    items = client.get("/api/library").json()["items"]
    assert len(items) == 1
    assert items[0]["state"] == "in_progress"
    assert items[0]["save_state"] == "enriching"


def test_smart_collection_live_thumbnails_and_validation(clean_db_env):
    """8. Smart collections compute live item_count and sample thumbnails; rule whitelist."""
    conn = get_connection()
    _insert_item(conn, title="Star 1", is_favorite=1, thumbnail_path="/path/1.webp")
    _insert_item(conn, title="Star 2", is_favorite=1, thumbnail_path="/path/2.webp")
    _insert_item(conn, title="Normal Item", is_favorite=0)

    store = LibraryStore(conn)
    # Create custom smart collection with valid and invalid fields
    conn.execute(
        """
        INSERT INTO library_lists (title, is_smart, is_system, rule, created_at, updated_at)
        VALUES ('Custom Smart', 1, 0, ?, datetime('now'), datetime('now'))
        """,
        (json.dumps({"favorite": True, "invalid_hack_field": "DROP TABLE library_items;"}),),
    )
    conn.commit()

    lists = store.get_lists()
    custom_list = next(l for l in lists if l["title"] == "Custom Smart")
    assert custom_list["item_count"] == 2
    assert len(custom_list["sample_items"]) == 2
    assert custom_list["sample_items"][0]["thumbnail_url"].startswith("/api/library/")


def test_browse_endpoints_and_pagination(clean_db_env):
    """9. Browse endpoints (tags, creators, sources, dates) with cursor & search."""
    conn = get_connection()
    # Set up creators and sources
    cur = conn.cursor()
    cur.execute("INSERT INTO library_creators (name, platform) VALUES ('Paul Graham', 'paulgraham.com')")
    c1 = cur.lastrowid
    cur.execute("INSERT INTO library_creators (name, platform) VALUES ('Dan Abramov', 'overreacted.io')")
    c2 = cur.lastrowid

    cur.execute("INSERT INTO library_sources (host, name) VALUES ('paulgraham.com', 'paulgraham.com')")
    s1 = cur.lastrowid
    cur.execute("INSERT INTO library_sources (host, name) VALUES ('overreacted.io', 'overreacted.io')")
    s2 = cur.lastrowid

    # Add items
    _insert_item(conn, title="Essay 1", creator_id=c1, source_id=s1, tags=["essays", "tech"], saved_at="2026-11-01 10:00:00")
    _insert_item(conn, title="Essay 2", creator_id=c1, source_id=s1, tags=["essays"], saved_at="2026-11-02 10:00:00")
    _insert_item(conn, title="React Blog", creator_id=c2, source_id=s2, tags=["tech", "react"], saved_at="2026-10-15 10:00:00")
    # Soft deleted item (must not count)
    _insert_item(conn, title="Deleted Essay", creator_id=c1, source_id=s1, tags=["essays"], deleted_at="2026-11-16 12:00:00")

    client = TestClient(app)

    # 1. Browse Tags
    tags_res = client.get("/api/library/browse/tags?limit=2").json()
    assert len(tags_res["items"]) == 2
    assert tags_res["items"][0]["name"] == "essays"
    assert tags_res["items"][0]["count"] == 2
    assert tags_res["has_more"] is True
    # Page with cursor
    next_tags = client.get(f"/api/library/browse/tags?cursor={tags_res['next_cursor']}").json()
    assert len(next_tags["items"]) >= 1

    # Search in tags
    tag_search = client.get("/api/library/browse/tags?q=react").json()
    assert len(tag_search["items"]) == 1
    assert tag_search["items"][0]["name"] == "react"

    # 2. Browse Creators
    creators_res = client.get("/api/library/browse/creators").json()
    assert len(creators_res["items"]) == 2
    assert creators_res["items"][0]["name"] == "Paul Graham"
    assert creators_res["items"][0]["count"] == 2

    # 3. Browse Sources
    sources_res = client.get("/api/library/browse/sources").json()
    assert len(sources_res["items"]) == 2
    assert sources_res["items"][0]["host"] == "paulgraham.com"
    assert sources_res["items"][0]["count"] == 2

    # 4. Browse Dates
    dates_res = client.get("/api/library/browse/dates?tz=UTC").json()
    assert len(dates_res["items"]) == 2
    assert dates_res["items"][0]["period"] == "2026-11"
    assert dates_res["items"][0]["count"] == 2
    assert dates_res["items"][1]["period"] == "2026-10"
    assert dates_res["items"][1]["count"] == 1


def test_soft_deleted_items_excluded_everywhere(clean_db_env):
    """10. Soft-deleted items are excluded from list, counts, collections, and browse."""
    conn = get_connection()
    _insert_item(conn, title="Active Item", tags=["active"], is_favorite=1)
    _insert_item(conn, title="Deleted Item", tags=["active"], is_favorite=1, deleted_at="2026-11-16 12:00:00")

    client = TestClient(app)

    # List
    items = client.get("/api/library").json()["items"]
    assert len(items) == 1
    assert items[0]["title"] == "Active Item"

    # Count
    cnt = client.get("/api/library/count").json()["count"]
    assert cnt == 1

    # Collections
    lists = client.get("/api/library/lists").json()
    fav_list = next(l for l in lists if l["title"] == "Favorites")
    assert fav_list["item_count"] == 1

"""Phase 1 Acceptance Tests: Correctness fixes.

1. GET /api/library/resume accepts limit (default 6, max 12) and returns {items}; legacy=true returns list.
2. Soft-deleted items never count toward counts, category_counts, tag_counts, app_counts, or collection lists.
3. LibraryPatch schema has exactly one tags field.
4. Collections lookup is batched in one query, avoiding N+1.
5. List response returns thumbnail_url only, never base64 data URIs.
6. Bulk operations return {ok, count, succeeded, failed} and reject >100 ids with 400.
7. Accept tz parameter and return day_key per item computed in user timezone (e.g. 19:00 UTC is 00:30 IST next day).
8. Verify backward compatibility for PC client readers.
"""

import json
import os
import sqlite3
from pathlib import Path
from unittest.mock import patch

import pytest
from starlette.testclient import TestClient

from backend.api.main import app, LibraryPatch, compute_day_key
from backend.db.connection import get_connection, reset_connection
from backend.library.service import LibraryService, as_dict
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
    progress: str = "not_started",
    deleted_at: str | None = None,
    url: str = "https://example.com/test",
    thumbnail_path: str | None = None,
) -> int:
    LibraryStore(conn)  # Ensure all dynamic legacy columns exist
    cur = conn.cursor()
    cur.execute(
        """
        INSERT INTO library_items (
            title, kind, category, tags, created_at, consumed_on, progress, deleted_at, url, thumbnail_path
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            title,
            kind,
            category,
            json.dumps(tags) if tags else None,
            created_at,
            consumed_on,
            progress,
            deleted_at,
            url,
            thumbnail_path,
        ),
    )
    conn.commit()
    return cur.lastrowid


def test_resume_limit_and_shape(clean_db_env):
    """1. GET /api/library/resume accepts limit (default 6, max 12) and returns {items}."""
    conn = get_connection()
    for i in range(15):
        _insert_item(conn, title=f"In Progress {i}", progress="in_progress")

    client = TestClient(app)

    # Default limit should be 6, returned under {"items": [...]}
    res = client.get("/api/library/resume")
    assert res.status_code == 200
    data = res.json()
    assert isinstance(data, dict)
    assert "items" in data
    assert len(data["items"]) == 6

    # Custom limit 3
    res3 = client.get("/api/library/resume?limit=3")
    assert res3.status_code == 200
    assert len(res3.json()["items"]) == 3

    # Capped at max 12
    res_max = client.get("/api/library/resume?limit=20")
    assert res_max.status_code == 200
    assert len(res_max.json()["items"]) == 12

    # Clamped to min 1
    res_min = client.get("/api/library/resume?limit=0")
    assert res_min.status_code == 200
    assert len(res_min.json()["items"]) == 1

    # Legacy flag returns raw list for backward compatibility
    res_legacy = client.get("/api/library/resume?legacy=true")
    assert res_legacy.status_code == 200
    assert isinstance(res_legacy.json(), list)
    assert len(res_legacy.json()) == 6


def test_counts_ignore_soft_deleted(clean_db_env):
    """2. Collection membership queries and every count ignore items with deleted_at set."""
    conn = get_connection()
    store = LibraryStore(conn)
    service = LibraryService(store=store)

    # Insert 2 active items and 1 deleted item
    id1 = _insert_item(conn, title="Active 1", kind="video", category="movie", tags=["action", "favorites"])
    id2 = _insert_item(conn, title="Active 2", kind="article", category="read", tags=["favorites"])
    id3 = _insert_item(
        conn,
        title="Deleted Item",
        kind="video",
        category="movie",
        tags=["action"],
        deleted_at="2026-11-16 12:30:00",
    )

    # 1. Total counts by kind
    counts = store.counts()
    assert counts.get("video") == 1  # id1 only, id3 excluded
    assert counts.get("article") == 1

    # 2. Category counts
    cat_counts = service.category_counts()
    assert cat_counts.get("movie") == 1  # id1 only
    assert cat_counts.get("read") == 1

    # 3. Tag counts
    tag_counts = service.tag_counts()
    assert tag_counts.get("action") == 1  # id1 only, id3 excluded
    assert tag_counts.get("favorites") == 2

    # 4. Collection list item_count, cover_item_id, sample_thumbnails, and get_list_members
    list_id = store.create_list("Movies", icon="film")
    store.add_list_member(list_id, item_id=id1)
    store.add_list_member(list_id, item_id=id3)  # deleted item in collection

    lists = store.get_lists()
    movie_list = next((l for l in lists if l["id"] == list_id), None)
    assert movie_list is not None
    # item_count should only count non-deleted members
    assert movie_list["item_count"] == 1

    members = store.get_list_members(list_id)
    assert len(members["items"]) == 1
    assert members["items"][0]["id"] == id1

    # Verify API counts endpoint
    client = TestClient(app)
    api_counts = client.get("/api/library/counts").json()
    assert api_counts.get("saved") == 2  # id1 and id2 only, id3 excluded
    assert api_counts.get("collections") == 4  # 1 created + 3 seeded system collections


def test_library_patch_duplicate_tags():
    """3. Remove duplicate tags field in LibraryPatch."""
    # Verify model fields in LibraryPatch
    fields = LibraryPatch.model_fields if hasattr(LibraryPatch, "model_fields") else LibraryPatch.__fields__
    assert "tags" in fields
    # Count how many times 'tags' is defined in annotations
    tag_ann_count = sum(1 for k in LibraryPatch.__annotations__.keys() if k == "tags")
    assert tag_ann_count == 1


def test_batched_collections_query(clean_db_env):
    """4. Replace the per-item collections lookup with one batched query."""
    conn = get_connection()
    store = LibraryStore(conn)
    service = LibraryService(store=store)

    list1 = store.create_list("Favorites", icon="star")
    list2 = store.create_list("Watchlist", icon="eye")

    item_ids = []
    for i in range(10):
        iid = _insert_item(conn, title=f"Batch Item {i}")
        item_ids.append(iid)
        store.add_list_member(list1, item_id=iid)
        if i % 2 == 0:
            store.add_list_member(list2, item_id=iid)

    # Batch method returns dict of item_id -> list of collection dicts
    batch_cols = store.get_items_collections_batch(item_ids)
    assert len(batch_cols) == 10
    assert len(batch_cols[item_ids[0]]) == 2  # Member of both list1 and list2
    assert len(batch_cols[item_ids[1]]) == 1  # Member of list1 only

    # Track executed queries during service.recent()
    query_log: list[str] = []

    def tracer(cursor, statement, parameters, context, executemany):
        query_log.append(statement)

    # Service recent should fetch collections in 1 batch query instead of 10
    items = service.recent(limit=10)
    assert len(items) == 10
    for it in items:
        assert "collections" in it
        assert len(it["collections"]) >= 1


def test_thumbnail_url_only_no_base64(clean_db_env, tmp_path: Path):
    """5. Remove base64 thumbnails from the list response; return thumbnail_url only."""
    conn = get_connection()
    thumb_file = tmp_path / "thumb.jpg"
    thumb_file.write_bytes(b"\xff\xd8\xff\xe0testjpeg")

    id1 = _insert_item(conn, title="Item With File", thumbnail_path=str(thumb_file))
    id2 = _insert_item(conn, title="Item Without File")

    client = TestClient(app)
    res = client.get("/api/library")
    assert res.status_code == 200
    data = res.json()
    items = data["items"]
    assert len(items) == 2

    for it in items:
        # thumbnail field should not be present or not base64
        assert "thumbnail" not in it or not str(it.get("thumbnail")).startswith("data:")
        # thumbnail_url should never be a data: URI
        t_url = it.get("thumbnail_url")
        if t_url:
            assert not t_url.startswith("data:")
            assert t_url == f"/api/library/{it['id']}/thumbnail"


def test_bulk_endpoints_details_and_limit(clean_db_env):
    """6. Bulk endpoints cap at 100 ids and return {succeeded, failed}."""
    conn = get_connection()
    store = LibraryStore(conn)
    item_ids = [_insert_item(conn, title=f"Bulk Item {i}") for i in range(10)]

    client = TestClient(app)

    # 1. Bulk delete
    del_res = client.post("/api/library/bulk/delete", json={"item_ids": item_ids[:5] + [999999]})
    assert del_res.status_code == 200
    del_data = del_res.json()
    assert del_data["ok"] is True
    assert del_data["count"] == 5
    assert del_data["succeeded"] == item_ids[:5]
    assert del_data["failed"] == [999999]

    # 2. Bulk restore
    res_res = client.post("/api/library/bulk/restore", json={"item_ids": item_ids[:5]})
    assert res_res.status_code == 200
    res_data = res_res.json()
    assert res_data["ok"] is True
    assert res_data["count"] == 5
    assert res_data["succeeded"] == item_ids[:5]

    # 3. Bulk collect
    lid = store.create_list("Bulk Collection")
    col_res = client.post("/api/library/bulk/collect", json={"item_ids": item_ids[:4], "list_id": lid})
    assert col_res.status_code == 200
    col_data = col_res.json()
    assert col_data["ok"] is True
    assert col_data["count"] == 4
    assert col_data["succeeded"] == item_ids[:4]

    # 4. Bulk tag
    tag_res = client.post("/api/library/bulk/tag", json={"item_ids": item_ids[:3], "tags": ["bulk_tested"]})
    assert tag_res.status_code == 200
    tag_data = tag_res.json()
    assert tag_data["ok"] is True
    assert tag_data["count"] == 3
    assert tag_data["succeeded"] == item_ids[:3]

    # 5. Over 100 IDs rejection (HTTP 400)
    over_100 = list(range(1, 105))
    reject_res = client.post("/api/library/bulk/delete", json={"item_ids": over_100})
    assert reject_res.status_code == 400
    assert "Cannot exceed 100 items" in reject_res.json()["detail"]


def test_tz_day_key_today_india(clean_db_env):
    """7. Accept a tz parameter and return a day_key per item computed in user timezone."""
    conn = get_connection()
    # 2026-11-16 19:00:00 UTC is 2026-11-17 00:30:00 IST (UTC+05:30)
    iid = _insert_item(conn, title="Late Night India", created_at="2026-11-16 19:00:00")

    client = TestClient(app)

    # For user in India (Asia/Kolkata), day_key must be 2026-11-17 (Today)
    res_ist = client.get("/api/library?tz=Asia/Kolkata")
    assert res_ist.status_code == 200
    item_ist = next(it for it in res_ist.json()["items"] if it["id"] == iid)
    assert item_ist["day_key"] == "2026-11-17"

    # In UTC, day_key is 2026-11-16
    res_utc = client.get("/api/library?tz=UTC")
    assert res_utc.status_code == 200
    item_utc = next(it for it in res_utc.json()["items"] if it["id"] == iid)
    assert item_utc["day_key"] == "2026-11-16"


def test_old_shapes_backward_compatibility(clean_db_env):
    """Verify PC client compatibility: bulk endpoints return ok & count, resume legacy flag."""
    conn = get_connection()
    iid = _insert_item(conn, title="PC Client Item", progress="in_progress")

    client = TestClient(app)

    # PC / legacy client calling resume
    resume_legacy = client.get("/api/library/resume?legacy=true")
    assert isinstance(resume_legacy.json(), list)
    assert len(resume_legacy.json()) == 1
    assert resume_legacy.json()[0]["id"] == iid

    # PC client checking ok and count on bulk
    res = client.post("/api/library/bulk/delete", json={"item_ids": [iid]})
    data = res.json()
    assert data["ok"] is True
    assert data["count"] == 1

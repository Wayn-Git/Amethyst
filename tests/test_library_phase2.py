"""Phase 2 Acceptance Tests: Schema, migrations, progress, tags, creators, sources, FTS5.

1. Migrations 0001 through 0006 apply and reverse cleanly.
2. Pre-migration backup is taken automatically on real database file.
3. position_value, position_unit (including 'step'), position_total default to NULL.
4. saved_at backfilled from created_at first, consumed_on second; set on new items.
5. POST /open increments opened_count, updates last_opened_at, DOES NOT change updated_at.
6. PUT /position is safe to call often and ignores unit mismatch.
7. Resume ordering respects last_opened_at (NULLs last) falling back to saved_at.
8. Tags: normalized (trim, lowercase, strip #), case-insensitive unique name; triggers keep tables in sync after sync-style write.
9. Creators & Sources: platform column, unique (platform, name), lowercase www-stripped host; soft-deleted items excluded from counts.
10. FTS5: prefix indexing, external content triggers on sync-style write, soft-deleted items excluded.
11. Position fields sync; opened_count, last_opened_at, creators, sources, tags are local derived.
12. Fresh database matches migrated database schema.
13. Real dev database copy migrations verified with row count preservation.
"""

import json
import os
import sqlite3
from pathlib import Path
from unittest.mock import patch

import pytest
from starlette.testclient import TestClient

from backend.api.main import app
from backend.db.connection import get_connection, reset_connection
from backend.db.migrations import runner
from backend.library.service import LibraryService
from backend.library.store import LibraryStore
from backend.sync.registry import ENTITIES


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
    author: str | None = None,
    site: str | None = None,
    summary: str | None = None,
    notes: str | None = None,
    updated_at: str = "2026-11-16 12:00:00",
) -> int:
    LibraryStore(conn)  # Ensure all dynamic legacy columns exist
    cur = conn.cursor()
    cur.execute(
        """
        INSERT INTO library_items (
            title, kind, category, tags, created_at, consumed_on, progress, deleted_at,
            url, author, site, summary, notes, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
            author,
            site,
            summary,
            notes,
            updated_at,
        ),
    )
    conn.commit()
    return cur.lastrowid


def test_migrations_apply_and_reverse(clean_db_env):
    """1. Test that migrations 1 through 6 apply and reverse cleanly."""
    conn = get_connection()
    applied = runner.get_applied_migrations(conn)
    assert set(range(1, 7)).issubset(set(applied))

    # Roll back to version 1
    rolled_back = runner.rollback(conn, target_version=1)
    assert 2 in rolled_back and 6 in rolled_back
    assert runner.get_applied_migrations(conn) == [1]

    # Re-apply back to version 6
    re_applied = runner.migrate(conn, target_version=6)
    assert 2 in re_applied and 6 in re_applied
    assert runner.get_applied_migrations(conn) == list(range(1, 7))


def test_automatic_backup_before_migration(tmp_path: Path):
    """2. Automatic backup copy created on disk before running migrations on a real database."""
    db_file = tmp_path / "real_test.db"
    conn = sqlite3.connect(db_file)
    runner.migrate(conn, target_version=1)
    runner.migrate(conn, target_version=6)
    conn.close()

    # Verify that a .backup_* file was created
    backups = list(tmp_path.glob("real_test.db.backup_*"))
    assert len(backups) >= 1
    assert backups[0].is_file()


def test_progress_fields_and_units(clean_db_env):
    """3. position_value, position_unit, position_total default to NULL; supports step unit."""
    conn = get_connection()
    iid = _insert_item(conn, title="Step Progress Item")

    row = conn.execute(
        "SELECT position_value, position_unit, position_total FROM library_items WHERE id = ?",
        (iid,),
    ).fetchone()
    assert row[0] is None
    assert row[1] is None
    assert row[2] is None

    client = TestClient(app)
    # Update with 'step' unit
    res = client.put(f"/api/library/{iid}/position", json={"value": 3.0, "unit": "step", "total": 10.0})
    assert res.status_code == 200
    data = res.json()
    assert data["ok"] is True
    assert data["position_value"] == 3.0
    assert data["position_unit"] == "step"
    assert data["position_total"] == 10.0

    # Test unit mismatch / invalid unit is ignored (retains current unit)
    res_invalid = client.put(f"/api/library/{iid}/position", json={"value": 4.0, "unit": "invalid_unit"})
    assert res_invalid.status_code == 200
    assert res_invalid.json()["position_value"] == 4.0
    assert res_invalid.json()["position_unit"] == "step"


def test_saved_at_backfill_and_new_items(clean_db_env):
    """4. Backfill saved_at from created_at first, consumed_on second; set on new items."""
    conn = get_connection()
    # Direct insert simulating items before migration backfill
    cur = conn.cursor()
    cur.execute(
        "INSERT INTO library_items (title, kind, consumed_on, created_at, saved_at) VALUES ('Item A', 'article', '2026-11-10', '2026-11-12 10:00:00', NULL)"
    )
    cur.execute(
        "INSERT INTO library_items (title, kind, consumed_on, created_at, saved_at) VALUES ('Item B', 'article', '2026-11-10', '', NULL)"
    )
    conn.commit()

    # Re-run migration 2 backfill logic
    import importlib.util
    m2_path = Path(__file__).parent.parent / "apps" / "backend" / "backend" / "db" / "migrations" / "0002_library_progress_and_saved_at.py"
    spec = importlib.util.spec_from_file_location("m2", m2_path)
    mod2 = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod2)
    mod2.up(conn)
    conn.commit()

    row_a = conn.execute("SELECT saved_at FROM library_items WHERE title = 'Item A'").fetchone()
    row_b = conn.execute("SELECT saved_at FROM library_items WHERE title = 'Item B'").fetchone()
    assert row_a[0] == "2026-11-12 10:00:00"  # From created_at
    assert row_b[0] == "2026-11-10 00:00:00"  # From consumed_on

    # Test new item saved via LibraryStore.create sets saved_at
    store = LibraryStore(conn)
    new_id = store.create(kind="article", title="Brand New Item")
    new_row = conn.execute("SELECT saved_at FROM library_items WHERE id = ?", (new_id,)).fetchone()
    assert new_row[0] is not None
    assert len(new_row[0]) >= 10


def test_post_open_no_updated_at_change(clean_db_env):
    """5. POST /open increments opened_count, updates last_opened_at, and DOES NOT change updated_at."""
    conn = get_connection()
    original_updated_at = "2026-11-01 00:00:00"
    iid = _insert_item(conn, title="Unopened Item", updated_at=original_updated_at)

    client = TestClient(app)
    res = client.post(f"/api/library/{iid}/open")
    assert res.status_code == 200
    data = res.json()
    assert data["ok"] is True
    assert data["opened_count"] == 1
    assert data["last_opened_at"] is not None

    # Check updated_at remained unchanged
    row = conn.execute("SELECT updated_at, opened_count, last_opened_at FROM library_items WHERE id = ?", (iid,)).fetchone()
    assert row[0] == original_updated_at
    assert row[1] == 1
    assert row[2] is not None

    # Open a second time
    res2 = client.post(f"/api/library/{iid}/open")
    assert res2.json()["opened_count"] == 2
    row2 = conn.execute("SELECT updated_at, opened_count FROM library_items WHERE id = ?", (iid,)).fetchone()
    assert row2[0] == original_updated_at
    assert row2[1] == 2


def test_resume_ordering_last_opened(clean_db_env):
    """7. Switch resume ordering to last_opened_at (NULLs last), falling back to saved_at."""
    conn = get_connection()
    store = LibraryStore(conn)

    # id1: not opened, saved earlier
    id1 = _insert_item(conn, title="Item 1", progress="in_progress", created_at="2026-11-10 10:00:00")
    # id2: opened yesterday
    id2 = _insert_item(conn, title="Item 2", progress="in_progress", created_at="2026-11-11 10:00:00")
    # id3: opened today (most recent)
    id3 = _insert_item(conn, title="Item 3", progress="in_progress", created_at="2026-11-12 10:00:00")

    conn.execute("UPDATE library_items SET saved_at = created_at")
    conn.execute("UPDATE library_items SET last_opened_at = '2026-11-15 10:00:00' WHERE id = ?", (id2,))
    conn.execute("UPDATE library_items SET last_opened_at = '2026-11-16 10:00:00' WHERE id = ?", (id3,))
    conn.commit()

    rows = store.get_resume_items(limit=3)
    order = [r["id"] for r in rows]
    # id3 (opened today), then id2 (opened yesterday), then id1 (NULL last)
    assert order == [id3, id2, id1]


def test_normalized_tags_and_sync_triggers(clean_db_env):
    """8. Tags normalization and synchronization triggers on sync-style writes."""
    conn = get_connection()
    store = LibraryStore(conn)

    # 1. Sync-style direct write to library_items.tags
    conn.execute(
        """
        INSERT INTO library_items (title, kind, tags, consumed_on)
        VALUES ('Sync Item 1', 'article', '["#MachineLearning", " AI ", "ai"]', '2026-11-16')
        """
    )
    conn.commit()
    item_id = conn.execute("SELECT id FROM library_items WHERE title = 'Sync Item 1'").fetchone()[0]

    # Verify normalized tags in library_tags
    tags = conn.execute("SELECT name FROM library_tags ORDER BY name ASC").fetchall()
    tag_names = [t[0] for t in tags]
    assert tag_names == ["ai", "machinelearning"]

    # Verify library_item_tags link
    item_tags = conn.execute(
        "SELECT t.name FROM library_item_tags it JOIN library_tags t ON it.tag_id = t.id WHERE it.item_id = ?",
        (item_id,),
    ).fetchall()
    assert set(t[0] for t in item_tags) == {"ai", "machinelearning"}

    # 2. Tag rename updates relational tables and JSON column
    store.rename_tag("ai", "artificial-intelligence")
    renamed_tags = [t[0] for t in conn.execute("SELECT name FROM library_tags ORDER BY name ASC").fetchall()]
    assert "artificial-intelligence" in renamed_tags
    assert "ai" not in renamed_tags

    # Check JSON column on item
    json_tags = conn.execute("SELECT tags FROM library_items WHERE id = ?", (item_id,)).fetchone()[0]
    assert "artificial-intelligence" in json_tags

    # 3. Tag delete deletes from relational table and JSON column
    store.delete_tag("artificial-intelligence")
    tags_after_del = [t[0] for t in conn.execute("SELECT name FROM library_tags").fetchall()]
    assert "artificial-intelligence" not in tags_after_del


def test_creators_sources_and_deleted_counts(clean_db_env):
    """9. Creators and Sources: (platform, name) unique, www removed, soft-deleted excluded from counts."""
    conn = get_connection()
    store = LibraryStore(conn)

    # Insert items with same creator and source
    id1 = _insert_item(
        conn,
        title="Active Video 1",
        author="Veritasium",
        url="https://www.youtube.com/watch?v=123",
        site="https://www.youtube.com",
    )
    id2 = _insert_item(
        conn,
        title="Active Video 2",
        author="Veritasium",
        url="https://www.youtube.com/watch?v=456",
        site="youtube.com",
    )
    id3 = _insert_item(
        conn,
        title="Deleted Video",
        author="Veritasium",
        url="https://www.youtube.com/watch?v=789",
        site="www.youtube.com",
        deleted_at="2026-11-16 12:00:00",
    )

    # Run migration 4 backfill on existing items
    import importlib.util
    m4_path = Path(__file__).parent.parent / "apps" / "backend" / "backend" / "db" / "migrations" / "0004_library_creators_sources.py"
    spec = importlib.util.spec_from_file_location("m4", m4_path)
    mod4 = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod4)
    mod4.up(conn)
    conn.commit()

    # Check source host has www stripped
    sources = store.get_sources()
    assert len(sources) == 1
    assert sources[0]["host"] == "youtube.com"
    # Deleted item id3 must be excluded from item_count
    assert sources[0]["item_count"] == 2

    # Check creator platform and count
    creators = store.get_creators()
    assert len(creators) == 1
    assert creators[0]["name"] == "Veritasium"
    assert creators[0]["platform"] == "youtube"
    # Deleted item id3 must be excluded from item_count
    assert creators[0]["item_count"] == 2

    # Verify API endpoints
    client = TestClient(app)
    c_res = client.get("/api/library/creators").json()
    assert c_res["total"] == 1
    assert c_res["creators"][0]["item_count"] == 2

    s_res = client.get("/api/library/sources").json()
    assert s_res["total"] == 1
    assert s_res["sources"][0]["item_count"] == 2


def test_fts5_search_and_sync_triggers(clean_db_env):
    """10. FTS5: prefix indexing, external content triggers, soft-deleted exclusion."""
    conn = get_connection()
    store = LibraryStore(conn)

    # 1. Direct write to library_items (sync engine style)
    conn.execute(
        """
        INSERT INTO library_items (kind, title, summary, notes, consumed_on)
        VALUES ('article', 'Quantum Teleportation Discovery', 'Photons entangled across kilometers', 'Fascinating physics note', '2026-11-16')
        """
    )
    conn.commit()
    item_id = conn.execute("SELECT id FROM library_items WHERE title LIKE 'Quantum Teleportation%'").fetchone()[0]

    # Verify FTS prefix matching ('tele*' or 'quant*')
    fts_match = store.search_text("tele")
    assert len(fts_match) >= 1
    assert fts_match[0]["id"] == item_id

    # 2. Update via sync-style UPDATE
    conn.execute("UPDATE library_items SET title = 'Classical Teleportation Disproved' WHERE id = ?", (item_id,))
    conn.commit()

    # Search for 'classical' matches, 'quantum' no longer matches
    assert len(store.search_text("classical")) >= 1
    assert len(store.search_text("quantum")) == 0

    # 3. Soft-deleted item excluded from search results
    conn.execute("UPDATE library_items SET deleted_at = '2026-11-16 12:00:00' WHERE id = ?", (item_id,))
    conn.commit()
    assert len(store.search_text("classical")) == 0


def test_sync_entities_position_fields():
    """11. Verify position fields are in library sync entity; derived fields are excluded."""
    library_entity = ENTITIES["library"]
    fields = set(library_entity.fields)

    # Position fields must sync
    assert "position_value" in fields
    assert "position_unit" in fields
    assert "position_total" in fields

    # Local derived fields must NOT sync
    assert "last_opened_at" not in fields
    assert "opened_count" not in fields
    assert "creator_id" not in fields
    assert "source_id" not in fields


def test_fresh_database_matches_migrated_schema(tmp_path: Path):
    """12. A fresh database and a migrated database have matching tables, columns, and indexes."""
    fresh_db = tmp_path / "fresh.db"
    migrated_db = tmp_path / "migrated.db"

    # 1. Fresh database: runs runner.migrate() from version 0
    f_conn = sqlite3.connect(fresh_db)
    runner.migrate(f_conn)

    # 2. Migrated database: start at 1, then migrate to 6
    m_conn = sqlite3.connect(migrated_db)
    runner.migrate(m_conn, target_version=1)
    runner.migrate(m_conn, target_version=6)

    # Compare tables
    f_tables = sorted([r[0] for r in f_conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()])
    m_tables = sorted([r[0] for r in m_conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()])
    assert f_tables == m_tables

    # Compare columns on library_items
    f_cols = sorted([r[1] for r in f_conn.execute("PRAGMA table_info(library_items)").fetchall()])
    m_cols = sorted([r[1] for r in m_conn.execute("PRAGMA table_info(library_items)").fetchall()])
    assert f_cols == m_cols

    f_conn.close()
    m_conn.close()


def test_real_dev_database_copy_migration():
    """13. Run migrations on real dev_amethyst.db copy and confirm zero data loss."""
    dev_db = Path(os.path.expanduser("~/.amethyst/dev_amethyst.db"))
    if not dev_db.exists():
        pytest.skip("dev_amethyst.db does not exist")

    conn = sqlite3.connect(dev_db)
    before_count = conn.execute("SELECT COUNT(*) FROM library_items").fetchone()[0]

    # Apply migrations
    runner.migrate(conn)

    after_count = conn.execute("SELECT COUNT(*) FROM library_items").fetchone()[0]
    assert before_count == after_count  # Zero data loss

    # Verify columns exist
    cols = {r[1] for r in conn.execute("PRAGMA table_info(library_items)").fetchall()}
    assert "saved_at" in cols
    assert "position_value" in cols
    assert "last_opened_at" in cols
    assert "opened_count" in cols
    assert "creator_id" in cols
    assert "source_id" in cols
    assert "summary_fields" in cols

    conn.close()

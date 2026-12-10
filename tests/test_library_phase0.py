"""Phase 0 Acceptance Tests: Migration runner, dev database copy, provider settings, and feature flags."""

import os
import sqlite3
import subprocess
from pathlib import Path
from unittest.mock import patch

import pytest
from starlette.testclient import TestClient

from backend.api.main import app
from backend.config import (
    KNOWN_LIBRARY_PROVIDERS,
    LIBRARY_FEATURE_FLAGS,
    get_library_provider_raw_key,
    is_library_feature_enabled,
    is_library_provider_enabled,
    load_library_feature_flags,
    load_library_provider_settings,
    mask_secret,
    save_library_provider_settings,
    set_library_feature_flag,
)
from backend.db.connection import get_connection, reset_connection
from backend.db.migrations import runner
from backend.db.migrations.runner import Migration


@pytest.fixture(autouse=True)
def clean_db_env(tmp_path: Path):
    """Isolate database for each test in a temporary directory."""
    db_file = tmp_path / "test_amethyst.db"
    with patch.dict(os.environ, {"AMETHYST_DB_PATH": str(db_file), "AMETHYST_HOME": str(tmp_path)}):
        reset_connection()
        yield db_file
        reset_connection()


def test_dev_db_refresh_script(tmp_path: Path):
    """Verify refresh-dev-db.sh safely copies live DB to dev DB copy."""
    src_db = tmp_path / "live.db"
    dest_db = tmp_path / "dev.db"

    # Create dummy source database with WAL mode and sample rows
    conn = sqlite3.connect(src_db)
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("CREATE TABLE library_items (id INTEGER PRIMARY KEY, title TEXT)")
    conn.execute("INSERT INTO library_items (title) VALUES ('Test Item 1'), ('Test Item 2')")
    conn.commit()
    conn.close()

    script_path = Path(__file__).parent.parent / "scripts" / "refresh-dev-db.sh"
    res = subprocess.run(
        [str(script_path), str(src_db), str(dest_db)],
        capture_output=True,
        text=True,
        check=True,
    )
    assert "Backup complete" in res.stdout
    assert dest_db.exists()

    # Verify rows in copied dev database
    dconn = sqlite3.connect(dest_db)
    rows = dconn.execute("SELECT title FROM library_items ORDER BY id ASC").fetchall()
    assert [r[0] for r in rows] == ["Test Item 1", "Test Item 2"]
    dconn.close()


def test_versioned_migration_runner_baseline(clean_db_env):
    """Verify connection initialization applies Migration 1 and records it in schema_migrations."""
    conn = get_connection()
    applied = runner.get_applied_migrations(conn)
    assert 1 in applied

    # Verify schema_migrations table structure and record
    row = conn.execute("SELECT version, name FROM schema_migrations WHERE version = 1").fetchone()
    assert row is not None
    assert row[0] == 1
    assert "0001_initial_schema" in row[1]


def test_migration_apply_and_reverse_on_dev_copy(clean_db_env):
    """Verify that migrations can be applied forward and rolled back cleanly."""
    conn = get_connection()

    # Define a reversible test migration (version 9999)
    def up(c: sqlite3.Connection):
        c.execute("CREATE TABLE _test_phase0_table (id INTEGER PRIMARY KEY, note TEXT)")
        c.execute("INSERT INTO _test_phase0_table (note) VALUES ('phase0_success')")

    def down(c: sqlite3.Connection):
        c.execute("DROP TABLE IF EXISTS _test_phase0_table")

    test_migration = Migration(
        version=9999,
        name="9999_test_migration",
        up=up,
        down=down,
        checksum="testsum",
    )

    # 1. Apply forward
    runner.apply_migration(conn, test_migration)
    assert 9999 in runner.get_applied_migrations(conn)
    row = conn.execute("SELECT note FROM _test_phase0_table").fetchone()
    assert row[0] == "phase0_success"

    # 2. Reverse (rollback)
    runner.rollback_migration(conn, test_migration)
    assert 9999 not in runner.get_applied_migrations(conn)

    # Verify table was cleanly removed and baseline remains intact
    tables = [
        r[0]
        for r in conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='_test_phase0_table'"
        ).fetchall()
    ]
    assert len(tables) == 0

    # Migration 1 remains applied
    assert 1 in runner.get_applied_migrations(conn)


def test_provider_settings_and_privacy_switches(clean_db_env):
    """Verify provider keys storage, masking, and privacy toggle switches."""
    settings = load_library_provider_settings()
    assert "tmdb" in settings
    assert "geocoding" in settings
    assert settings["geocoding"]["enabled"] is False  # geocoding default opt-in is off
    assert settings["tmdb"]["enabled"] is True

    # Save TMDB key
    save_library_provider_settings("tmdb", api_key="test_tmdb_key_12345", enabled=True)
    raw_key, _ = get_library_provider_raw_key("tmdb")
    assert raw_key == "test_tmdb_key_12345"
    assert is_library_provider_enabled("tmdb") is True

    # Check masking
    refreshed = load_library_provider_settings()
    assert refreshed["tmdb"]["has_key"] is True
    assert refreshed["tmdb"]["api_key_masked"] == mask_secret("test_tmdb_key_12345")
    assert refreshed["tmdb"]["api_key_masked"].endswith("2345")

    # Masked string should not overwrite original key
    save_library_provider_settings("tmdb", api_key=refreshed["tmdb"]["api_key_masked"])
    raw_key2, _ = get_library_provider_raw_key("tmdb")
    assert raw_key2 == "test_tmdb_key_12345"

    # Toggle privacy switch
    save_library_provider_settings("geocoding", enabled=True)
    assert is_library_provider_enabled("geocoding") is True

    save_library_provider_settings("tmdb", enabled=False)
    assert is_library_provider_enabled("tmdb") is False


def test_feature_flags_isolated(clean_db_env):
    """Verify feature flags default to False and toggle independently."""
    flags = load_library_feature_flags()
    for name, val in LIBRARY_FEATURE_FLAGS.items():
        assert flags[name] is False
        assert is_library_feature_enabled(name) is False

    # Toggle one flag
    set_library_feature_flag("phase1_resume_limits", True)
    assert is_library_feature_enabled("phase1_resume_limits") is True
    assert is_library_feature_enabled("phase2_schema") is False

    set_library_feature_flag("phase1_resume_limits", False)
    assert is_library_feature_enabled("phase1_resume_limits") is False


def test_api_endpoints_provider_settings_and_flags(clean_db_env):
    """Verify REST endpoints for provider settings and feature flags."""
    from backend.security.remote_access import capability

    assert capability("/api/library/settings/providers", "GET") == "library"
    assert capability("/api/library/settings/providers", "PUT") == "library"
    assert capability("/api/library/settings/flags", "GET") == "library"
    assert capability("/api/library/settings/flags", "PUT") == "library"

    client = TestClient(app)

    # 1. GET /api/library/settings/providers
    resp = client.get("/api/library/settings/providers")
    assert resp.status_code == 200
    data = resp.json()
    assert "providers" in data
    assert "tmdb" in data["providers"]

    # 2. PUT /api/library/settings/providers
    put_resp = client.put(
        "/api/library/settings/providers",
        json={"slug": "rawg", "api_key": "rawg_secret_key_9999", "enabled": True},
    )
    assert put_resp.status_code == 200
    rawg_data = put_resp.json()["providers"]["rawg"]
    assert rawg_data["has_key"] is True
    assert rawg_data["api_key_masked"] == mask_secret("rawg_secret_key_9999")
    assert rawg_data["api_key_masked"].endswith("9999")

    # 3. GET /api/library/settings/flags
    flags_resp = client.get("/api/library/settings/flags")
    assert flags_resp.status_code == 200
    assert flags_resp.json()["flags"]["phase3_smart_collections"] is False

    # 4. PUT /api/library/settings/flags
    put_flags = client.put(
        "/api/library/settings/flags",
        json={"flag": "phase3_smart_collections", "enabled": True},
    )
    assert put_flags.status_code == 200
    assert put_flags.json()["flags"]["phase3_smart_collections"] is True

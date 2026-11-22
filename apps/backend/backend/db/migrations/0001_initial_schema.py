"""Migration 0001: Initial schema and baseline column synchronization.

Applies the base schema from schema.sql and dashboard/schema.sql,
brings any older pre-existing database columns up to date, and applies baseline repairs.
"""

from __future__ import annotations

import logging
import sqlite3
from pathlib import Path

log = logging.getLogger(__name__)

SCHEMA_PATH = Path(__file__).parent.parent / "schema.sql"
DASHBOARD_SCHEMA_PATH = Path(__file__).parent.parent.parent / "dashboard" / "schema.sql"

LEGACY_TABLES = ("integrations", "integration_state")
RETIRED_COLUMNS: tuple[tuple[str, str, tuple[str, ...]], ...] = (
    ("tasks", "my_day_on", ("idx_tasks_my_day",)),
)
_TASK_TIME_COLUMNS = ("due_at", "scheduled_at", "reminder_at", "reminded_at")
PLACEHOLDER_MODELS = ("default", "", "null", "undefined", "none")


def _add_missing_columns(conn: sqlite3.Connection) -> None:
    """Bring an older database up to current shape before applying schema."""
    existing = {
        row[0]
        for row in conn.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
        )
    }
    if not existing:
        return

    reference = sqlite3.connect(":memory:")
    try:
        reference.executescript(SCHEMA_PATH.read_text(encoding="utf-8"))
        if DASHBOARD_SCHEMA_PATH.exists():
            reference.executescript(DASHBOARD_SCHEMA_PATH.read_text(encoding="utf-8"))
        for table in existing:
            wanted = list(reference.execute(f"PRAGMA table_info({table})"))
            if not wanted:
                continue
            have = {row[1] for row in conn.execute(f"PRAGMA table_info({table})")}
            for _, name, column_type, not_null, default, _pk in wanted:
                if name in have:
                    continue
                clause = f"ALTER TABLE {table} ADD COLUMN {name} {column_type}"
                if default is not None:
                    clause += f" DEFAULT {default}"
                elif not_null:
                    log.error(
                        "cannot add required column %s.%s to an existing database; needs manual migration",
                        table,
                        name,
                    )
                    continue
                try:
                    conn.execute(clause)
                    log.info("added missing column %s.%s", table, name)
                except sqlite3.OperationalError as exc:
                    log.error("could not add column %s.%s: %s", table, name, exc)
    finally:
        reference.close()


def _backfill_task_uuids(conn: sqlite3.Connection) -> None:
    import uuid as _uuid

    try:
        rows = conn.execute("SELECT id FROM tasks WHERE uuid IS NULL").fetchall()
        for (r_id,) in rows:
            conn.execute("UPDATE tasks SET uuid = ? WHERE id = ?", (str(_uuid.uuid4()), r_id))
    except sqlite3.OperationalError:
        pass
    try:
        rows = conn.execute("SELECT id FROM task_lists WHERE uuid IS NULL").fetchall()
        for (r_id,) in rows:
            conn.execute("UPDATE task_lists SET uuid = ? WHERE id = ?", (str(_uuid.uuid4()), r_id))
    except sqlite3.OperationalError:
        pass


def _drop_retired_columns(conn: sqlite3.Connection) -> None:
    for table, column, indexes in RETIRED_COLUMNS:
        try:
            have = {row[1] for row in conn.execute(f"PRAGMA table_info({table})")}
        except sqlite3.OperationalError:
            continue
        if column not in have:
            continue
        for index in indexes:
            conn.execute(f"DROP INDEX IF EXISTS {index}")
        try:
            conn.execute(f"ALTER TABLE {table} DROP COLUMN {column}")
            log.info("dropped retired column %s.%s", table, column)
        except sqlite3.OperationalError as exc:
            log.error("could not drop retired column %s.%s: %s", table, column, exc)


def _repair_placeholder_models(conn: sqlite3.Connection) -> None:
    try:
        rows = conn.execute(
            "SELECT id, provider FROM conversations WHERE model IS NULL OR lower(model) IN"
            f" ({','.join('?' * len(PLACEHOLDER_MODELS))})",
            PLACEHOLDER_MODELS,
        ).fetchall()
    except sqlite3.OperationalError:
        return
    if not rows:
        return

    try:
        from backend.config import load_providers

        defaults = {
            name: config.default_model
            for name, config in load_providers().items()
            if config.default_model
        }
    except Exception as exc:
        log.debug("could not read provider defaults to repair conversations: %s", exc)
        return

    for conversation_id, provider in rows:
        model = defaults.get(provider)
        if not model:
            continue
        conn.execute(
            "UPDATE conversations SET model = ?, updated_at = datetime('now') WHERE id = ?",
            (model, conversation_id),
        )


def _normalise_task_timestamps(conn: sqlite3.Connection) -> None:
    try:
        clauses = ", ".join(
            f"{c} = substr({c}, 1, 10) || ' ' || substr({c}, 12)" for c in _TASK_TIME_COLUMNS
        )
        where = " OR ".join(f"{c} LIKE '____-__-__T%'" for c in _TASK_TIME_COLUMNS)
        conn.execute(f"UPDATE tasks SET {clauses} WHERE {where}")
    except sqlite3.OperationalError:
        return


def _drop_empty_legacy_tables(conn: sqlite3.Connection) -> None:
    for table in LEGACY_TABLES:
        try:
            rows = conn.execute(f"SELECT count(*) FROM {table}").fetchone()[0]
        except sqlite3.OperationalError:
            continue
        if rows:
            continue
        try:
            conn.execute(f"DROP TABLE {table}")
        except sqlite3.OperationalError:
            pass


def _adopt_existing_automation_runs(conn: sqlite3.Connection) -> None:
    try:
        rows = conn.execute(
            "SELECT id, name FROM automations WHERE name IS NOT NULL AND name != ''"
        ).fetchall()
    except sqlite3.OperationalError:
        return

    for automation_id, name in rows:
        conn.execute(
            "UPDATE conversations SET automation_id = ?"
            " WHERE automation_id IS NULL AND title = ?",
            (str(automation_id), f"{name} · automation"),
        )


def up(conn: sqlite3.Connection) -> None:
    """Apply baseline schema, column checks, and data initializations."""
    _add_missing_columns(conn)
    if SCHEMA_PATH.exists():
        conn.executescript(SCHEMA_PATH.read_text(encoding="utf-8"))
    if DASHBOARD_SCHEMA_PATH.exists():
        conn.executescript(DASHBOARD_SCHEMA_PATH.read_text(encoding="utf-8"))

    _adopt_existing_automation_runs(conn)
    _drop_empty_legacy_tables(conn)
    _drop_retired_columns(conn)
    _normalise_task_timestamps(conn)
    _repair_placeholder_models(conn)
    _backfill_task_uuids(conn)


def down(conn: sqlite3.Connection) -> None:
    """Reverse initial schema by dropping non-internal tables."""
    cursor = conn.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name != 'schema_migrations'"
    )
    tables = [row[0] for row in cursor.fetchall()]
    for t in tables:
        conn.execute(f"DROP TABLE IF EXISTS {t}")


"""Versioned database migration runner for Amethyst.

Replaces ad-hoc ALTER TABLE startup logic with ordered, tracked migrations.
Applied migrations are recorded in `schema_migrations`.
Supports applying forward and rolling back to target versions.
"""

from __future__ import annotations

import hashlib
import importlib.util
import logging
import re
import sqlite3
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

log = logging.getLogger(__name__)

MIGRATIONS_DIR = Path(__file__).parent


@dataclass
class Migration:
    version: int
    name: str
    up: Callable[[sqlite3.Connection], None]
    down: Callable[[sqlite3.Connection], None] | None = None
    checksum: str | None = None


def init_migration_table(conn: sqlite3.Connection) -> None:
    """Ensure schema_migrations table exists."""
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS schema_migrations (
            version     INTEGER PRIMARY KEY,
            name        TEXT NOT NULL,
            applied_at  TEXT NOT NULL DEFAULT (datetime('now')),
            checksum    TEXT
        )
        """
    )
    conn.commit()


def get_applied_migrations(conn: sqlite3.Connection) -> list[int]:
    """Return sorted list of applied migration versions."""
    init_migration_table(conn)
    rows = conn.execute("SELECT version FROM schema_migrations ORDER BY version ASC").fetchall()
    return [row[0] for row in rows]


def _load_python_migration(path: Path, version: int, name: str) -> Migration:
    spec = importlib.util.spec_from_file_location(f"migration_{version}", path)
    if spec is None or spec.loader is None:
        raise ImportError(f"Cannot load migration module from {path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)

    if not hasattr(module, "up") or not callable(module.up):
        raise ValueError(f"Migration {path.name} missing callable up(conn)")

    down_fn = getattr(module, "down", None)
    content = path.read_bytes()
    checksum = hashlib.sha256(content).hexdigest()

    return Migration(
        version=version,
        name=name,
        up=module.up,
        down=down_fn if callable(down_fn) else None,
        checksum=checksum,
    )


def _load_sql_migration(path: Path, version: int, name: str) -> Migration:
    sql_text = path.read_text(encoding="utf-8")
    down_path = path.with_suffix(".down.sql")
    down_sql = down_path.read_text(encoding="utf-8") if down_path.exists() else None

    def up(conn: sqlite3.Connection) -> None:
        conn.executescript(sql_text)

    def down(conn: sqlite3.Connection) -> None:
        if down_sql:
            conn.executescript(down_sql)
        else:
            raise RuntimeError(f"No down migration script for {path.name}")

    checksum = hashlib.sha256(path.read_bytes()).hexdigest()
    return Migration(
        version=version,
        name=name,
        up=up,
        down=down if down_sql else None,
        checksum=checksum,
    )


def load_migrations(migrations_dir: Path | None = None) -> list[Migration]:
    """Load and return all migration definitions sorted by version."""
    directory = migrations_dir or MIGRATIONS_DIR
    if not directory.exists():
        return []

    pattern = re.compile(r"^(\d+)_(.+)\.(py|sql)$")
    migrations: dict[int, Migration] = {}

    for path in sorted(directory.iterdir()):
        if path.name.endswith(".down.sql"):
            continue
        match = pattern.match(path.name)
        if not match:
            continue

        version = int(match.group(1))
        name = match.group(2)
        ext = match.group(3)

        if ext == "py":
            migrations[version] = _load_python_migration(path, version, path.stem)
        elif ext == "sql":
            migrations[version] = _load_sql_migration(path, version, path.stem)

    return [migrations[v] for v in sorted(migrations.keys())]


def apply_migration(conn: sqlite3.Connection, migration: Migration) -> None:
    """Run one migration up and record in schema_migrations."""
    log.info("Applying migration %04d: %s", migration.version, migration.name)
    init_migration_table(conn)
    try:
        conn.execute("BEGIN IMMEDIATE")
        migration.up(conn)
        conn.execute(
            """
            INSERT INTO schema_migrations (version, name, applied_at, checksum)
            VALUES (?, ?, datetime('now'), ?)
            """,
            (migration.version, migration.name, migration.checksum),
        )
        conn.commit()
        log.info("Successfully applied migration %04d: %s", migration.version, migration.name)
    except Exception:
        conn.rollback()
        log.exception("Migration %04d (%s) failed, rolled back", migration.version, migration.name)
        raise


def rollback_migration(conn: sqlite3.Connection, migration: Migration) -> None:
    """Run one migration down and remove from schema_migrations."""
    if migration.down is None:
        raise RuntimeError(
            f"Migration {migration.version} ({migration.name}) cannot be reversed: no down() defined"
        )

    log.info("Rolling back migration %04d: %s", migration.version, migration.name)
    init_migration_table(conn)
    try:
        conn.execute("BEGIN IMMEDIATE")
        migration.down(conn)
        conn.execute("DELETE FROM schema_migrations WHERE version = ?", (migration.version,))
        conn.commit()
        log.info("Successfully rolled back migration %04d: %s", migration.version, migration.name)
    except Exception:
        conn.rollback()
        log.exception("Rollback of %04d (%s) failed", migration.version, migration.name)
        raise


def migrate(
    conn: sqlite3.Connection,
    target_version: int | None = None,
    migrations_dir: Path | None = None,
) -> list[int]:
    """Apply all pending migrations up to target_version (or latest)."""
    applied = set(get_applied_migrations(conn))
    all_migrations = load_migrations(migrations_dir)
    applied_now: list[int] = []

    for m in all_migrations:
        if target_version is not None and m.version > target_version:
            break
        if m.version in applied:
            continue
        apply_migration(conn, m)
        applied_now.append(m.version)

    return applied_now


def rollback(
    conn: sqlite3.Connection,
    target_version: int,
    migrations_dir: Path | None = None,
) -> list[int]:
    """Roll back migrations with version > target_version in reverse order."""
    applied = get_applied_migrations(conn)
    all_migrations = {m.version: m for m in load_migrations(migrations_dir)}
    rolled_back: list[int] = []

    to_rollback = [v for v in reversed(applied) if v > target_version]
    for v in to_rollback:
        m = all_migrations.get(v)
        if not m:
            raise RuntimeError(f"Cannot rollback migration {v}: definition file not found")
        rollback_migration(conn, m)
        rolled_back.append(v)

    return rolled_back


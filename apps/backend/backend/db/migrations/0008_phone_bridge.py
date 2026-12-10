"""Migration 0008: native phone bridge command queue and event inbox.

The host enqueues an operation for a paired phone, the phone claims it on its
next poll, and the result comes back on the same row. Events travel the other
way: the phone posts what happened (battery, notifications, clipboard) and the
host drains them.

Both tables are deliberately separate from `sync_ops`: sync ops are merged
state that every device converges on, while a command is a one-off request with
a single consumer and an expiry. Treating them as the same thing would make a
stale command replay on every sync.
"""

from __future__ import annotations

import sqlite3


def up(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS phone_commands (
            id          TEXT PRIMARY KEY,
            device_id   TEXT NOT NULL,
            op          TEXT NOT NULL,
            payload     TEXT NOT NULL DEFAULT '{}',
            state       TEXT NOT NULL DEFAULT 'pending'
                        CHECK(state IN ('pending', 'running', 'done', 'failed', 'expired')),
            result      TEXT,
            error       TEXT,
            created_at  TEXT NOT NULL,
            updated_at  TEXT NOT NULL,
            expires_at  REAL NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_phone_commands_pending
            ON phone_commands(device_id, state, created_at);

        CREATE TABLE IF NOT EXISTS phone_events (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            device_id   TEXT NOT NULL,
            kind        TEXT NOT NULL,
            payload     TEXT NOT NULL DEFAULT '{}',
            created_at  TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_phone_events_device
            ON phone_events(device_id, id);
        """
    )


def down(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        DROP TABLE IF EXISTS phone_events;
        DROP TABLE IF EXISTS phone_commands;
        """
    )

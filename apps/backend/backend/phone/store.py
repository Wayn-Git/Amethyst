"""Durable command queue and event inbox for the native phone companion.

The desktop asks the phone for something (`ring`, a clipboard read, a file
listing) and the phone answers on a later poll. That means every command needs
a row somewhere that survives a backend restart, an answer that can be missing
forever, and an expiry so a phone that was asleep for an hour does not come back
and ring at the wrong moment.

Events run the other way. They are bounded twice: a per-row payload cap and a
retention window, because a notification mirror that never forgets turns a
phone's lock screen into this machine's database.
"""

from __future__ import annotations

import json
import sqlite3
import time
import uuid
from typing import Any

#: A command older than this is refused rather than executed. One minute is
#: longer than a poll interval and shorter than the time it takes to stop
#: caring about the answer.
COMMAND_TTL_SECONDS = 60.0

#: How long an unclaimed event may sit before the drain loop deletes it.
EVENT_RETENTION_SECONDS = 3_600.0

#: Hard cap on stored events, so a phone that never has its inbox drained
#: cannot grow the database without bound.
MAX_EVENT_ROWS = 2_000

#: The largest payload a command or event may carry, in characters of JSON.
MAX_PAYLOAD_CHARS = 65_536


def _now_iso() -> str:
    return time.strftime("%Y-%m-%d %H:%M:%S", time.gmtime())


def ensure_schema(conn: sqlite3.Connection) -> None:
    """Create the tables when an older database predates migration 0008."""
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


def _row_to_command(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "device_id": row["device_id"],
        "op": row["op"],
        "payload": json.loads(row["payload"] or "{}"),
        "state": row["state"],
        "result": json.loads(row["result"]) if row["result"] else None,
        "error": row["error"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def enqueue(
    conn: sqlite3.Connection,
    device_id: str,
    op: str,
    payload: dict[str, Any] | None = None,
    *,
    ttl: float = COMMAND_TTL_SECONDS,
) -> dict[str, Any]:
    """Store one request for `device_id` and return the row as the host sees it."""
    ensure_schema(conn)
    body = json.dumps(payload or {}, separators=(",", ":"))
    if len(body) > MAX_PAYLOAD_CHARS:
        raise ValueError("command payload is too large")
    now_iso = _now_iso()
    command_id = uuid.uuid4().hex
    conn.execute(
        """
        INSERT INTO phone_commands
            (id, device_id, op, payload, state, created_at, updated_at, expires_at)
        VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)
        """,
        (command_id, device_id, op, body, now_iso, now_iso, time.time() + ttl),
    )
    conn.commit()
    row = conn.execute("SELECT * FROM phone_commands WHERE id = ?", (command_id,)).fetchone()
    return _row_to_command(row)


def claim_next(conn: sqlite3.Connection, device_id: str) -> dict[str, Any] | None:
    """Hand the phone its oldest live command, or expire what it missed."""
    ensure_schema(conn)
    now = time.time()
    conn.execute(
        "UPDATE phone_commands SET state = 'expired', updated_at = ? "
        "WHERE device_id = ? AND state IN ('pending', 'running') AND expires_at < ?",
        (_now_iso(), device_id, now),
    )
    row = conn.execute(
        """
        SELECT * FROM phone_commands
        WHERE device_id = ? AND state = 'pending' AND expires_at >= ?
        ORDER BY created_at ASC
        LIMIT 1
        """,
        (device_id, now),
    ).fetchone()
    if row is None:
        conn.commit()
        return None
    conn.execute(
        "UPDATE phone_commands SET state = 'running', updated_at = ? WHERE id = ? AND state = 'pending'",
        (_now_iso(), row["id"]),
    )
    conn.commit()
    fresh = conn.execute("SELECT * FROM phone_commands WHERE id = ?", (row["id"],)).fetchone()
    return _row_to_command(fresh)


def complete(
    conn: sqlite3.Connection,
    device_id: str,
    command_id: str,
    *,
    result: Any = None,
    error: str | None = None,
) -> bool:
    """Record the phone's answer. Returns False when the row is not this device's."""
    ensure_schema(conn)
    body = json.dumps(result, separators=(",", ":")) if result is not None else None
    if body is not None and len(body) > MAX_PAYLOAD_CHARS:
        raise ValueError("command result is too large")
    state = "failed" if error else "done"
    cursor = conn.execute(
        """
        UPDATE phone_commands
        SET state = ?, result = ?, error = ?, updated_at = ?
        WHERE id = ? AND device_id = ? AND state IN ('pending', 'running')
        """,
        (state, body, error, _now_iso(), command_id, device_id),
    )
    conn.commit()
    return cursor.rowcount > 0


def get(conn: sqlite3.Connection, command_id: str) -> dict[str, Any] | None:
    ensure_schema(conn)
    row = conn.execute("SELECT * FROM phone_commands WHERE id = ?", (command_id,)).fetchone()
    return _row_to_command(row) if row else None


def push_event(
    conn: sqlite3.Connection,
    device_id: str,
    kind: str,
    payload: dict[str, Any] | None = None,
) -> None:
    ensure_schema(conn)
    body = json.dumps(payload or {}, separators=(",", ":"))
    if len(body) > MAX_PAYLOAD_CHARS:
        raise ValueError("event payload is too large")
    conn.execute(
        "INSERT INTO phone_events (device_id, kind, payload, created_at) VALUES (?, ?, ?, ?)",
        (device_id, kind, body, _now_iso()),
    )
    conn.commit()
    prune(conn)


def drain_events(
    conn: sqlite3.Connection,
    *,
    device_id: str | None = None,
    limit: int = 200,
) -> list[dict[str, Any]]:
    """Return and delete pending events, oldest first."""
    ensure_schema(conn)
    limit = max(1, min(limit, 500))
    if device_id:
        rows = conn.execute(
            "SELECT * FROM phone_events WHERE device_id = ? ORDER BY id ASC LIMIT ?",
            (device_id, limit),
        ).fetchall()
    else:
        rows = conn.execute(
            "SELECT * FROM phone_events ORDER BY id ASC LIMIT ?", (limit,)
        ).fetchall()
    events = [
        {
            "id": row["id"],
            "device_id": row["device_id"],
            "kind": row["kind"],
            "payload": json.loads(row["payload"] or "{}"),
            "created_at": row["created_at"],
        }
        for row in rows
    ]
    if events:
        conn.executemany("DELETE FROM phone_events WHERE id = ?", [(e["id"],) for e in events])
        conn.commit()
    return events


def prune(conn: sqlite3.Connection) -> None:
    """Drop old events and old commands. Called opportunistically, not on a timer."""
    cutoff = time.time() - EVENT_RETENTION_SECONDS
    conn.execute(
        "DELETE FROM phone_events WHERE id IN (SELECT id FROM phone_events ORDER BY id ASC LIMIT "
        "MAX(0, (SELECT COUNT(*) FROM phone_events) - ?))",
        (MAX_EVENT_ROWS,),
    )
    conn.execute(
        "DELETE FROM phone_events WHERE created_at < ?",
        (time.strftime("%Y-%m-%d %H:%M:%S", time.gmtime(cutoff)),),
    )
    conn.execute(
        "DELETE FROM phone_commands WHERE state IN ('done', 'failed', 'expired') AND expires_at < ?",
        (time.time() - EVENT_RETENTION_SECONDS,),
    )

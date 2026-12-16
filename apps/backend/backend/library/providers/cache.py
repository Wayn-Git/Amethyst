"""Provider Cache: SQLite-backed caching in `provider_cache` with per-provider TTLs.

Follows the spec lifetime:
- Availability and prices: 24 hours
- Ratings: 7 days
- Default metadata: 24 hours
"""

from __future__ import annotations

import json
import logging
import sqlite3
from datetime import datetime, timedelta, timezone
from typing import Any

from backend.db.connection import get_connection

log = logging.getLogger(__name__)

TTL_AVAILABILITY_PRICES = 86400  # 24 hours
TTL_RATINGS = 604800             # 7 days
TTL_DEFAULT = 86400              # 24 hours


class ProviderCache:
    """Manages cached provider responses in the `provider_cache` table."""

    def __init__(self, conn: sqlite3.Connection | None = None):
        self._conn = conn

    @property
    def conn(self) -> sqlite3.Connection:
        if self._conn is not None:
            return self._conn
        return get_connection()

    def get(self, provider: str, key: str) -> dict[str, Any] | None:
        """Fetch cached payload if not expired."""
        try:
            now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
            row = self.conn.execute(
                """
                SELECT response, expires_at FROM provider_cache
                WHERE provider = ? AND key = ? AND expires_at >= ?
                """,
                (provider.strip().lower(), key.strip(), now_iso),
            ).fetchone()
            if row and row[0]:
                data = json.loads(row[0])
                return data
        except Exception as e:
            log.warning("ProviderCache get error for %s:%s: %s", provider, key, e)
        return None

    def set(
        self,
        provider: str,
        key: str,
        payload: dict[str, Any],
        ttl_seconds: int = TTL_DEFAULT,
    ) -> None:
        """Insert or replace cached payload with expiration."""
        try:
            now = datetime.now(timezone.utc)
            fetched_at = now.strftime("%Y-%m-%d %H:%M:%S")
            expires_at = (now + timedelta(seconds=ttl_seconds)).strftime("%Y-%m-%d %H:%M:%S")
            payload_json = json.dumps(payload, ensure_ascii=False)

            self.conn.execute(
                """
                INSERT INTO provider_cache (provider, key, response, fetched_at, expires_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(provider, key) DO UPDATE SET
                    response = excluded.response,
                    fetched_at = excluded.fetched_at,
                    expires_at = excluded.expires_at
                """,
                (provider.strip().lower(), key.strip(), payload_json, fetched_at, expires_at),
            )
            self.conn.commit()
        except Exception as e:
            log.warning("ProviderCache set error for %s:%s: %s", provider, key, e)

    def delete(self, provider: str, key: str) -> None:
        """Delete specific cache entry."""
        try:
            self.conn.execute(
                "DELETE FROM provider_cache WHERE provider = ? AND key = ?",
                (provider.strip().lower(), key.strip()),
            )
            self.conn.commit()
        except Exception as e:
            log.warning("ProviderCache delete error: %s", e)

    def clear_expired(self) -> int:
        """Purge expired cache rows."""
        try:
            now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
            cur = self.conn.execute(
                "DELETE FROM provider_cache WHERE expires_at < ?", (now_iso,)
            )
            self.conn.commit()
            return cur.rowcount
        except Exception as e:
            log.warning("ProviderCache clear_expired error: %s", e)
            return 0

    def stats(self) -> dict[str, Any]:
        """Return cache row count and breakdown."""
        try:
            cur = self.conn.execute("SELECT COUNT(*) FROM provider_cache")
            row = cur.fetchone()
            total = row[0] if row else 0
            return {"size": total}
        except Exception as e:
            log.warning("ProviderCache stats error: %s", e)
            return {"size": 0}

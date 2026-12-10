"""Provider Health Tracker: Records last_success, last_error, and call statistics.

Surfaces operational health in logs and `/api/library/providers/health`.
"""

from __future__ import annotations

import json
import logging
import threading
from datetime import datetime, timezone
from typing import Any

from backend.db.connection import get_connection

log = logging.getLogger(__name__)


class ProviderHealthTracker:
    """Thread-safe health tracker for metadata providers."""

    _instance: ProviderHealthTracker | None = None
    _lock = threading.Lock()

    def __init__(self):
        self._stats: dict[str, dict[str, Any]] = {}

    @classmethod
    def get_instance(cls) -> ProviderHealthTracker:
        with cls._lock:
            if cls._instance is None:
                cls._instance = cls()
            return cls._instance

    def _ensure_provider(self, provider: str) -> dict[str, Any]:
        p = provider.strip().lower()
        if p not in self._stats:
            self._stats[p] = {
                "provider": p,
                "status": "healthy",
                "last_success": None,
                "last_error": None,
                "last_error_at": None,
                "call_count": 0,
                "error_count": 0,
                "rate_limit_count": 0,
            }
        return self._stats[p]

    def record_success(self, provider: str) -> None:
        """Record successful provider response."""
        with self._lock:
            st = self._ensure_provider(provider)
            st["call_count"] += 1
            st["last_success"] = datetime.now(timezone.utc).isoformat()
            st["status"] = "healthy"
            self._save_to_db()

    def record_error(self, provider: str, error: str, is_rate_limit: bool = False) -> None:
        """Record provider error or rate-limit event."""
        with self._lock:
            st = self._ensure_provider(provider)
            st["call_count"] += 1
            st["error_count"] += 1
            now_iso = datetime.now(timezone.utc).isoformat()
            st["last_error"] = str(error)
            st["last_error_at"] = now_iso
            if is_rate_limit:
                st["rate_limit_count"] += 1
                st["status"] = "rate_limited"
            else:
                st["status"] = "degraded"
            log.warning("Provider %s error: %s (status: %s)", provider, error, st["status"])
            self._save_to_db()

    def get_health(self, provider: str | None = None) -> dict[str, Any]:
        """Return health record for a specific provider or all providers."""
        with self._lock:
            if provider:
                return dict(self._ensure_provider(provider))
            return {k: dict(v) for k, v in self._stats.items()}

    def _save_to_db(self) -> None:
        """Persist snapshot to app_settings."""
        try:
            conn = get_connection()
            payload = json.dumps(self._stats)
            conn.execute(
                """
                INSERT INTO app_settings (key, value, updated_at)
                VALUES ('library.providers.health', ?, datetime('now'))
                ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
                """,
                (payload,),
            )
            conn.commit()
        except Exception:
            pass


# Global singleton access
health_tracker = ProviderHealthTracker.get_instance()

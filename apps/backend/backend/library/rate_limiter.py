"""Rate limiter for capture, lookup, and enrich endpoints (Phase 9)."""

from __future__ import annotations

import collections
import time
from typing import Any

from fastapi import HTTPException


class RateLimiter:
    """Thread-safe, sliding-window in-memory rate limiter."""

    _instance: RateLimiter | None = None

    def __init__(self) -> None:
        self._hits: dict[str, collections.deque[float]] = {}

    @classmethod
    def get_instance(cls) -> RateLimiter:
        if cls._instance is None:
            cls._instance = RateLimiter()
        return cls._instance

    def check(self, key: str, max_requests: int = 60, window_seconds: float = 60.0) -> tuple[bool, int]:
        """Check if request under `key` is allowed within `window_seconds`.
        
        Returns:
            (allowed: bool, retry_after_seconds: int)
        """
        now = time.monotonic()
        q = self._hits.setdefault(key, collections.deque())

        # Pop hits outside the sliding window
        while q and now - q[0] > window_seconds:
            q.popleft()

        if len(q) >= max_requests:
            # Over limit: retry after the oldest hit expires
            oldest = q[0]
            retry_after = max(1, int(window_seconds - (now - oldest)))
            return False, retry_after

        q.append(now)
        return True, 0

    def enforce(self, key: str, max_requests: int = 60, window_seconds: float = 60.0) -> None:
        """Enforces rate limit, raising HTTP 429 if exceeded."""
        allowed, retry_after = self.check(key, max_requests=max_requests, window_seconds=window_seconds)
        if not allowed:
            raise HTTPException(
                status_code=429,
                detail=f"Rate limit exceeded. Try again in {retry_after} seconds.",
                headers={"Retry-After": str(retry_after)},
            )

    def clear(self) -> None:
        self._hits.clear()


def get_rate_limiter() -> RateLimiter:
    return RateLimiter.get_instance()

"""Shared HTTP Client for Providers with User-Agent, Timeouts, Retries, and Rate Limiting.

Enforces respectful outside fetching without exposing raw exceptions to consumers.
"""

from __future__ import annotations

import asyncio
import logging
import time
from typing import Any

import httpx

log = logging.getLogger(__name__)

DEFAULT_USER_AGENT = "Amethyst/1.0 (+https://github.com/amethyst/amethyst; contact@amethyst.local)"
DEFAULT_TIMEOUT_SECONDS = 10.0
DEFAULT_MAX_RETRIES = 3


class RateLimiter:
    """Token-bucket rate limiter per provider domain/key."""

    def __init__(self, rate_per_second: float):
        self.rate = max(0.1, rate_per_second)
        self.interval = 1.0 / self.rate
        self.last_call = 0.0
        self._lock = asyncio.Lock()

    async def acquire(self) -> None:
        async with self._lock:
            now = time.monotonic()
            elapsed = now - self.last_call
            if elapsed < self.interval:
                wait_time = self.interval - elapsed
                await asyncio.sleep(wait_time)
            self.last_call = time.monotonic()


class ProviderHttpClient:
    """Shared HTTP client with User-Agent, retry backoff, and rate limiting."""

    def __init__(
        self,
        user_agent: str = DEFAULT_USER_AGENT,
        timeout: float = DEFAULT_TIMEOUT_SECONDS,
        max_retries: int = DEFAULT_MAX_RETRIES,
    ):
        self.user_agent = user_agent
        self.timeout = timeout
        self.max_retries = max_retries
        self._rate_limiters: dict[str, RateLimiter] = {}
        self._client: httpx.AsyncClient | None = None

    def _get_limiter(self, provider: str, rate_per_sec: float = 5.0) -> RateLimiter:
        if provider not in self._rate_limiters:
            self._rate_limiters[provider] = RateLimiter(rate_per_sec)
        return self._rate_limiters[provider]

    def _get_client(self) -> httpx.AsyncClient:
        if self._client is None or self._client.is_closed:
            self._client = httpx.AsyncClient(
                headers={"User-Agent": self.user_agent},
                timeout=httpx.Timeout(self.timeout),
                follow_redirects=True,
            )
        return self._client

    async def get(
        self,
        url: str,
        *,
        provider: str = "default",
        rate_limit: float = 5.0,
        headers: dict[str, str] | None = None,
        params: dict[str, Any] | None = None,
    ) -> httpx.Response | None:
        """Execute a GET request with rate-limiting and retry backoff."""
        limiter = self._get_limiter(provider, rate_limit)
        await limiter.acquire()

        client = self._get_client()
        req_headers = {"User-Agent": self.user_agent}
        if headers:
            req_headers.update(headers)

        for attempt in range(1, self.max_retries + 1):
            try:
                response = await client.get(url, headers=req_headers, params=params)
                # Success
                if response.status_code == 200:
                    return response
                # Rate limited by upstream (429) -> don't spam, return response directly
                if response.status_code == 429:
                    log.warning("Provider %s returned 429 Too Many Requests for %s", provider, url)
                    return response
                # Transient upstream server errors (502, 503, 504) -> retry with backoff
                if response.status_code in (502, 503, 504) and attempt < self.max_retries:
                    backoff = 0.5 * (2 ** (attempt - 1))
                    log.info("Provider %s error %d on %s; retry %d/%d in %.1fs", provider, response.status_code, url, attempt, self.max_retries, backoff)
                    await asyncio.sleep(backoff)
                    continue
                return response
            except (httpx.ConnectTimeout, httpx.ReadTimeout, httpx.ConnectError) as exc:
                if attempt < self.max_retries:
                    backoff = 0.5 * (2 ** (attempt - 1))
                    log.warning("Provider %s connection error %s for %s; retry %d/%d in %.1fs", provider, exc, url, attempt, self.max_retries, backoff)
                    await asyncio.sleep(backoff)
                else:
                    log.error("Provider %s failed after %d retries for %s: %s", provider, self.max_retries, url, exc)
                    return None
            except Exception as exc:
                log.error("Provider %s unexpected HTTP error for %s: %s", provider, url, exc)
                return None
        return None

    async def close(self) -> None:
        if self._client and not self._client.is_closed:
            await self._client.aclose()


# Global client instance
http_client = ProviderHttpClient()

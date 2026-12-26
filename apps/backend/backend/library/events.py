"""Library live events: Server-Sent Events (SSE) and polling fallback."""

from __future__ import annotations

import asyncio
import collections
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
import json
import logging
from typing import Any, AsyncIterator

from fastapi import Request

log = logging.getLogger(__name__)


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


@dataclass
class LibraryEvent:
    id: int
    event: str
    item_id: int | None = None
    status: str = ""
    timestamp: str = field(default_factory=_utc_now_iso)
    data: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "event": self.event,
            "item_id": self.item_id,
            "status": self.status,
            "timestamp": self.timestamp,
            "data": self.data,
        }

    def to_sse(self) -> str:
        payload = json.dumps(self.to_dict())
        return f"id: {self.id}\nevent: {self.event}\ndata: {payload}\n\n"


class LibraryEventBus:
    """Thread-safe and asyncio-friendly publish/subscribe event bus."""

    _instance: LibraryEventBus | None = None

    def __init__(self, max_history: int = 200) -> None:
        self._counter: int = 0
        self._history: collections.deque[LibraryEvent] = collections.deque(maxlen=max_history)
        self._subscribers: set[asyncio.Queue[LibraryEvent]] = set()
        self._lock = asyncio.Lock() if asyncio.get_event_loop().is_running() else None

    @classmethod
    def get_instance(cls) -> LibraryEventBus:
        if cls._instance is None:
            cls._instance = LibraryEventBus()
        return cls._instance

    def publish(
        self,
        event: str,
        item_id: int | None = None,
        status: str = "",
        data: dict[str, Any] | None = None,
    ) -> LibraryEvent:
        self._counter += 1
        ev = LibraryEvent(
            id=self._counter,
            event=event,
            item_id=item_id,
            status=status,
            timestamp=_utc_now_iso(),
            data=data or {},
        )
        self._history.append(ev)

        # Broadcast to all active SSE queues without blocking
        dead: set[asyncio.Queue[LibraryEvent]] = set()
        for q in list(self._subscribers):
            try:
                q.put_nowait(ev)
            except asyncio.QueueFull:
                # Subscriber lagging behind, drop or remove
                dead.add(q)
            except Exception:
                dead.add(q)
        if dead:
            self._subscribers.difference_update(dead)
        return ev

    def get_events(self, since_id: int = 0, limit: int = 50) -> list[dict[str, Any]]:
        """Polling fallback: returns events after `since_id` up to `limit`."""
        matched = [ev.to_dict() for ev in self._history if ev.id > since_id]
        if limit and len(matched) > limit:
            matched = matched[-limit:]
        return matched

    async def stream(
        self, request: Request | None = None, ping_interval: float = 15.0
    ) -> AsyncIterator[str]:
        """Yields SSE events, emitting keep-alive comments on idle."""
        q: asyncio.Queue[LibraryEvent] = asyncio.Queue(maxsize=100)
        self._subscribers.add(q)
        try:
            # Initial connection heartbeat
            yield ": connected\n\n"
            while True:
                if request is not None and await request.is_disconnected():
                    break
                try:
                    ev = await asyncio.wait_for(q.get(), timeout=ping_interval)
                    yield ev.to_sse()
                except asyncio.TimeoutError:
                    # Keep-alive heartbeat comment so connections don't drop
                    yield ": keepalive\n\n"
        finally:
            self._subscribers.discard(q)

    def clear(self) -> None:
        """Clear history and subscribers (useful in test teardown)."""
        self._counter = 0
        self._history.clear()
        self._subscribers.clear()


def get_event_bus() -> LibraryEventBus:
    return LibraryEventBus.get_instance()


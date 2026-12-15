"""Phone screen mirroring relay and session hub.

Ported from NectarLink (commit 6f1643517e0c73a621e0b989611f96c1487737ad, 2026-12-14)
per ADR-0025 with owner/contributor permission under MIT.
"""

from __future__ import annotations

import asyncio
from collections import deque
from dataclasses import dataclass, field
from enum import Enum
import json
import logging
import struct
import time
from typing import Any, Awaitable, Callable

from fastapi import WebSocket

log = logging.getLogger(__name__)

PACKET_TYPE_SCREEN = 0x05
HEADER_SIZE = 14
MAX_PAYLOAD_BYTES = 8 * 1024 * 1024  # 8 MiB
VIEWER_QUEUE_DEPTH = 8
KEYFRAME_THROTTLE_SEC = 0.5
ACK_INTERVAL_SEC = 0.22
FRAME_TIMEOUT_SEC = 5.0

END_REASONS = frozenset(
    {
        "user_stopped",
        "viewer_stopped",
        "link_lost",
        "encoder_failed",
        "capture_failed",
        "permission_denied",
        "timeout",
        "replaced",
        "bad_packet",
    }
)

_ALLOWED_ROTATIONS = frozenset({0, 90, 180, 270})
_ALLOWED_CODECS = frozenset({"h264"})


class PacketError(ValueError):
    """Raised when a screen binary packet fails framing validation."""


@dataclass(frozen=True, slots=True)
class ParsedPacket:
    flags: int
    key: bool
    seq: int
    time_us: int
    payload: bytes


def parse_screen_packet(data: bytes) -> ParsedPacket | None:
    """Validate and parse a 0x05 binary screen frame.

    Returns None for non-0x05 binary types so sibling features (camera/audio)
    on /api/phone/ws are unaffected.
    """
    if len(data) < HEADER_SIZE:
        raise PacketError("packet too short")
    if data[0] != PACKET_TYPE_SCREEN:
        return None
    if len(data) > HEADER_SIZE + MAX_PAYLOAD_BYTES:
        raise PacketError("packet too large")
    flags = data[1]
    seq, time_us = struct.unpack_from(">IQ", data, 2)
    payload = data[HEADER_SIZE:]
    if not payload:
        raise PacketError("empty payload")
    return ParsedPacket(
        flags=flags,
        key=bool(flags & 0x01),
        seq=seq,
        time_us=time_us,
        payload=payload,
    )


class ScreenState(str, Enum):
    IDLE = "idle"
    STARTING = "starting"
    STREAMING = "streaming"
    ENDED = "ended"


@dataclass(slots=True)
class _OutboxItem:
    is_media: bool
    is_key: bool
    is_bytes: bool
    data: bytes | str


PhoneSender = Callable[[str], Awaitable[None]]


@dataclass(slots=True)
class ScreenSession:
    device_id: str
    state: ScreenState = ScreenState.IDLE
    end_reason: str | None = None
    config: dict[str, Any] | None = None
    keyframe: bytes | None = None
    last_seq: int | None = None
    needs_keyframe: bool = False
    phone_sender: PhoneSender | None = None
    viewer: WebSocket | None = None
    outbox: deque[_OutboxItem] = field(default_factory=deque)
    outbox_event: asyncio.Event = field(default_factory=asyncio.Event)
    outbox_flushed: asyncio.Event = field(default_factory=asyncio.Event)
    last_frame_at: float = 0.0
    last_keyframe_request: float = 0.0
    unacked_bytes: int = 0
    last_ack_at: float = 0.0
    dropped: int = 0
    seq_gaps: int = 0
    protocol_errors: int = 0
    frames_forwarded: int = 0
    watchdog_task: asyncio.Task[None] | None = None

    def snapshot(self) -> dict[str, Any]:
        return {
            "device_id": self.device_id,
            "state": self.state.value,
            "end_reason": self.end_reason,
            "config": self.config,
            "has_keyframe": self.keyframe is not None,
            "phone_connected": self.phone_sender is not None,
            "viewer_attached": self.viewer is not None,
            "dropped": self.dropped,
            "seq_gaps": self.seq_gaps,
            "protocol_errors": self.protocol_errors,
            "frames_forwarded": self.frames_forwarded,
            "unacked_bytes": self.unacked_bytes,
        }


class ScreenHub:
    """Per-device screen mirroring relay with bounded queues, acks, and keyframe arbitration."""

    def __init__(self) -> None:
        self._sessions: dict[str, ScreenSession] = {}

    def get(self, device_id: str) -> ScreenSession:
        session = self._sessions.get(device_id)
        if session is None:
            session = ScreenSession(device_id=device_id)
            self._sessions[device_id] = session
        return session

    def status(self, device_id: str) -> dict[str, Any]:
        session = self._sessions.get(device_id)
        if session is None:
            return ScreenSession(device_id=device_id).snapshot()
        return session.snapshot()

    def phone_connected(self, device_id: str, sender: PhoneSender) -> None:
        session = self.get(device_id)
        session.phone_sender = sender

    async def phone_disconnected(self, device_id: str) -> None:
        session = self._sessions.get(device_id)
        if session is None:
            return
        session.phone_sender = None
        if session.state in (ScreenState.STARTING, ScreenState.STREAMING):
            await self._end_session(session, "link_lost", notify_phone=False)

    async def _send_phone(self, session: ScreenSession, payload: dict[str, Any]) -> bool:
        sender = session.phone_sender
        if sender is None:
            return False
        try:
            await sender(json.dumps(payload, separators=(",", ":")))
            return True
        except Exception:
            return False

    def _media_count(self, session: ScreenSession) -> int:
        return sum(1 for item in session.outbox if item.is_media)

    def _drop_oldest_delta(self, session: ScreenSession) -> bool:
        for idx, item in enumerate(session.outbox):
            if item.is_media and not item.is_key:
                del session.outbox[idx]
                return True
        return False

    def _skip_to_keyframe(self, session: ScreenSession) -> None:
        """Drop queued delta frames before a newly queued keyframe."""
        kept = deque(
            item for item in session.outbox if not (item.is_media and not item.is_key)
        )
        dropped_count = len(session.outbox) - len(kept)
        if dropped_count > 0:
            session.dropped += dropped_count
        session.outbox = kept

    def _enqueue_control(self, session: ScreenSession, payload: dict[str, Any]) -> None:
        if session.viewer is None:
            return
        text = json.dumps(payload, separators=(",", ":"))
        if len(session.outbox) >= VIEWER_QUEUE_DEPTH * 2:
            self._drop_oldest_delta(session)
        session.outbox.append(_OutboxItem(is_media=False, is_key=False, is_bytes=False, data=text))
        session.outbox_flushed.clear()
        session.outbox_event.set()

    def _enqueue_media(self, session: ScreenSession, data: bytes, *, is_key: bool) -> bool:
        if session.viewer is None:
            return False
        if is_key:
            self._skip_to_keyframe(session)
            while self._media_count(session) >= VIEWER_QUEUE_DEPTH:
                # Only keyframes remain after skip_to_keyframe; drop oldest media to bound queue.
                for idx, item in enumerate(session.outbox):
                    if item.is_media:
                        del session.outbox[idx]
                        break
            session.outbox.append(_OutboxItem(is_media=True, is_key=True, is_bytes=True, data=data))
        else:
            if self._media_count(session) >= VIEWER_QUEUE_DEPTH:
                session.dropped += 1
                session.needs_keyframe = True
                return False
            session.outbox.append(_OutboxItem(is_media=True, is_key=False, is_bytes=True, data=data))
        session.outbox_flushed.clear()
        session.outbox_event.set()
        return True

    async def request_keyframe(self, session: ScreenSession) -> bool:
        if session.viewer is None or session.phone_sender is None:
            return False
        if session.state not in (ScreenState.STARTING, ScreenState.STREAMING):
            return False
        now = time.monotonic()
        if (
            session.last_keyframe_request > 0.0
            and (now - session.last_keyframe_request) < KEYFRAME_THROTTLE_SEC
        ):
            return False
        session.last_keyframe_request = now
        return await self._send_phone(session, {"type": "screen_keyframe"})

    def _start_watchdog(self, session: ScreenSession) -> None:
        if session.watchdog_task is not None and not session.watchdog_task.done():
            return

        async def _watchdog() -> None:
            try:
                while session.state in (ScreenState.STARTING, ScreenState.STREAMING):
                    await asyncio.sleep(1.0)
                    now = time.monotonic()
                    if session.unacked_bytes > 0 and (now - session.last_ack_at) >= ACK_INTERVAL_SEC:
                        await self._flush_ack(session, now)
                    if (
                        session.state == ScreenState.STREAMING
                        and session.last_frame_at > 0.0
                        and (now - session.last_frame_at) > FRAME_TIMEOUT_SEC
                    ):
                        await self._end_session(session, "timeout", notify_phone=True, from_watchdog=True)
                        break
            except asyncio.CancelledError:
                pass

        session.watchdog_task = asyncio.create_task(_watchdog())

    def _stop_watchdog(self, session: ScreenSession) -> None:
        task = session.watchdog_task
        session.watchdog_task = None
        if task is not None and not task.done():
            task.cancel()

    async def _flush_ack(self, session: ScreenSession, now: float) -> None:
        if session.unacked_bytes <= 0:
            return
        n = session.unacked_bytes
        session.unacked_bytes = 0
        session.last_ack_at = now
        await self._send_phone(session, {"type": "screen_ack", "bytes": n})

    async def _end_session(
        self,
        session: ScreenSession,
        reason: str,
        *,
        notify_phone: bool,
        from_watchdog: bool = False,
    ) -> None:
        if reason not in END_REASONS:
            reason = "user_stopped"
        if session.state == ScreenState.ENDED and session.end_reason == reason:
            return
        session.state = ScreenState.ENDED
        session.end_reason = reason
        session.keyframe = None
        session.last_seq = None
        session.needs_keyframe = False
        session.unacked_bytes = 0
        if not from_watchdog:
            self._stop_watchdog(session)
        else:
            session.watchdog_task = None

        self._enqueue_control(session, {"type": "screen_state", "state": "ended", "reason": reason})
        if notify_phone:
            await self._send_phone(session, {"type": "screen_stop", "reason": reason})

    async def handle_phone_text(self, device_id: str, msg: dict[str, Any]) -> None:
        session = self.get(device_id)
        msg_type = msg.get("type")

        if msg_type == "screen_state":
            raw_state = msg.get("state")
            if raw_state == "starting":
                if session.state in (ScreenState.IDLE, ScreenState.ENDED):
                    session.state = ScreenState.STARTING
                    session.end_reason = None
                    session.last_keyframe_request = 0.0
                    self._start_watchdog(session)
                self._enqueue_control(session, {"type": "screen_state", "state": "starting"})
            elif raw_state == "streaming":
                session.state = ScreenState.STREAMING
                session.end_reason = None
                session.last_frame_at = time.monotonic()
                self._start_watchdog(session)
                self._enqueue_control(session, {"type": "screen_state", "state": "streaming"})
            elif raw_state == "denied":
                await self._end_session(session, "permission_denied", notify_phone=False)
            elif raw_state == "ended":
                reason = str(msg.get("reason") or "user_stopped")
                if reason not in END_REASONS:
                    reason = "user_stopped"
                await self._end_session(session, reason, notify_phone=False)
            else:
                session.protocol_errors += 1

        elif msg_type == "screen_config":
            codec = msg.get("codec")
            width = msg.get("width")
            height = msg.get("height")
            rotation = msg.get("rotation", 0)
            session_idx = msg.get("session", 0)
            if (
                codec not in _ALLOWED_CODECS
                or not isinstance(width, int)
                or not isinstance(height, int)
                or isinstance(width, bool)
                or isinstance(height, bool)
                or not (1 <= width <= 8192)
                or not (1 <= height <= 8192)
                or rotation not in _ALLOWED_ROTATIONS
                or isinstance(rotation, bool)
                or session_idx != 0
                or isinstance(session_idx, bool)
            ):
                session.protocol_errors += 1
                return
            cfg = {
                "type": "screen_config",
                "codec": codec,
                "width": width,
                "height": height,
                "rotation": rotation,
                "session": 0,
            }
            session.config = cfg
            session.last_seq = None
            session.needs_keyframe = True
            session.last_keyframe_request = 0.0
            self._enqueue_control(session, cfg)
            await self.request_keyframe(session)

        elif msg_type == "screen_error":
            code = str(msg.get("code") or "capture_failed")[:64]
            message = str(msg.get("message") or "")[:200]
            fatal = bool(msg.get("fatal", False))
            self._enqueue_control(
                session,
                {"type": "screen_error", "code": code, "message": message},
            )
            if fatal or code in {"encoder_failed", "capture_failed", "permission_denied"}:
                end_code = code if code in END_REASONS else "capture_failed"
                await self._end_session(session, end_code, notify_phone=False)

    async def handle_phone_binary(self, device_id: str, data: bytes) -> None:
        session = self.get(device_id)
        try:
            pkt = parse_screen_packet(data)
        except PacketError:
            session.protocol_errors += 1
            if session.state in (ScreenState.STARTING, ScreenState.STREAMING):
                await self._end_session(session, "bad_packet", notify_phone=True)
            return

        if pkt is None:
            return

        if session.state not in (ScreenState.STARTING, ScreenState.STREAMING):
            return

        if session.last_seq is not None and pkt.seq != ((session.last_seq + 1) & 0xFFFFFFFF):
            session.seq_gaps += 1
            session.needs_keyframe = True

        session.last_seq = pkt.seq

        if session.needs_keyframe and not pkt.key:
            session.dropped += 1
            await self.request_keyframe(session)
            return

        if pkt.key:
            session.needs_keyframe = False
            session.keyframe = data

        now = time.monotonic()
        session.last_frame_at = now
        if session.state == ScreenState.STARTING:
            session.state = ScreenState.STREAMING
            self._enqueue_control(session, {"type": "screen_state", "state": "streaming"})

        session.unacked_bytes += len(data)
        if session.last_ack_at == 0.0:
            session.last_ack_at = now
        elif (now - session.last_ack_at) >= ACK_INTERVAL_SEC:
            await self._flush_ack(session, now)

        enqueued = self._enqueue_media(session, data, is_key=pkt.key)
        if enqueued:
            session.frames_forwarded += 1
        elif session.needs_keyframe:
            await self.request_keyframe(session)

    async def attach_viewer(self, device_id: str, viewer: WebSocket) -> bool:
        session = self.get(device_id)
        if session.viewer is not None:
            try:
                await viewer.send_text(
                    json.dumps(
                        {"type": "screen_error", "code": "screen_busy", "message": "Another viewer is active"},
                        separators=(",", ":"),
                    )
                )
            except Exception:
                pass
            return False

        session.viewer = viewer
        session.outbox.clear()
        session.outbox_event.clear()
        session.outbox_flushed.set()
        session.last_keyframe_request = 0.0

        self._enqueue_control(
            session,
            {
                "type": "screen_state",
                "state": session.state.value,
                **({"reason": session.end_reason} if session.end_reason and session.state == ScreenState.ENDED else {}),
            },
        )
        if session.config is not None:
            self._enqueue_control(session, session.config)
        if session.keyframe is not None and session.state == ScreenState.STREAMING:
            self._enqueue_media(session, session.keyframe, is_key=True)
        return True

    async def detach_viewer(self, device_id: str, viewer: WebSocket) -> None:
        session = self._sessions.get(device_id)
        if session is None or session.viewer is not viewer:
            return
        session.viewer = None
        session.outbox.clear()
        session.outbox_event.set()
        if session.state in (ScreenState.STARTING, ScreenState.STREAMING):
            await self._end_session(session, "viewer_stopped", notify_phone=True)

    async def viewer_writer(self, device_id: str, viewer: WebSocket) -> None:
        session = self.get(device_id)
        while session.viewer is viewer:
            if not session.outbox:
                session.outbox_flushed.set()
                session.outbox_event.clear()
                await session.outbox_event.wait()
                continue
            item = session.outbox.popleft()
            if item.is_bytes:
                await viewer.send_bytes(item.data)  # type: ignore[arg-type]
            else:
                await viewer.send_text(item.data)  # type: ignore[arg-type]

    async def handle_viewer_text(self, device_id: str, msg: dict[str, Any]) -> None:
        session = self.get(device_id)
        msg_type = msg.get("type")

        if msg_type == "screen_start":
            max_size = msg.get("maxSize", 1920)
            fps = msg.get("fps", 60)
            bitrate = msg.get("bitrate", 8_000_000)
            audio = msg.get("audio", False)
            if (
                not isinstance(max_size, int)
                or isinstance(max_size, bool)
                or not (240 <= max_size <= 4096)
                or not isinstance(fps, int)
                or isinstance(fps, bool)
                or not (1 <= fps <= 120)
                or not isinstance(bitrate, int)
                or isinstance(bitrate, bool)
                or not (100_000 <= bitrate <= 50_000_000)
                or audio is not False
            ):
                self._enqueue_control(
                    session,
                    {"type": "screen_error", "code": "bad_packet", "message": "Invalid screen_start parameters"},
                )
                return
            if session.state in (ScreenState.STARTING, ScreenState.STREAMING):
                # Invariant 3: second start while streaming does not start a second encoder.
                return
            if session.phone_sender is None:
                self._enqueue_control(
                    session,
                    {"type": "screen_error", "code": "link_lost", "message": "Phone is not connected"},
                )
                return
            session.state = ScreenState.STARTING
            session.end_reason = None
            session.keyframe = None
            session.last_seq = None
            session.needs_keyframe = True
            session.last_keyframe_request = 0.0
            session.last_frame_at = 0.0
            session.unacked_bytes = 0
            session.last_ack_at = time.monotonic()
            self._start_watchdog(session)
            self._enqueue_control(session, {"type": "screen_state", "state": "starting"})
            await self._send_phone(
                session,
                {
                    "type": "screen_start",
                    "maxSize": max_size,
                    "fps": fps,
                    "bitrate": bitrate,
                    "audio": False,
                },
            )

        elif msg_type == "screen_stop":
            await self._end_session(session, "viewer_stopped", notify_phone=True)

        elif msg_type == "screen_keyframe":
            await self.request_keyframe(session)

        elif msg_type == "screen_stats":
            pass

    async def force_stop(self, device_id: str, reason: str = "viewer_stopped") -> dict[str, Any]:
        session = self.get(device_id)
        if session.state in (ScreenState.STARTING, ScreenState.STREAMING):
            await self._end_session(session, reason, notify_phone=True)
        return session.snapshot()


screen_hub = ScreenHub()


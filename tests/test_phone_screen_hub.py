"""Screen mirroring hub and WebSocket relay tests."""

from __future__ import annotations

import asyncio
import json
import struct
import time

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from backend.api.main import BIND_HOST_ENV, app
from backend.db.connection import get_connection
from backend.phone.screen import (
    HEADER_SIZE,
    MAX_PAYLOAD_BYTES,
    PACKET_TYPE_SCREEN,
    PacketError,
    ScreenHub,
    ScreenState,
    parse_screen_packet,
)
from backend.sync import devices

pytestmark = pytest.mark.usefixtures("amethyst_home")


def _pkt(seq: int, *, key: bool = False, payload: bytes = b"\x00\x00\x00\x01\x65", time_us: int = 1000) -> bytes:
    flags = 0x01 if key else 0x00
    return struct.pack(">BBIQ", PACKET_TYPE_SCREEN, flags, seq, time_us) + payload


@pytest.fixture
def bound_wide(monkeypatch):
    monkeypatch.setenv(BIND_HOST_ENV, "0.0.0.0")


@pytest.fixture
def local(bound_wide):
    with TestClient(app, client=("127.0.0.1", 51234)) as client:
        yield client


@pytest.fixture
def phone_token():
    conn = get_connection()
    device, token = devices.register(conn, "Pixel screen test", permissions={"phone": True})
    return device, token


def test_start_stop_lifecycle_through_both_websockets(local, phone_token):
    device, token = phone_token
    with local.websocket_connect(f"/api/phone/ws?token={token}") as phone_ws:
        with local.websocket_connect(f"/api/phone/screen/ws?device={device.id}") as viewer_ws:
            initial = viewer_ws.receive_json()
            assert initial == {"type": "screen_state", "state": "idle"}

            viewer_ws.send_json({"type": "screen_start", "maxSize": 1280, "fps": 60, "bitrate": 4000000, "audio": False})
            assert viewer_ws.receive_json() == {"type": "screen_state", "state": "starting"}
            assert phone_ws.receive_json() == {
                "type": "screen_start",
                "maxSize": 1280,
                "fps": 60,
                "bitrate": 4000000,
                "audio": False,
            }

            phone_ws.send_json({"type": "screen_state", "state": "streaming"})
            assert viewer_ws.receive_json() == {"type": "screen_state", "state": "streaming"}

            kf = _pkt(1, key=True)
            phone_ws.send_bytes(kf)
            assert viewer_ws.receive_bytes() == kf

            viewer_ws.send_json({"type": "screen_stop"})
            assert viewer_ws.receive_json() == {"type": "screen_state", "state": "ended", "reason": "viewer_stopped"}
            assert phone_ws.receive_json() == {"type": "screen_stop", "reason": "viewer_stopped"}


def test_second_viewer_refused_with_screen_busy(local, phone_token):
    device, _ = phone_token
    with local.websocket_connect(f"/api/phone/screen/ws?device={device.id}") as viewer1:
        assert viewer1.receive_json()["state"] == "idle"
        with local.websocket_connect(f"/api/phone/screen/ws?device={device.id}") as viewer2:
            err = viewer2.receive_json()
            assert err["type"] == "screen_error"
            assert err["code"] == "screen_busy"
            with pytest.raises(WebSocketDisconnect):
                viewer2.receive_text()


def test_second_start_while_streaming_ignored(local, phone_token):
    device, token = phone_token
    with local.websocket_connect(f"/api/phone/ws?token={token}") as phone_ws:
        with local.websocket_connect(f"/api/phone/screen/ws?device={device.id}") as viewer_ws:
            viewer_ws.receive_json()  # idle
            viewer_ws.send_json({"type": "screen_start"})
            viewer_ws.receive_json()  # starting
            assert phone_ws.receive_json()["type"] == "screen_start"

            phone_ws.send_json({"type": "screen_state", "state": "streaming"})
            assert viewer_ws.receive_json() == {"type": "screen_state", "state": "streaming"}

            # Second start while streaming must not send another screen_start to phone.
            viewer_ws.send_json({"type": "screen_start"})
            viewer_ws.send_json({"type": "screen_stop"})
            assert phone_ws.receive_json()["type"] == "screen_stop"


def test_config_and_keyframe_cached_and_replayed(local, phone_token):
    device, token = phone_token
    with local.websocket_connect(f"/api/phone/ws?token={token}") as phone_ws:
        phone_ws.send_json({"type": "screen_state", "state": "streaming"})
        phone_ws.send_json({"type": "screen_config", "codec": "h264", "width": 1080, "height": 2400, "rotation": 0, "session": 0})
        kf = _pkt(10, key=True)
        phone_ws.send_bytes(kf)
        phone_ws.send_json({"type": "ping", "time": 1})
        assert phone_ws.receive_json()["type"] == "pong"

        status = local.get(f"/api/phone/screen/status?device={device.id}").json()
        assert status["state"] == "streaming"
        assert status["has_keyframe"] is True
        assert status["config"]["width"] == 1080

        with local.websocket_connect(f"/api/phone/screen/ws?device={device.id}") as viewer_ws:
            assert viewer_ws.receive_json() == {"type": "screen_state", "state": "streaming"}
            assert viewer_ws.receive_json()["type"] == "screen_config"
            assert viewer_ws.receive_bytes() == kf


@pytest.mark.asyncio
async def test_delta_dropped_when_viewer_queue_full():
    hub = ScreenHub()
    sent_phone: list[dict] = []

    async def fake_phone(text: str) -> None:
        sent_phone.append(json.loads(text))

    class FakeViewer:
        async def send_text(self, text: str) -> None:
            pass

        async def send_bytes(self, data: bytes) -> None:
            pass

    hub.phone_connected("dev1", fake_phone)
    await hub.attach_viewer("dev1", FakeViewer())  # type: ignore[arg-type]
    await hub.handle_phone_text("dev1", {"type": "screen_state", "state": "streaming"})

    await hub.handle_phone_binary("dev1", _pkt(1, key=True))
    for seq in range(2, 15):
        await hub.handle_phone_binary("dev1", _pkt(seq, key=False))

    session = hub.get("dev1")
    assert session.dropped > 0
    assert session.needs_keyframe is True


@pytest.mark.asyncio
async def test_sequence_gap_triggers_keyframe_and_drops_deltas():
    hub = ScreenHub()
    sent_phone: list[dict] = []

    async def fake_phone(text: str) -> None:
        sent_phone.append(json.loads(text))

    class FakeViewer:
        async def send_text(self, text: str) -> None:
            pass

        async def send_bytes(self, data: bytes) -> None:
            pass

    hub.phone_connected("dev1", fake_phone)
    await hub.attach_viewer("dev1", FakeViewer())  # type: ignore[arg-type]
    await hub.handle_phone_text("dev1", {"type": "screen_state", "state": "streaming"})

    await hub.handle_phone_binary("dev1", _pkt(1, key=True))
    # Gap: seq 2 skipped, seq 3 arrives as delta.
    await hub.handle_phone_binary("dev1", _pkt(3, key=False))
    await hub.handle_phone_binary("dev1", _pkt(4, key=False))

    session = hub.get("dev1")
    assert session.seq_gaps == 1
    assert session.dropped == 2
    assert session.last_seq == 4
    kf_asks = [m for m in sent_phone if m["type"] == "screen_keyframe"]
    assert len(kf_asks) == 1

    # Keyframe clears resync.
    await hub.handle_phone_binary("dev1", _pkt(5, key=True))
    assert session.needs_keyframe is False


@pytest.mark.asyncio
async def test_keyframe_requests_throttled_to_500ms():
    hub = ScreenHub()
    sent_phone: list[dict] = []

    async def fake_phone(text: str) -> None:
        sent_phone.append(json.loads(text))

    class FakeViewer:
        async def send_text(self, text: str) -> None:
            pass

        async def send_bytes(self, data: bytes) -> None:
            pass

    hub.phone_connected("dev1", fake_phone)
    await hub.attach_viewer("dev1", FakeViewer())  # type: ignore[arg-type]
    await hub.handle_phone_text("dev1", {"type": "screen_state", "state": "streaming"})
    session = hub.get("dev1")

    assert await hub.request_keyframe(session) is True
    assert await hub.request_keyframe(session) is False
    session.last_keyframe_request = time.monotonic() - 0.6
    assert await hub.request_keyframe(session) is True


@pytest.mark.asyncio
async def test_ack_accounting_resets_after_screen_ack():
    hub = ScreenHub()
    sent_phone: list[dict] = []

    async def fake_phone(text: str) -> None:
        sent_phone.append(json.loads(text))

    hub.phone_connected("dev1", fake_phone)
    await hub.handle_phone_text("dev1", {"type": "screen_state", "state": "streaming"})
    session = hub.get("dev1")

    p1 = _pkt(1, key=True, payload=b"a" * 100)
    await hub.handle_phone_binary("dev1", p1)
    assert session.unacked_bytes == len(p1)

    session.last_ack_at = time.monotonic() - 0.3
    p2 = _pkt(2, key=False, payload=b"b" * 50)
    await hub.handle_phone_binary("dev1", p2)

    acks = [m for m in sent_phone if m["type"] == "screen_ack"]
    assert len(acks) == 1
    assert acks[0]["bytes"] == len(p1) + len(p2)
    assert session.unacked_bytes == 0


@pytest.mark.asyncio
async def test_non_0x05_binary_ignored():
    hub = ScreenHub()
    await hub.handle_phone_text("dev1", {"type": "screen_state", "state": "streaming"})
    other = b"\x04\x00" + b"\x00" * 20
    await hub.handle_phone_binary("dev1", other)
    session = hub.get("dev1")
    assert session.protocol_errors == 0
    assert session.frames_forwarded == 0


def test_oversized_and_short_packets_rejected():
    with pytest.raises(PacketError):
        parse_screen_packet(b"\x05\x00\x00")
    with pytest.raises(PacketError):
        parse_screen_packet(struct.pack(">BBIQ", PACKET_TYPE_SCREEN, 0, 1, 0))
    oversized = struct.pack(">BBIQ", PACKET_TYPE_SCREEN, 0, 1, 0) + (b"x" * (MAX_PAYLOAD_BYTES + 1))
    assert len(oversized) == HEADER_SIZE + MAX_PAYLOAD_BYTES + 1
    with pytest.raises(PacketError):
        parse_screen_packet(oversized)


def test_unauthorized_viewer_closed_with_1008(local):
    with pytest.raises(WebSocketDisconnect) as exc_info:
        with local.websocket_connect("/api/phone/screen/ws?device=nonexistent"):
            pass
    assert exc_info.value.code == 1008


def test_revoked_device_loses_access_on_next_message(local, phone_token):
    device, token = phone_token
    with local.websocket_connect(f"/api/phone/screen/ws?device={device.id}&token={token}") as viewer_ws:
        assert viewer_ws.receive_json() == {"type": "screen_state", "state": "idle"}
        devices.revoke(get_connection(), device.id)
        viewer_ws.send_json({"type": "screen_keyframe"})
        with pytest.raises(WebSocketDisconnect) as exc_info:
            viewer_ws.receive_text()
        assert exc_info.value.code == 1008


def test_phone_disconnect_ends_session_with_link_lost(local, phone_token):
    device, token = phone_token
    with local.websocket_connect(f"/api/phone/screen/ws?device={device.id}") as viewer_ws:
        assert viewer_ws.receive_json() == {"type": "screen_state", "state": "idle"}
        with local.websocket_connect(f"/api/phone/ws?token={token}") as phone_ws:
            viewer_ws.send_json({"type": "screen_start"})
            assert viewer_ws.receive_json() == {"type": "screen_state", "state": "starting"}
            assert phone_ws.receive_json()["type"] == "screen_start"
            phone_ws.send_json({"type": "screen_state", "state": "streaming"})
            assert viewer_ws.receive_json() == {"type": "screen_state", "state": "streaming"}
        # phone_ws exited -> disconnected -> viewer receives final screen_state(ended, link_lost)
        final = viewer_ws.receive_json()
        assert final == {"type": "screen_state", "state": "ended", "reason": "link_lost"}

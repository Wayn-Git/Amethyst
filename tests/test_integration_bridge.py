"""Black-box ASGI + WebSocket + SSE integration tests for the phone bridge & remote APIs.

Covers the end-to-end integration contracts across pairing, immediate permission
activation over WS and SSE, wireless Apps mirror bridge fallback, >65 KB command
result completion (`photos.list`), and `/api/remote/applications/icon` caching.
"""

from __future__ import annotations

import glob
import json
from pathlib import Path

import pytest
from backend.api.main import BIND_HOST_ENV, app
from backend.db.connection import get_connection
from backend.phone import sync_hub
from backend.sync import devices
from fastapi.testclient import TestClient

pytestmark = pytest.mark.usefixtures("amethyst_home")


@pytest.fixture
def bound_wide(monkeypatch):
    monkeypatch.setenv(BIND_HOST_ENV, "0.0.0.0")


@pytest.fixture
def local(bound_wide):
    devices._auth_cache.clear()
    devices.close_pairing()
    with TestClient(app, client=("127.0.0.1", 51234)) as client:
        yield client
    devices._auth_cache.clear()
    devices.close_pairing()


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def test_pairing_open_claim_approve_and_phone_command_flow(local):
    opened = local.post("/api/devices/pair", json={"name": "Integration Pixel", "prefer_lan": True})
    assert opened.status_code == 200
    pair_secret = opened.json()["secret"]
    assert pair_secret

    offer = devices.build_request(pair_secret, "Integration Pixel", role="control")
    claimed = local.post("/api/pair/claim", json=offer)
    assert claimed.status_code == 200
    assert claimed.json()["refused"] == "pending_approval"
    request_id = claimed.json()["request_id"]

    pending = local.get("/api/devices/pending")
    assert pending.status_code == 200
    assert any(p["request_id"] == request_id for p in pending.json()["pending"])

    # While pending, GET /api/pair/claim reports pending_approval
    poll_pending = local.get(f"/api/pair/claim?request_id={request_id}")
    assert poll_pending.status_code == 200
    assert poll_pending.json()["refused"] == "pending_approval"

    approved = local.post(
        f"/api/devices/pending/{request_id}/approve",
        json={"permissions": {"phone": True, "files": True}},
    )
    assert approved.status_code == 200
    device_id = approved.json()["device_id"]

    poll_done = local.get(f"/api/pair/claim?request_id={request_id}")
    assert poll_done.status_code == 200
    credentials = devices.read_response(pair_secret, poll_done.json())
    assert credentials["device_id"] == device_id
    assert credentials["token"]
    assert credentials["permissions"]["phone"] is True

    status = local.get("/api/phone/status")
    assert status.status_code == 200
    assert any(d["id"] == device_id for d in status.json()["devices"])

    # Paired token immediately authenticates on /api/phone/commands/next
    nxt = local.get("/api/phone/commands/next", headers=_auth(credentials["token"]))
    assert nxt.status_code == 200


def test_patch_device_permissions_propagates_immediately_via_ws_and_sse(local):
    conn = get_connection()
    device, token = devices.register(
        conn, "Perm Phone", permissions={"phone": False, "files": False}
    )

    # Initially phone commands are forbidden without restart
    denied = local.post(
        "/api/phone/commands",
        json={"device_id": device.id, "op": "status.get", "payload": {}},
    )
    assert denied.status_code == 403

    q = sync_hub.subscribe()
    try:
        with local.websocket_connect(f"/api/remote/ws?token={token}") as rws:
            patched = local.patch(
                f"/api/devices/{device.id}/permissions",
                json={"permissions": {"phone": True, "files": True}},
            )
            assert patched.status_code == 200
            assert patched.json()["ok"] is True
            assert patched.json()["permissions"]["phone"] is True
            assert patched.json()["permissions"]["files"] is True

            # Immediate SSE / sync_hub propagation
            hub_events = []
            while not q.empty():
                hub_events.append(q.get_nowait())
            perm_ev = next(
                (
                    ev
                    for ev in hub_events
                    if ev.get("kind") == "device_permissions" and ev.get("device_id") == device.id
                ),
                None,
            )
            assert perm_ev is not None, (
                f"Expected device_permissions event on sync_hub, got {hub_events}"
            )
            assert perm_ev["payload"]["permissions"]["phone"] is True

            # Immediate WebSocket push over /api/remote/ws (skip initial connect snapshot)
            ws_msg = rws.receive_json()
            if ws_msg.get("type") == "sync_event" and ws_msg.get("event") == "snapshot":
                ws_msg = rws.receive_json()
            assert ws_msg.get("type") in {"permissions_updated", "sync_event"}
            if ws_msg.get("type") == "sync_event":
                assert ws_msg.get("event") == "permissions_updated"
                assert ws_msg.get("data", {}).get("permissions", {}).get("phone") is True
            else:
                assert ws_msg.get("permissions", {}).get("phone") is True

        # Command enqueue succeeds immediately after PATCH without restarting either side
        allowed = local.post(
            "/api/phone/commands",
            json={"device_id": device.id, "op": "status.get", "payload": {}},
        )
        assert allowed.status_code == 200
    finally:
        sync_hub.unsubscribe(q)


def test_phone_ws_receives_perm_ask_and_permissions_event_updates_state(local):
    conn = get_connection()
    device, token = devices.register(conn, "WS Perm Phone", permissions={"phone": True})

    q = sync_hub.subscribe()
    try:
        with local.websocket_connect(f"/api/phone/ws?token={token}") as pws:
            ask_resp = local.post(
                "/api/phone/permissions/ask",
                json={"device_id": device.id, "permission": "camera", "reason": "Webcam stream"},
            )
            assert ask_resp.status_code == 200
            cmd = ask_resp.json()["command"]
            assert cmd["op"] == "perm.ask"

            # Must arrive immediately over /api/phone/ws without HTTP polling
            pushed = pws.receive_json()
            assert pushed["type"] == "command"
            assert pushed["command"]["id"] == cmd["id"]
            assert pushed["command"]["op"] == "perm.ask"
            assert pushed["command"]["payload"]["permission"] == "camera"

            # Complete perm.ask over WS
            pws.send_text(
                json.dumps(
                    {
                        "type": "command_result",
                        "id": cmd["id"],
                        "result": {"requested": True, "camera": True},
                    }
                )
            )
            status = local.get(f"/api/phone/commands/{cmd['id']}?wait=2")
            assert status.status_code == 200
            assert status.json()["command"]["state"] == "done"

            # Phone pushes fresh permissions event over WS -> immediate state & SSE update
            pws.send_text(
                json.dumps(
                    {
                        "type": "events",
                        "events": [
                            {
                                "kind": "permissions",
                                "payload": {
                                    "camera": True,
                                    "media": True,
                                    "mediaFull": True,
                                    "mediaLimited": False,
                                    "notificationAccess": True,
                                },
                            }
                        ],
                    }
                )
            )
            # Ping/pong acts as a clean barrier ensuring WS events were processed
            pws.send_text(json.dumps({"type": "ping", "time": 123}))
            pong = pws.receive_json()
            assert pong["type"] == "pong"

        snap = local.get(f"/api/phone/state?device_id={device.id}")
        assert snap.status_code == 200
        perms = snap.json()["device"]["permissions"]
        assert perms["camera"] is True
        assert perms["media"] is True
        assert perms["notificationAccess"] is True

        events = []
        while not q.empty():
            events.append(q.get_nowait())
        assert any(
            e.get("kind") == "permissions"
            and e.get("device_id") == device.id
            and e.get("payload", {}).get("camera") is True
            for e in events
        )
    finally:
        sync_hub.unsubscribe(q)


def test_mirror_wireless_bridge_fallback_when_no_adb(local, monkeypatch):
    conn = get_connection()
    device, token = devices.register(conn, "Wireless Phone", permissions={"phone": True})
    monkeypatch.setattr("backend.phone.router._first_adb_serial", lambda: None)

    # Without any online phone or ADB, mirror request still fails with 400
    offline_resp = local.post(
        "/api/phone/mirror",
        json={"package": "com.example.notes", "app_name": "Notes", "device_id": device.id},
    )
    assert offline_resp.status_code == 400

    # With paired phone online on /api/phone/ws, mirror falls back to wireless bridge launch
    with local.websocket_connect(f"/api/phone/ws?token={token}") as pws:
        resp = local.post(
            "/api/phone/mirror",
            json={"package": "com.example.notes", "app_name": "Notes", "device_id": device.id},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["ok"] is True
        assert body["via"] == "bridge"
        assert body["package"] == "com.example.notes"

        pushed = pws.receive_json()
        assert pushed["type"] == "command"
        assert pushed["command"]["op"] == "apps.launch"
        assert pushed["command"]["payload"]["package"] == "com.example.notes"


def test_store_complete_large_photos_list_over_65kb(local):
    conn = get_connection()
    device, token = devices.register(conn, "Gallery Phone", permissions={"phone": True})

    large_items = [
        {
            "id": str(10000 + i),
            "name": f"IMG_20261225_{i:04d}.jpg",
            "size": 2_450_000 + i,
            "modified": 1735100000000 - i * 60_000,
            "dateTaken": 1735100000000 - i * 60_000,
            "bucket": "Download" if i % 5 == 0 else "Camera",
            "folder": "Downloads" if i % 5 == 0 else "Camera",
            "relativePath": "Download/" if i % 5 == 0 else "DCIM/Camera/",
            "kind": "image",
            "width": 4000,
            "height": 3000,
            "durationMs": 0,
            "contentUri": f"content://media/external/images/media/{10000 + i}",
        }
        for i in range(420)
    ]
    large_result = {
        "items": large_items,
        "albums": [
            {"name": "Camera", "count": 336},
            {"name": "Downloads", "bucket": "Download", "count": 84},
        ],
        "total": 420,
        "filteredTotal": 420,
        "offset": 0,
        "hasMore": False,
        "limited": False,
        "mediaFull": True,
    }
    serialized_len = len(json.dumps(large_result, separators=(",", ":")))
    assert serialized_len > 65_536

    queued = local.post(
        "/api/phone/commands",
        json={
            "device_id": device.id,
            "op": "photos.list",
            "payload": {"limit": 500, "offset": 0, "album": ""},
        },
    )
    assert queued.status_code == 200
    cmd_id = queued.json()["command"]["id"]

    claimed = local.get("/api/phone/commands/next", headers=_auth(token))
    assert claimed.status_code == 200
    assert claimed.json()["command"]["id"] == cmd_id

    answered = local.post(
        f"/api/phone/commands/{cmd_id}/result",
        headers=_auth(token),
        json={"result": large_result},
    )
    assert answered.status_code == 200

    final = local.get(f"/api/phone/commands/{cmd_id}")
    assert final.status_code == 200
    cmd = final.json()["command"]
    assert cmd["state"] == "done"
    assert len(cmd["result"]["items"]) == 420
    assert cmd["result"]["total"] == 420


def test_remote_application_icon_route_and_cache(local, monkeypatch):
    from backend.remote import system

    # Ensure simple-icons fixture exists in monorepo apps/web/node_modules
    simple_icons_dir = (
        Path(__file__).resolve().parents[1]
        / "apps"
        / "web"
        / "node_modules"
        / "simple-icons"
        / "icons"
    )
    if not (simple_icons_dir / "firefox.svg").is_file():
        pytest.skip("apps/web/node_modules/simple-icons/icons/firefox.svg not installed")

    # Clear icon cache if present so cold vs warm lookup is observable
    cache_obj = getattr(system, "_ICON_PATH_CACHE", None) or getattr(system, "_icon_cache", None)
    if isinstance(cache_obj, dict):
        cache_obj.clear()
    if hasattr(system.find_application_icon_path, "cache_clear"):
        system.find_application_icon_path.cache_clear()

    # Use a name that only lives in simple-icons to verify simple-icons path + caching
    simple_only = "simpleicons"
    if not (simple_icons_dir / f"{simple_only}.svg").is_file():
        simple_only = next(
            p.stem for p in sorted(simple_icons_dir.glob("*.svg")) if p.stem.startswith("1password")
        )

    glob_calls = 0
    real_glob = glob.glob

    def counting_glob(*args, **kwargs):
        nonlocal glob_calls
        glob_calls += 1
        return real_glob(*args, **kwargs)

    monkeypatch.setattr(system.glob, "glob", counting_glob)

    first = local.get(f"/api/remote/applications/icon?name={simple_only}")
    assert first.status_code == 200
    assert "svg" in first.headers.get("content-type", "")
    assert "max-age=" in first.headers.get("cache-control", "")

    calls_after_first = glob_calls
    second = local.get(f"/api/remote/applications/icon?name={simple_only}")
    assert second.status_code == 200
    assert glob_calls == calls_after_first, "Cached icon lookup must not re-scan filesystem globs"

    # Negative cache + traversal guard
    missing_url = "/api/remote/applications/icon?name=definitely-not-an-app-icon-xyz123"
    missing = local.get(missing_url)
    assert missing.status_code == 404
    calls_after_missing = glob_calls
    missing_again = local.get(missing_url)
    assert missing_again.status_code == 404
    assert glob_calls == calls_after_missing, (
        "Negative icon cache must prevent repeated recursive globs"
    )

    traversal = local.get("/api/remote/applications/icon?name=../../etc/passwd")
    assert traversal.status_code == 404

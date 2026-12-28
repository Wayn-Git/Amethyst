"""Tests for WS2: connectivity, immediate permission activation, wireless Apps launch."""

from __future__ import annotations

import asyncio
import json

import pytest
from backend.api.main import BIND_HOST_ENV, app
from backend.db.connection import get_connection
from backend.phone import store, sync_hub
from backend.sync import devices
from fastapi.testclient import TestClient

pytestmark = pytest.mark.usefixtures("amethyst_home")


@pytest.fixture
def local(monkeypatch):
    monkeypatch.setenv(BIND_HOST_ENV, "0.0.0.0")
    with TestClient(app, client=("127.0.0.1", 51234)) as client:
        yield client


def test_store_separates_payload_and_large_result_caps(local):
    conn = get_connection()
    device, token = devices.register(conn, "Large Result Phone", permissions={"phone": True})
    headers = {"Authorization": f"Bearer {token}"}

    # Enqueue still rejects > MAX_PAYLOAD_CHARS
    too_big_payload = {"text": "x" * (store.MAX_PAYLOAD_CHARS + 100)}
    r_bad_enq = local.post(
        "/api/phone/commands",
        json={"device_id": device.id, "op": "clipboard.set", "payload": too_big_payload},
    )
    assert r_bad_enq.status_code == 400

    # Complete accepts large results (> 65KB, < 2MB), e.g., large photos.list / apps.list
    queued = local.post(
        "/api/phone/commands",
        json={"device_id": device.id, "op": "photos.list", "payload": {"limit": 500, "offset": 0}},
    )
    assert queued.status_code == 200
    cmd_id = queued.json()["command"]["id"]
    claimed = local.get("/api/phone/commands/next", headers=headers)
    assert claimed.json()["command"]["id"] == cmd_id

    large_items = [
        {"id": str(i), "name": f"IMG_{i:05d}.jpg", "bucket": "Camera"} for i in range(1500)
    ]
    encoded_len = len(json.dumps({"items": large_items}, separators=(",", ":")))
    assert encoded_len > store.MAX_PAYLOAD_CHARS

    res_ok = local.post(
        f"/api/phone/commands/{cmd_id}/result",
        headers=headers,
        json={"result": {"items": large_items, "total": 1500, "offset": 0, "hasMore": False}},
    )
    assert res_ok.status_code == 200

    # Still enforces MAX_RESULT_CHARS ceiling (> 2MB rejected with 413)
    q2 = local.post(
        "/api/phone/commands",
        json={"device_id": device.id, "op": "photos.list", "payload": {"limit": 10}},
    ).json()["command"]["id"]
    local.get("/api/phone/commands/next", headers=headers)
    oversized = local.post(
        f"/api/phone/commands/{q2}/result",
        headers=headers,
        json={"result": {"blob": "a" * (store.MAX_RESULT_CHARS + 100)}},
    )
    assert oversized.status_code == 413


def test_photos_list_pagination_and_validation(local):
    conn = get_connection()
    device, _ = devices.register(conn, "Paged Photos Phone", permissions={"phone": True})

    ok = local.post(
        "/api/phone/commands",
        json={
            "device_id": device.id,
            "op": "photos.list",
            "payload": {"limit": 1000, "offset": 240, "album": "Downloads"},
        },
    )
    assert ok.status_code == 200
    assert ok.json()["command"]["payload"] == {
        "limit": 1000,
        "offset": 240,
        "album": "Downloads",
    }

    bad_offset = local.post(
        "/api/phone/commands",
        json={"device_id": device.id, "op": "photos.list", "payload": {"limit": 50, "offset": -1}},
    )
    assert bad_offset.status_code == 400

    bad_limit = local.post(
        "/api/phone/commands",
        json={"device_id": device.id, "op": "photos.list", "payload": {"limit": 1001, "offset": 0}},
    )
    assert bad_limit.status_code == 400


def test_sync_hub_grace_period_and_notifications_snapshot(local):
    assert sync_hub.WS_RECONNECT_GRACE_SECONDS >= 15.0

    conn = get_connection()
    device, token = devices.register(conn, "Grace Phone", permissions={"phone": True})

    q = sync_hub.subscribe()
    try:
        resp = local.post(
            "/api/phone/events",
            headers={"Authorization": f"Bearer {token}"},
            json={
                "events": [
                    {
                        "kind": "notifications_snapshot",
                        "payload": {
                            "listenerConnected": True,
                            "items": [
                                {"key": "k1", "title": "Hello", "text": "World"},
                                {"key": "k2", "title": "Code", "text": "998877"},
                            ],
                        },
                    }
                ]
            },
        )
        assert resp.status_code == 200
        assert resp.json()["accepted"] == 1

        snap = local.get(f"/api/phone/state?device_id={device.id}").json()
        assert len(snap["device"]["notifications"]) == 2
        assert snap["device"]["permissions"]["notificationListenerConnected"] is True

        seen_kinds = []
        while not q.empty():
            seen_kinds.append(q.get_nowait()["kind"])
        assert "notifications_snapshot" in seen_kinds
    finally:
        sync_hub.unsubscribe(q)


def test_immediate_permission_activation_over_ws_and_auth_cache(local):
    conn = get_connection()
    device, token = devices.register(
        conn, "Perm Phone", permissions={"phone": False, "audio": False}
    )

    # Initially phone route is forbidden
    deny = local.get("/api/phone/commands/next", headers={"Authorization": f"Bearer {token}"})
    assert deny.status_code == 403

    q = sync_hub.subscribe()
    try:
        ws_url = f"/api/remote/ws?token={token}&client=app.amethyst.companion"
        with local.websocket_connect(ws_url) as rws:
            # Consume initial snapshot frame
            snap_msg = json.loads(rws.receive_text())
            assert snap_msg["event"] == "snapshot"

            # Grant phone permission via PATCH /api/devices/{id}/permissions
            patch_res = local.patch(
                f"/api/devices/{device.id}/permissions",
                json={"permissions": {"phone": True}},
            )
            assert patch_res.status_code == 200
            assert patch_res.json()["permissions"]["phone"] is True

            # Active /api/remote/ws receives immediate permissions_updated push
            pushed = json.loads(rws.receive_text())
            assert pushed["type"] == "permissions_updated"
            assert pushed["permissions"]["phone"] is True

        # Auth cache invalidated immediately: /api/phone/commands/next succeeds right away
        next_res = local.get(
            "/api/phone/commands/next", headers={"Authorization": f"Bearer {token}"}
        )
        assert next_res.status_code == 200

        # SSE stream also received device_permissions event
        sse_events = []
        while not q.empty():
            sse_events.append(q.get_nowait())
        perm_ev = next(
            (
                e
                for e in sse_events
                if e["kind"] == "device_permissions" and e["device_id"] == device.id
            ),
            None,
        )
        assert perm_ev is not None
        assert perm_ev["payload"]["permissions"]["phone"] is True
    finally:
        sync_hub.unsubscribe(q)


def test_phone_ws_receives_ask_permission_and_permissions_updated(local):
    conn = get_connection()
    device, token = devices.register(conn, "WS Perm Phone", permissions={"phone": True})

    ws_url = f"/api/phone/ws?token={token}&client=app.amethyst.companion"
    with local.websocket_connect(ws_url) as pws:
        ask_res = local.post(
            "/api/phone/permissions/ask",
            json={"device_id": device.id, "permission": "media", "reason": "Browse photos"},
        )
        assert ask_res.status_code == 200
        cmd_id = ask_res.json()["command"]["id"]

        ws_cmd = json.loads(pws.receive_text())
        assert ws_cmd["type"] == "command"
        assert ws_cmd["command"]["id"] == cmd_id
        assert ws_cmd["command"]["op"] == "perm.ask"

        # Command was marked running so HTTP poller cannot double-claim it
        polled = local.get(
            "/api/phone/commands/next", headers={"Authorization": f"Bearer {token}"}
        ).json()
        assert polled["command"] is None

        # PATCH permissions pushes permissions_updated to /api/phone/ws as well
        patch_res = local.patch(
            f"/api/devices/{device.id}/permissions",
            json={"permissions": {"webcam": True}},
        )
        assert patch_res.status_code == 200
        ws_perm = json.loads(pws.receive_text())
        assert ws_perm["type"] == "permissions_updated"
        assert ws_perm["permissions"]["webcam"] is True


def test_wireless_apps_mirror_launches_via_bridge_without_adb(local, monkeypatch):
    conn = get_connection()
    device, token = devices.register(conn, "Wireless Apps Phone", permissions={"phone": True})
    monkeypatch.setattr("backend.phone.router._first_adb_serial", lambda: None)
    monkeypatch.setattr("backend.phone.router.shutil.which", lambda _: None)

    # When offline and no ADB, returns 400
    sync_hub.mark_device_offline(device.id, reason="test_offline")
    offline_res = local.post(
        "/api/phone/mirror",
        json={"package": "com.example.notes", "app_name": "Notes", "device_id": device.id},
    )
    assert offline_res.status_code == 400

    # When online over wireless /api/phone/ws without ADB, pushes apps.launch via bridge
    ws_url = f"/api/phone/ws?token={token}&client=app.amethyst.companion"
    with local.websocket_connect(ws_url) as pws:
        res = local.post(
            "/api/phone/mirror",
            json={
                "package": "com.example.notes",
                "app_name": "Notes",
                "new_display": True,
                "device_id": device.id,
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["ok"] is True
        assert body["via"] == "bridge"
        assert body["package"] == "com.example.notes"
        assert body["launched"] is True
        assert body["mirrorAvailable"] is True

        ws_cmd = json.loads(pws.receive_text())
        assert ws_cmd["type"] == "command"
        assert ws_cmd["command"]["op"] == "apps.launch"
        assert ws_cmd["command"]["payload"]["package"] == "com.example.notes"


def test_sync_hub_grace_timeout_marks_truly_dead_device_offline():
    async def _run():
        dev_id = "grace-timeout-dev"
        sync_hub._device_channels.pop(dev_id, None)
        sync_hub._device_states.pop(dev_id, None)
        sync_hub._device_manually_offline.discard(dev_id)

        orig_grace = sync_hub.WS_RECONNECT_GRACE_SECONDS
        sync_hub.WS_RECONNECT_GRACE_SECONDS = 0.05
        try:
            sync_hub.mark_channel_connected(dev_id, "phone_ws")
            assert sync_hub.is_device_online(dev_id) is True

            # Disconnect channel without HTTP heartbeat -> stays online briefly during grace
            sync_hub._device_states[dev_id]["last_seen"] = 0.0
            sync_hub.mark_channel_disconnected(dev_id, "phone_ws")
            assert (
                sync_hub.is_device_online(dev_id) is False
                or sync_hub._offline_grace_handles.get(dev_id) is not None
            )

            await asyncio.sleep(0.08)
            assert sync_hub.is_device_online(dev_id) is False
        finally:
            sync_hub.WS_RECONNECT_GRACE_SECONDS = orig_grace
            sync_hub._cancel_offline_grace(dev_id)
            sync_hub._device_channels.pop(dev_id, None)
            sync_hub._device_states.pop(dev_id, None)

    asyncio.run(_run())


def test_adb_pair_endpoint_and_wireless_discovery(local, monkeypatch):
    from backend.phone import router as phone_router

    monkeypatch.setattr(phone_router, "_find_adb_bin", lambda: "/usr/bin/adb")
    calls = []

    class Proc:
        def __init__(self, returncode=0, stdout="", stderr=""):
            self.returncode = returncode
            self.stdout = stdout
            self.stderr = stderr

    paired_devices_out = "List of devices attached\n\n"

    def fake_run(cmd, **_kwargs):
        nonlocal paired_devices_out
        calls.append(list(cmd))
        sub = cmd[1] if len(cmd) > 1 else ""
        if sub == "pair":
            return Proc(0, "Successfully paired to 192.168.1.42:37123")
        if sub == "connect":
            paired_devices_out = "List of devices attached\n192.168.1.42:40555\tdevice\n"
            return Proc(0, "connected to 192.168.1.42:40555")
        if sub == "devices":
            return Proc(0, paired_devices_out)
        if sub == "mdns":
            return Proc(0, "adb-xyz\t_adb-tls-connect._tcp.\t192.168.1.42:40555\n")
        return Proc(0, "")

    monkeypatch.setattr(phone_router.subprocess, "run", fake_run)

    res = local.post(
        "/api/phone/adb/pair",
        json={"host": "192.168.1.42", "port": 37123, "code": "123456", "connect_port": 40555},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is True
    assert body["serial"] == "192.168.1.42:40555"
    assert any(c[:3] == ["/usr/bin/adb", "pair", "192.168.1.42:37123"] for c in calls)
    assert any(c[:3] == ["/usr/bin/adb", "connect", "192.168.1.42:40555"] for c in calls)


def test_adb_status_enable_wireless_and_code_only_pair(local, monkeypatch):
    from backend.phone import router as phone_router

    conn = get_connection()
    device, token = devices.register(conn, "Beginner ADB Phone", permissions={"phone": True})
    monkeypatch.setattr(phone_router, "_find_adb_bin", lambda: "/usr/bin/adb")
    monkeypatch.setattr(phone_router.shutil, "which", lambda name: "/usr/bin/scrcpy" if name == "scrcpy" else None)
    monkeypatch.setattr(phone_router.time, "sleep", lambda _s: None)

    sync_hub.record_events(
        device.id,
        [
            {"kind": "connectivity", "payload": {"connected": True, "type": "WIFI", "wifi": True, "wifiIp": "192.168.1.77"}},
            {"kind": "permissions", "payload": {"phone": True, "developerOptions": True, "wirelessDebug": False}},
        ],
    )

    state = {"usb": True, "wifi": False}

    class Proc:
        def __init__(self, returncode=0, stdout="", stderr=""):
            self.returncode = returncode
            self.stdout = stdout
            self.stderr = stderr

    def fake_run(cmd, **_kwargs):
        sub = cmd[1] if len(cmd) > 1 else ""
        if cmd[1:3] == ["-s", "USB123"] and len(cmd) > 3 and cmd[3] == "tcpip":
            return Proc(0, "restarting in TCP mode port: 5555")
        if sub == "connect" and cmd[2] == "192.168.1.77:5555":
            state["wifi"] = True
            return Proc(0, "connected to 192.168.1.77:5555")
        if sub == "connect" and cmd[2] == "192.168.1.77:40111":
            state["wifi"] = True
            return Proc(0, "connected to 192.168.1.77:40111")
        if sub == "pair" and cmd[2] == "192.168.1.77:37999" and cmd[3] == "654321":
            return Proc(0, "Successfully paired to 192.168.1.77:37999")
        if sub == "devices":
            lines = ["List of devices attached"]
            if state["usb"]:
                lines.append("USB123\tdevice model:Pixel_9" if "-l" in cmd else "USB123\tdevice")
            if state["wifi"]:
                target = "192.168.1.77:40111" if not state["usb"] else "192.168.1.77:5555"
                lines.append(f"{target}\tdevice" if "-l" in cmd else f"{target}\tdevice")
            return Proc(0, "\n".join(lines) + "\n")
        if sub == "mdns":
            return Proc(
                0,
                "adb-pair-1\t_adb-tls-pairing._tcp.\t192.168.1.77:37999\n"
                "adb-conn-1\t_adb-tls-connect._tcp.\t192.168.1.77:40111\n",
            )
        return Proc(0, "")

    monkeypatch.setattr(phone_router.subprocess, "run", fake_run)

    # 1. Phone bearer cannot read local ADB endpoints
    assert local.get("/api/phone/adb/status", headers={"Authorization": f"Bearer {token}"}).status_code == 403

    # 2. Local ADB status detects USB + pairing mDNS + phone flags without auto-connecting (auto_connect=false)
    st = local.get(f"/api/phone/adb/status?device_id={device.id}&auto_connect=false")
    assert st.status_code == 200
    st_json = st.json()
    assert st_json["mode"] == "ready_usb"
    assert st_json["usbSerial"] == "USB123"
    assert st_json["phoneIp"] == "192.168.1.77"
    assert st_json["pairSuggestion"]["port"] == 37999
    assert st_json["phoneFlags"]["developerOptions"] is True

    # 3. One-click USB -> Wireless switches USB ADB to 192.168.1.77:5555
    en = local.post("/api/phone/adb/enable-wireless", json={"device_id": device.id})
    assert en.status_code == 200
    assert en.json()["serial"] == "192.168.1.77:5555"

    # 4. Code-only mDNS pair (no host/port supplied) resolves _adb-tls-pairing._tcp automatically
    state["usb"] = False
    state["wifi"] = False
    pair_res = local.post("/api/phone/adb/pair", json={"code": "654321", "device_id": device.id})
    assert pair_res.status_code == 200
    assert pair_res.json()["pairedTarget"] == "192.168.1.77:37999"
    assert pair_res.json()["serial"] == "192.168.1.77:40111"

    # 5. Open-settings queues perm.ask wireless command cleanly
    op_res = local.post("/api/phone/adb/open-settings", json={"device_id": device.id})
    assert op_res.status_code == 200
    claimed = local.get("/api/phone/commands/next", headers={"Authorization": f"Bearer {token}"})
    assert claimed.status_code == 200
    cmd = claimed.json()["command"]
    assert cmd["op"] == "perm.ask"
    assert cmd["payload"]["permission"] == "wireless"


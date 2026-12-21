"""The native phone bridge: queue discipline, permissions, and event bounds.

These pin the parts that decide whether a phone can be driven safely from the
desktop -- an unlisted operation is refused, a command older than its TTL is
never executed, a phone without the `phone` grant cannot claim anything, and
only this machine can queue or read.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from backend.api.main import BIND_HOST_ENV, app
from backend.db.connection import get_connection
from backend.phone import store, sync_hub
from backend.sync import devices

pytestmark = pytest.mark.usefixtures("amethyst_home")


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
    device, token = devices.register(conn, "Pixel test", permissions={"phone": True})
    return device, token


def _phone(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def test_local_queue_lifecycle(local, phone_token):
    device, token = phone_token
    queued = local.post(
        "/api/phone/commands",
        json={"device_id": device.id, "op": "clipboard.get", "payload": {}},
    )
    assert queued.status_code == 200
    command = queued.json()["command"]
    assert command["state"] == "pending"

    claimed = local.get("/api/phone/commands/next", headers=_phone(token))
    print("BODY", claimed.text)
    assert claimed.status_code == 200
    body = claimed.json()["command"]
    assert body["id"] == command["id"]
    assert body["op"] == "clipboard.get"

    answered = local.post(
        f"/api/phone/commands/{command['id']}/result",
        headers=_phone(token),
        json={"result": {"text": "copied"}},
    )
    assert answered.status_code == 200

    final = local.get(f"/api/phone/commands/{command['id']}")
    assert final.status_code == 200
    assert final.json()["command"]["state"] == "done"
    assert final.json()["command"]["result"] == {"text": "copied"}


def test_second_claim_gets_nothing(local, phone_token):
    device, token = phone_token
    local.post(
        "/api/phone/commands",
        json={"device_id": device.id, "op": "status.get", "payload": {}},
    )
    assert local.get("/api/phone/commands/next", headers=_phone(token)).json()["command"]
    assert local.get("/api/phone/commands/next", headers=_phone(token)).json()["command"] is None


def test_unlisted_operation_is_refused(local, phone_token):
    device, _ = phone_token
    response = local.post(
        "/api/phone/commands",
        json={"device_id": device.id, "op": "shell.run", "payload": {"cmd": "id"}},
    )
    assert response.status_code == 400
    assert "Unknown phone operation" in response.json()["detail"]


def test_unexpected_field_is_refused(local, phone_token):
    device, _ = phone_token
    response = local.post(
        "/api/phone/commands",
        json={"device_id": device.id, "op": "ring", "payload": {"on": True, "loud": True}},
    )
    assert response.status_code == 400


def test_control_value_bounds(local, phone_token):
    device, _ = phone_token
    too_loud = local.post(
        "/api/phone/commands",
        json={
            "device_id": device.id,
            "op": "control.set",
            "payload": {"name": "volume", "value": 140},
        },
    )
    assert too_loud.status_code == 400
    unknown = local.post(
        "/api/phone/commands",
        json={
            "device_id": device.id,
            "op": "control.set",
            "payload": {"name": "laser", "value": True},
        },
    )
    assert unknown.status_code == 400


def test_phone_without_grant_cannot_be_queued_for(local):
    conn = get_connection()
    device, token = devices.register(conn, "Old phone", permissions={"phone": False})
    response = local.post(
        "/api/phone/commands",
        json={"device_id": device.id, "op": "ring", "payload": {"on": True}},
    )
    assert response.status_code == 403
    assert local.get("/api/phone/commands/next", headers=_phone(token)).status_code == 403


def test_remote_caller_cannot_queue(bound_wide, phone_token):
    device, _ = phone_token
    with TestClient(app, client=("192.168.1.50", 51234)) as remote:
        response = remote.post(
            "/api/phone/commands",
            json={"device_id": device.id, "op": "ring", "payload": {"on": True}},
        )
    assert response.status_code == 403


def test_command_expires_before_claim():
    conn = get_connection()
    device, _ = devices.register(conn, "Pixel test", permissions={"phone": True})
    store.enqueue(conn, device.id, "ring", {"on": True}, ttl=-1)
    assert store.claim_next(conn, device.id) is None


def test_results_for_another_phone_are_refused(local, phone_token):
    device, _ = phone_token
    conn = get_connection()
    other, other_token = devices.register(conn, "Other", permissions={"phone": True})
    command = local.post(
        "/api/phone/commands",
        json={"device_id": device.id, "op": "status.get", "payload": {}},
    ).json()["command"]
    response = local.post(
        f"/api/phone/commands/{command['id']}/result",
        headers=_phone(other_token),
        json={"result": {}},
    )
    assert response.status_code == 404


def test_events_are_bounded_and_drained(local, phone_token):
    _, token = phone_token
    posted = local.post(
        "/api/phone/events",
        headers=_phone(token),
        json={
            "events": [
                {"kind": "battery", "payload": {"level": 80, "charging": True}},
                {"kind": "made-up", "payload": {"x": 1}},
            ]
        },
    )
    assert posted.status_code == 200
    assert posted.json()["accepted"] == 1

    drained = local.get("/api/phone/events")
    assert drained.status_code == 200
    events = drained.json()["events"]
    assert [event["kind"] for event in events] == ["battery"]
    assert local.get("/api/phone/events").json()["events"] == []


def test_remote_caller_cannot_read_events(bound_wide):
    with TestClient(app, client=("192.168.1.50", 51234)) as remote:
        assert remote.get("/api/phone/events").status_code == 403


def test_status_lists_paired_phones(local, phone_token):
    device, _ = phone_token
    body = local.get("/api/phone/status").json()
    assert any(peer["id"] == device.id for peer in body["devices"])
    assert body["in_flight"] == 0


def test_phone_can_upload_a_transfer_file(local, phone_token, tmp_path, monkeypatch):
    from backend.remote import files as transfer

    monkeypatch.setattr(transfer, "TRANSFER_DIR", tmp_path / "transfers")
    _, token = phone_token
    uploaded = local.post(
        "/api/phone/files",
        headers=_phone(token),
        files={"file": ("note.txt", b"hello from the phone", "text/plain")},
    )
    assert uploaded.status_code == 200
    assert uploaded.json()["name"] == "note.txt"

    listed = local.get("/api/phone/files")
    assert listed.status_code == 200
    assert [item["name"] for item in listed.json()["files"]] == ["note.txt"]


def test_file_upload_needs_a_phone_token(local):
    response = local.post(
        "/api/phone/files",
        files={"file": ("note.txt", b"nope", "text/plain")},
    )
    assert response.status_code == 403


def test_live_sync_state_updates_on_events_and_command_results(local, phone_token):
    device, token = phone_token
    posted = local.post(
        "/api/phone/events",
        headers=_phone(token),
        json={
            "events": [
                {"kind": "battery", "payload": {"level": 82, "charging": True}},
                {"kind": "clipboard", "payload": {"text": "copied-on-phone"}},
                {"kind": "notification", "payload": {"key": "n-1", "title": "Code 123456", "text": "Use 123456"}},
            ]
        },
    )
    assert posted.status_code == 200
    assert posted.json()["accepted"] == 3

    snap = local.get(f"/api/phone/state?device_id={device.id}")
    assert snap.status_code == 200
    data = snap.json()
    assert data["device"]["battery"]["level"] == 82
    assert data["device"]["clipboard"] == "copied-on-phone"
    assert [n["key"] for n in data["device"]["notifications"]] == ["n-1"]

    # Completing perm.check updates live permissions snapshot immediately
    queued = local.post(
        "/api/phone/commands",
        json={"device_id": device.id, "op": "perm.check", "payload": {}},
    )
    assert queued.status_code == 200
    cid = queued.json()["command"]["id"]
    claimed = local.get("/api/phone/commands/next", headers=_phone(token))
    assert claimed.json()["command"]["id"] == cid
    done = local.post(
        f"/api/phone/commands/{cid}/result",
        headers=_phone(token),
        json={"result": {"notificationAccess": True, "camera": False}},
    )
    assert done.status_code == 200

    snap2 = local.get(f"/api/phone/state?device_id={device.id}").json()
    assert snap2["device"]["permissions"]["notificationAccess"] is True
    assert snap2["device"]["permissions"]["camera"] is False


def test_permission_ask_endpoint_queues_perm_ask(local, phone_token):
    device, token = phone_token
    resp = local.post(
        "/api/phone/permissions/ask",
        json={"device_id": device.id, "permission": "notification_access", "reason": "Mirror phone alerts"},
    )
    assert resp.status_code == 200
    cmd = resp.json()["command"]
    assert cmd["op"] == "perm.ask"
    assert cmd["payload"]["permission"] == "notification_access"

    claimed = local.get("/api/phone/commands/next", headers=_phone(token))
    assert claimed.status_code == 200
    assert claimed.json()["command"]["op"] == "perm.ask"

    missing = local.post(
        "/api/phone/permissions/ask",
        json={"device_id": "nonexistent-device", "permission": "camera"},
    )
    assert missing.status_code == 404


def test_sse_events_stream_emits_snapshot_and_sync_hub_pushes(local, phone_token):
    device, token = phone_token
    q = sync_hub.subscribe()
    try:
        local.post(
            "/api/phone/events",
            headers=_phone(token),
            json={"events": [{"kind": "battery", "payload": {"level": 67, "charging": False}}]},
        )
        events = []
        while not q.empty():
            events.append(q.get_nowait())
        battery = next((m for m in events if m["kind"] == "battery"), None)
        assert battery is not None
        assert battery["device_id"] == device.id
        assert battery["payload"]["level"] == 67
    finally:
        sync_hub.unsubscribe(q)

    res = local.get(f"/api/phone/events/stream?device_id={device.id}&once=true")
    assert res.status_code == 200
    assert "text/event-stream" in res.headers.get("content-type", "")
    assert "event: snapshot" in res.text
    assert '"level":67' in res.text


def test_new_dock_ops_allowed_and_validated(local, phone_token):
    device, _ = phone_token
    for op, payload in (
        ("apps.icons", {"packages": "com.android.chrome,org.mozilla.firefox"}),
        ("apps.launch", {"package": "com.android.chrome"}),
        ("photos.list", {"limit": 60, "album": "Camera"}),
        ("audio.speaker", {"on": True}),
        ("audio.mic", {"on": False}),
    ):
        res = local.post("/api/phone/commands", json={"device_id": device.id, "op": op, "payload": payload})
        assert res.status_code == 200, op
        assert res.json()["command"]["op"] == op

    bad = local.post("/api/phone/commands", json={"device_id": device.id, "op": "apps.launch", "payload": {"package": ""}})
    assert bad.status_code == 400


def test_phone_sound_prefs_gate_notification_chime(local, phone_token, monkeypatch):
    _, token = phone_token
    played: list[int] = []

    monkeypatch.setattr("backend.remote.audio.play_notification_chime", lambda vol=100: played.append(vol) or True)

    off = local.post("/api/phone/sound", json={"enabled": False, "volume": 45})
    assert off.status_code == 200
    assert off.json() == {"enabled": False, "volume": 45}

    local.post("/api/phone/events", headers=_phone(token), json={"events": [{"kind": "notification_sound", "payload": {}}]})
    assert played == []

    on = local.post("/api/phone/sound", json={"enabled": True, "volume": 72})
    assert on.status_code == 200
    local.post("/api/phone/events", headers=_phone(token), json={"events": [{"kind": "notification_sound", "payload": {}}]})
    assert played == [72]

    # Restore default state for other tests
    local.post("/api/phone/sound", json={"enabled": True, "volume": 100})


def test_controls_event_syncs_state_and_ringer_mode_validates(local, phone_token):
    device, token = phone_token
    resp = local.post(
        "/api/phone/events",
        headers=_phone(token),
        json={"events": [{"kind": "controls", "payload": {"volumePercent": 42, "brightness": 180, "ringerMode": "vibrate"}}]},
    )
    assert resp.status_code == 200
    snap = local.get(f"/api/phone/state?device_id={device.id}").json()
    assert snap["device"]["controls"]["volumePercent"] == 42
    assert snap["device"]["controls"]["ringerMode"] == "vibrate"

    ok_ringer = local.post(
        "/api/phone/commands",
        json={"device_id": device.id, "op": "control.set", "payload": {"name": "ringerMode", "value": "silent"}},
    )
    assert ok_ringer.status_code == 200
    bad_ringer = local.post(
        "/api/phone/commands",
        json={"device_id": device.id, "op": "control.set", "payload": {"name": "ringerMode", "value": "loud"}},
    )
    assert bad_ringer.status_code == 400


def test_apps_limit_and_touch_input_routes(local, phone_token, monkeypatch):
    device, _ = phone_token
    ok_apps = local.post("/api/phone/commands", json={"device_id": device.id, "op": "apps.list", "payload": {"limit": 1000}})
    assert ok_apps.status_code == 200

    monkeypatch.setattr("backend.phone.router._first_adb_serial", lambda: None)
    queued = local.post(
        "/api/phone/input",
        json={"action": "tap", "x": 0.5, "y": 0.5, "device_id": device.id},
    )
    assert queued.status_code == 200
    assert queued.json()["via"] == "bridge"

    monkeypatch.setattr("backend.phone.router._first_adb_serial", lambda: "TESTSERIAL")
    monkeypatch.setattr("backend.phone.router.shutil.which", lambda name: "/usr/bin/scrcpy" if name == "scrcpy" else None)
    bad_pkg = local.post("/api/phone/mirror", json={"package": "bad package; rm -rf"})
    assert bad_pkg.status_code == 400


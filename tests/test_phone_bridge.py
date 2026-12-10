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
from backend.phone import store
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

"""What a caller that is not this machine can reach.

`amethyst serve --host 0.0.0.0` used to print a warning and then publish the
whole API -- the shell, the files, the mail -- on the local network. The reason
people pass that flag is that they want their phone to open Amethyst, which
means the warning was aimed squarely at the person with the best reason to
ignore it.

These pin the surface that answers a remote peer, and -- just as importantly --
that nothing changed for the loopback caller the desktop is.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from backend.api.main import BIND_HOST_ENV, app
from backend.sync import devices

pytestmark = pytest.mark.usefixtures("amethyst_home")


@pytest.fixture
def bound_wide(monkeypatch):
    """`amethyst serve --host 0.0.0.0`, which is the only case the guard runs in.

    Bound to loopback the operating system is already the boundary and the guard
    stands down -- so a test of it has to say which server this is.
    """
    monkeypatch.setenv(BIND_HOST_ENV, "0.0.0.0")


@pytest.fixture
def local(bound_wide):
    """The desktop, on a machine that happens to be bound wide."""
    with TestClient(app, client=("127.0.0.1", 51234)) as c:
        yield c


@pytest.fixture
def remote(bound_wide):
    """A phone on the same network."""
    with TestClient(app, client=("192.168.1.50", 51234)) as c:
        yield c


def test_a_remote_caller_cannot_reach_the_api(remote):
    blocked = remote.get("/api/conversations")
    assert blocked.status_code == 403
    # 403 rather than 404: a misconfiguration should not read as a bug in the
    # client, and the message has to say what to do instead.
    assert "loopback" in blocked.json()["detail"]


def test_a_remote_caller_can_still_ask_whether_a_backend_exists(remote):
    """The interface decides whether to show the workbench or the pairing screen
    on this one call, so blocking it would make a phone unable to tell a machine
    that refuses it from one that is not there."""
    assert remote.get("/api/ping").status_code == 200


def test_loopback_is_untouched(local):
    """The desktop is the whole existing product. Nothing here may change it."""
    assert local.get("/api/conversations").status_code == 200
    assert local.get("/api/ping").status_code == 200


def test_a_loopback_bound_server_does_not_guard_at_all():
    """The default, and every other test in this suite. Nothing off-machine can
    open a socket to a loopback-bound port, so a guard here could only ever
    refuse a request that came from this machine."""
    with TestClient(app, client=("192.168.1.50", 51234)) as c:
        assert c.get("/api/conversations").status_code == 200


def test_a_remote_caller_may_complete_a_pairing_it_has_the_code_for(remote):
    """Unauthenticated by necessity -- a device with no credential is what this
    exists to give one to -- and safe because the 160-bit secret from the QR
    code is the only thing that opens the envelope."""
    secret, _ = devices.open_pairing(name_hint="a phone")
    answer = remote.post("/api/pair/claim", json=devices.build_request(secret, "a phone"))
    assert answer.status_code == 200
    res = answer.json()
    assert res.get("refused") == "pending_approval"
    req_id = res["request_id"]

    # Desktop user approves the request
    from backend.db.connection import get_connection

    devices.approve_pending(get_connection(), req_id)

    # Phone polls and retrieves the approved sealed credentials
    poll = remote.get(f"/api/pair/claim?request_id={req_id}")
    assert poll.status_code == 200
    opened = devices.read_response(secret, poll.json())
    assert opened["device_id"]
    assert opened["token"]
    assert opened["group_key"]


def test_a_remote_caller_with_the_wrong_code_pairs_nothing(remote):
    from backend.sync import crypto

    devices.open_pairing()
    refused = remote.post(
        "/api/pair/claim", json=devices.build_request(crypto.new_pair_secret(), "attacker")
    )
    assert refused.status_code == 404


def test_an_expired_code_says_so_rather_than_timing_out(remote):
    secret, _ = devices.open_pairing()
    devices._open_pairing.opened_at -= devices.PAIRING_TTL_SECONDS + 1
    gone = remote.post("/api/pair/claim", json=devices.build_request(secret, "late"))
    assert gone.status_code == 410


def test_a_claimed_code_is_single_use(remote):
    secret, _ = devices.open_pairing()
    first = remote.post("/api/pair/claim", json=devices.build_request(secret, "first"))
    assert first.status_code == 200
    second = remote.post("/api/pair/claim", json=devices.build_request(secret, "second"))
    assert second.status_code in (404, 410)


def test_a_remote_caller_cannot_open_the_terminal(remote):
    """The PTY is the sharpest thing on this surface. A WebSocket says no by
    closing before it accepts, which is what the client sees as a refusal
    rather than a shell."""
    from starlette.websockets import WebSocketDisconnect

    with pytest.raises(WebSocketDisconnect):
        with remote.websocket_connect("/api/terminal/ws"):
            pass


def test_the_desktop_can_still_open_the_terminal(local):
    with local.websocket_connect("/api/terminal/ws") as ws:
        # Whatever it says first, it accepted -- which is the difference being
        # asserted here.
        assert ws.receive_json() is not None


def test_remote_fs_confinement_and_newly_allowed_companion_routes(remote, monkeypatch, tmp_path):
    from backend.db.connection import get_connection
    from backend.remote import files as remote_files
    from backend.sync import crypto

    home = tmp_path.resolve()
    docs = home / "Documents"
    docs.mkdir()
    sample = docs / "note.txt"
    sample.write_text("hello amethyst", encoding="utf-8")
    hidden = home / ".secret"
    hidden.write_text("hidden", encoding="utf-8")
    monkeypatch.setattr(remote_files, "_HOME_ROOT", home)

    secret, _ = devices.open_pairing(name_hint="phone")
    req = remote.post("/api/pair/claim", json=devices.build_request(secret, "phone")).json()
    devices.approve_pending(
        get_connection(),
        req["request_id"],
        permissions={"agent": True, "library": True, "files": True},
    )
    poll = remote.get(f"/api/pair/claim?request_id={req['request_id']}").json()
    creds = devices.read_response(secret, poll)
    headers = {"Authorization": f"Bearer {creds['token']}"}

    # Companion routes for Phase 2 tabs & preferences
    assert remote.get("/api/preferences", headers=headers).status_code == 200
    assert remote.get("/api/auth/microsoft/status", headers=headers).status_code == 200
    assert remote.get("/api/tasks", headers=headers).status_code == 200
    assert remote.get("/api/library/lists", headers=headers).status_code == 200

    # Remote filesystem browse, quick locations, metadata & download inside home
    (home / "Downloads").mkdir()
    (home / "Desktop").mkdir()
    (home / "Pictures").mkdir()
    transfer_dir = home / "Downloads" / "Amethyst Transfers"
    transfer_dir.mkdir(parents=True)
    synced_dir = home / "Amethyst Synced"
    synced_dir.mkdir(parents=True)
    monkeypatch.setattr(remote_files, "TRANSFER_DIR", transfer_dir)
    monkeypatch.setattr(remote_files, "SYNCED_DIR", synced_dir)
    py_script = home / "Desktop" / "hello.py"
    py_script.write_text("print('hi amethyst')\n", encoding="utf-8")

    from PIL import Image
    img_path = home / "Pictures" / "sample.png"
    Image.new("RGB", (64, 64), (10, 95, 224)).save(img_path)

    listed = remote.get("/api/remote/fs/list?path=/", headers=headers)
    assert listed.status_code == 200
    payload = listed.json()
    names = [e["name"] for e in payload["entries"]]
    assert "Documents" in names
    assert "Downloads" in names
    assert "Desktop" in names
    assert "Pictures" in names
    assert ".secret" not in names
    loc_names = [loc["name"] for loc in payload.get("locations", [])]
    assert {"Home", "Documents", "Downloads", "Desktop", "Pictures", "Synced folder", "Transfers"}.issubset(set(loc_names))

    desktop_listed = remote.get("/api/remote/fs/list?path=/Desktop", headers=headers)
    assert desktop_listed.status_code == 200
    py_entry = next(e for e in desktop_listed.json()["entries"] if e["name"] == "hello.py")
    assert py_entry["kind"] == "code"
    assert py_entry["ext"] == "py"

    py_preview = remote.get("/api/remote/fs/preview?path=/Desktop/hello.py", headers=headers)
    assert py_preview.status_code == 200
    assert py_preview.json()["previewType"] == "text"
    assert "print('hi amethyst')" in py_preview.json()["text"]

    thumb_res = remote.get("/api/remote/fs/thumbnail?path=/Pictures/sample.png&size=96", headers=headers)
    assert thumb_res.status_code == 200
    assert thumb_res.headers["content-type"].startswith("image/")

    # Shared folder snapshot + link/note CRUD
    created_link = remote.post(
        "/api/remote/shared/notes",
        json={"text": "https://amethyst.local/guide", "source": "phone"},
        headers=headers,
    )
    assert created_link.status_code == 200
    note_obj = created_link.json()["note"]
    assert note_obj["kind"] == "link"
    assert note_obj["url"] == "https://amethyst.local/guide"

    shared_snap = remote.get("/api/remote/shared", headers=headers)
    assert shared_snap.status_code == 200
    assert any(n["id"] == note_obj["id"] for n in shared_snap.json()["notes"])

    patched = remote.patch(
        f"/api/remote/shared/notes/{note_obj['id']}",
        json={"pinned": True},
        headers=headers,
    )
    assert patched.status_code == 200
    assert patched.json()["note"]["pinned"] is True

    deleted = remote.delete(f"/api/remote/shared/notes/{note_obj['id']}", headers=headers)
    assert deleted.status_code == 200

    dl = remote.get("/api/remote/fs/download?path=/Documents/note.txt", headers=headers)
    assert dl.status_code == 200
    assert dl.content == b"hello amethyst"

    # Path traversal & dotfile escape fail closed
    assert remote.get("/api/remote/fs/download?path=/../../etc/passwd", headers=headers).status_code in (400, 404)
    assert remote.get("/api/remote/fs/download?path=/.secret", headers=headers).status_code == 404
    assert remote.get("/api/remote/fs/thumbnail?path=/.secret", headers=headers).status_code == 404
    assert remote.get("/api/remote/fs/preview?path=/../../etc/passwd", headers=headers).status_code == 404

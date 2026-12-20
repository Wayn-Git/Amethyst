"""Tests for Amethyst-exclusive protocol lock, radios, media/artwork, and <20ms WS sync."""

from __future__ import annotations

import base64
import io
import json
import time

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from starlette.websockets import WebSocketDisconnect

from backend.api.main import BIND_HOST_ENV, app
from backend.db.connection import get_connection
from backend.remote import media, radios
from backend.sync import devices

pytestmark = pytest.mark.usefixtures("amethyst_home")


@pytest.fixture
def bound_wide(monkeypatch):
    monkeypatch.setenv(BIND_HOST_ENV, "0.0.0.0")


@pytest.fixture
def remote(bound_wide):
    with TestClient(app, client=("192.168.1.55", 51234)) as client:
        yield client


@pytest.fixture
def local(bound_wide):
    with TestClient(app, client=("127.0.0.1", 51234)) as client:
        yield client


@pytest.fixture
def paired_headers():
    conn = get_connection()
    dev, tok = devices.register(
        conn,
        "Amethyst Pixel",
        permissions={
            "audio": True,
            "system": True,
            "phone": True,
            "clipboard": True,
            "mic": True,
        },
    )
    return dev, tok, {
        "Authorization": f"Bearer {tok}",
        "X-Amethyst-Client": "app.amethyst.companion",
        "X-Amethyst-Protocol": "amethyst-link/2",
    }


def test_nectarlink_official_client_is_rejected(remote, paired_headers):
    _, tok, _ = paired_headers
    res = remote.get(
        "/api/remote/status",
        headers={
            "Authorization": f"Bearer {tok}",
            "User-Agent": "NectarLink-Android/1.0",
        },
    )
    assert res.status_code == 403
    assert "Amethyst" in res.json()["detail"]

    res2 = remote.get(
        "/api/remote/status",
        headers={
            "Authorization": f"Bearer {tok}",
            "X-Amethyst-Client": "app.nectarlink",
        },
    )
    assert res2.status_code == 403

    with pytest.raises(WebSocketDisconnect):
        with remote.websocket_connect(f"/api/remote/ws?token={tok}&client=nectarlink"):
            pass

    with pytest.raises(WebSocketDisconnect):
        with remote.websocket_connect(f"/api/phone/ws?token={tok}&client=nectarlink"):
            pass


def test_radios_state_and_toggle(monkeypatch):
    monkeypatch.setattr(radios, "has_wifi_device", lambda: True)
    monkeypatch.setattr(
        radios,
        "_read_rfkill_switches",
        lambda: [{"bluetooth": True, "wlan": False, "soft": True, "hard": False}],
    )

    class ProcRes:
        def __init__(self, code=0, stdout=""):
            self.returncode = code
            self.stdout = stdout
            self.stderr = ""

    calls = []

    def fake_run(cmd, **kwargs):
        calls.append(cmd)
        if cmd[:3] == ["nmcli", "radio", "wifi"] and len(cmd) == 3:
            return ProcRes(0, "disabled\n")
        if cmd[:4] == ["nmcli", "radio", "wifi", "on"]:
            return ProcRes(0, "")
        if "GetManagedObjects" in cmd:
            return ProcRes(0, json.dumps({"data": [{"/org/bluez/hci0": {"org.bluez.Adapter1": {}}}]}))
        if "Powered" in cmd and "get-property" in cmd:
            return ProcRes(0, "b false\n")
        return ProcRes(0, "")

    monkeypatch.setattr(radios.shutil, "which", lambda name: f"/usr/bin/{name}")
    monkeypatch.setattr(radios.subprocess, "run", fake_run)
    monkeypatch.setattr(radios, "_unblock_bluetooth_rfkill", lambda: (True, None))

    st = radios.get_radios_state()
    assert st == {
        "wifi": False,
        "bluetooth": False,
        "wifi_available": True,
        "bluetooth_available": True,
    }

    toggled = radios.set_radios(wifi=True, bluetooth=True)
    assert toggled["ok"] is True
    assert any(c == ["nmcli", "radio", "wifi", "on"] for c in calls)
    assert any("Powered" in c and "true" in c for c in calls)


def test_media_wpctl_sinks_and_artwork_cache(remote, paired_headers, tmp_path, monkeypatch):
    _, tok, headers = paired_headers

    assert media._parse_wpctl_volume("Volume: 0.73") == (73, False)
    assert media._parse_wpctl_volume("Volume: 0.42 [MUTED]") == (42, True)

    sinks_raw = """Sink #48
\tState: RUNNING
\tName: alsa_output.pci-0000_00_1f.3-platform-skl_hda_dsp_generic.HiFi__Speaker__sink
\tDescription: Raptor Lake-P/U/H cAVS Speaker
\tDriver: PipeWire
Sink #55
\tState: SUSPENDED
\tName: alsa_output.usb-headset
\tDescription: USB Headphones
\tDriver: PipeWire
"""
    parsed_sinks = media.parse_pactl_sinks(
        sinks_raw,
        "alsa_output.pci-0000_00_1f.3-platform-skl_hda_dsp_generic.HiFi__Speaker__sink",
    )
    assert parsed_sinks[0]["description"] == "Raptor Lake-P/U/H cAVS Speaker"
    assert parsed_sinks[0]["is_default"] is True
    assert parsed_sinks[1]["description"] == "USB Headphones"

    # Verify local art file without extension caches to authenticated /api/remote/media/artwork
    img_path = tmp_path / "mpris-cover-blob"
    im = Image.new("RGB", (600, 600), color=(23, 102, 207))
    im.save(img_path, format="PNG")
    art_key, art_url = media.cache_artwork(f"file://{img_path}")
    assert art_key is not None
    assert art_url == f"/api/remote/media/artwork?key={art_key}"

    art_resp = remote.get(f"{art_url}&token={tok}")
    assert art_resp.status_code == 200
    assert art_resp.headers["content-type"] in ("image/jpeg", "image/png")
    assert len(art_resp.content) > 100

    # Unauthenticated artwork request is refused
    unauth = remote.get(art_url)
    assert unauth.status_code == 403


def test_remote_ws_sub20ms_latency(remote, paired_headers):
    _, tok, _ = paired_headers

    with remote.websocket_connect(f"/api/remote/ws?token={tok}&client=app.amethyst.companion") as ws:
        snap = ws.receive_json()
        assert snap["type"] == "sync_event"
        assert snap["event"] == "snapshot"
        assert "media" in snap["data"]
        assert "radios" in snap["data"]

        rtts = []
        for _ in range(5):
            t0 = time.perf_counter()
            ws.send_json({"type": "ping", "time": t0})
            pong = ws.receive_json()
            while pong.get("type") != "pong":
                pong = ws.receive_json()
            rtts.append((time.perf_counter() - t0) * 1000.0)
        assert min(rtts) < 20.0


def test_phone_ws_sub20ms_command_dispatch_and_events(local, paired_headers):
    dev, tok, _ = paired_headers

    with local.websocket_connect(f"/api/phone/ws?token={tok}&client=app.amethyst.companion") as pws:
        dispatches = []
        cmd_id = ""
        for _ in range(3):
            t_cmd = time.perf_counter()
            queued = local.post(
                "/api/phone/commands",
                json={"device_id": dev.id, "op": "status.get", "payload": {}},
            )
            assert queued.status_code == 200
            cmd_id = queued.json()["command"]["id"]
            pushed = pws.receive_json()
            dispatches.append((time.perf_counter() - t_cmd) * 1000.0)
            assert pushed["type"] == "command"
            assert pushed["command"]["id"] == cmd_id
            pws.send_json({"type": "command_result", "id": cmd_id, "result": {"platform": "android"}})
        assert min(dispatches) < 20.0

        final = local.get(f"/api/phone/commands/{cmd_id}?wait=2")
        assert final.status_code == 200
        assert final.json()["command"]["state"] == "done"
        assert final.json()["command"]["result"] == {"platform": "android"}

        # Multi-event batch over WS must commit cleanly without SQLite transaction errors.
        pws.send_json(
            {
                "type": "events",
                "events": [
                    {"kind": "battery", "payload": {"level": 88, "charging": True}},
                    {"kind": "connectivity", "payload": {"connected": True, "type": "WIFI"}},
                ],
            }
        )
        time.sleep(0.03)
        state = local.get(f"/api/phone/state?device_id={dev.id}").json()
        assert state["device"]["battery"] == {"level": 88, "charging": True}
        assert state["device"]["connectivity"] == {"connected": True, "type": "WIFI"}


def test_remote_ws_returns_error_without_killing_session(remote):
    from backend.db.connection import get_connection
    from backend.sync import devices

    _, tok = devices.register(get_connection(), "Restricted Phone", role="control", permissions={"audio": False})
    with remote.websocket_connect(f"/api/remote/ws?token={tok}&client=amethyst-link-v2") as ws:
        snap = ws.receive_json()
        assert snap["event"] == "snapshot"

        ws.send_json({"type": "set_volume", "volume": 50})
        err = ws.receive_json()
        assert err["type"] == "error"
        assert err["code"] == "forbidden"
        assert err["permission"] == "audio"

        ws.send_json({"type": "nonexistent_rpc"})
        err2 = ws.receive_json()
        assert err2["type"] == "error"
        assert err2["code"] == "unsupported"

        ws.send_json({"type": "ping", "time": 123})
        pong = ws.receive_json()
        assert pong == {"type": "pong", "time": 123}

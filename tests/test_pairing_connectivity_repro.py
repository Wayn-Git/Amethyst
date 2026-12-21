from pathlib import Path

import pytest
from starlette.testclient import TestClient

from backend.api.main import app, _PUBLIC_PATHS
from backend.pairing import network as pairing_network
from backend.pairing.config import set_use_separate_keys
from backend.pairing.service import pairing_service


@pytest.fixture(autouse=True)
def cleanup_pairing():
    pairing_service.cancel_pairing()
    set_use_separate_keys(False)
    yield
    pairing_service.cancel_pairing()


def test_public_paths_include_pairing_v2_status():
    assert "/api/pairing/v2/status" in _PUBLIC_PATHS


def test_lan_caller_code_match_end_to_end_when_bound_wide(monkeypatch):
    monkeypatch.setenv("AMETHYST_BIND_HOST", "0.0.0.0")
    started = pairing_service.start_pairing()
    assert started["ok"] is True
    code = started["code"]

    lan_client = TestClient(app, client=("192.168.1.50", 54321))
    pc_client = TestClient(app, client=("127.0.0.1", 54322))

    # 1. Phone discovers PC on LAN via /api/pairing/v2/status
    st = lan_client.get("/api/pairing/v2/status")
    assert st.status_code == 200
    assert st.json()["status"] == "waiting_for_phone"
    assert "code" not in st.json()
    assert "token" not in st.json()

    # 2. Phone claims 6-digit code
    claim = lan_client.post(
        "/api/pairing/v2/claim-code",
        json={"code": code, "device_label": "Pixel 9"},
    )
    assert claim.status_code == 200
    assert claim.json()["status"] == "waiting_approval"

    # 3. Phone polls claim-code-status
    poll1 = lan_client.get(f"/api/pairing/v2/claim-code-status?code={code}")
    assert poll1.status_code == 200
    assert poll1.json()["status"] == "waiting_approval"

    # 4. PC approves pairing
    approve = pc_client.post("/api/pairing/v2/approve", json={"device_label": "Pixel 9"})
    assert approve.status_code == 200
    device_id = approve.json()["device_id"]

    # 5. Phone receives approved bundle with bearer token
    poll2 = lan_client.get(f"/api/pairing/v2/claim-code-status?code={code}")
    assert poll2.status_code == 200
    body = poll2.json()
    assert body["status"] == "approved"
    token = body["bundle"]["token"]
    assert token

    # 6. Paired phone can call authenticated /api/remote/status over LAN
    authed = lan_client.get("/api/remote/status", headers={"Authorization": f"Bearer {token}"})
    assert authed.status_code == 200

    pairing_service.revoke_device(device_id)


def test_code_status_reports_denied_when_pc_denies():
    started = pairing_service.start_pairing()
    code = started["code"]
    claim = pairing_service.claim_code(code=code, device_label="Test Phone")
    assert claim["status"] == "waiting_approval"

    pairing_service.deny_pairing()
    status = pairing_service.get_code_status(code)
    assert status["status"] == "denied"


def test_desktop_main_binds_wide_with_remote_guard():
    main_cjs = Path("apps/desktop/main.cjs").read_text(encoding="utf-8")
    assert "'--host', '0.0.0.0'" in main_cjs
    assert "AMETHYST_BIND_HOST: '0.0.0.0'" in main_cjs


def test_virtual_interfaces_excluded():
    assert pairing_network.is_excluded_interface("vEthernet (WSL)")
    assert pairing_network.is_excluded_interface("wsl0")
    assert pairing_network.is_excluded_interface("zt0")
    assert pairing_network.is_excluded_interface("ham0")


def test_qr_has_no_occluding_center_badge_and_scanner_no_duplicate_reticle():
    devices_jsx = Path("apps/web/src/views/settings/Devices.jsx").read_text(encoding="utf-8")
    assert "conn-qr-center-badge" not in devices_jsx
    onb_scan_jsx = Path("apps/web/src/mobile/onboarding/OnbScan.jsx").read_text(encoding="utf-8")
    assert "showReticle={false}" in onb_scan_jsx


def test_phone_presence_disconnect_rename_and_revoke_sync(monkeypatch):
    from backend.db.connection import get_connection
    from backend.phone import sync_hub
    from backend.sync import devices as sync_devices

    monkeypatch.setenv("AMETHYST_BIND_HOST", "0.0.0.0")
    conn = get_connection()
    dev, token = sync_devices.register(conn, "Android Phone", role="control", permissions={"phone": True})
    pc_client = TestClient(app, client=("127.0.0.1", 54330))
    lan_client = TestClient(app, client=("192.168.1.51", 54331))
    headers = {"Authorization": f"Bearer {token}"}

    try:
        # Initially offline
        listed = pc_client.get("/api/devices").json()["devices"]
        row = next(d for d in listed if d["id"] == dev.id)
        assert row["online"] is False
        assert row["name"] == "Android Phone"

        # Phone connects on /api/phone/ws and sends real device name
        with lan_client.websocket_connect(f"/api/phone/ws?token={token}") as ws:
            listed_live = pc_client.get("/api/devices").json()["devices"]
            row_live = next(d for d in listed_live if d["id"] == dev.id)
            assert row_live["online"] is True

            ws.send_json({"type": "events", "events": [{"kind": "device", "payload": {"name": "Pixel 9 Pro"}}]})
            ws.send_json({"type": "ping", "time": 123})
            pong = ws.receive_json()
            assert pong["type"] == "pong"

            listed_renamed = pc_client.get("/api/devices").json()["devices"]
            row_renamed = next(d for d in listed_renamed if d["id"] == dev.id)
            assert row_renamed["name"] == "Pixel 9 Pro"

            # Custom names must not be overwritten by subsequent generic/other device events
            ws.send_json({"type": "events", "events": [{"kind": "device", "payload": {"name": "Other Model"}}]})
            ws.send_json({"type": "ping", "time": 124})
            ws.receive_json()
            row_kept = next(d for d in pc_client.get("/api/devices").json()["devices"] if d["id"] == dev.id)
            assert row_kept["name"] == "Pixel 9 Pro"

            # Explicit client_disconnect flips PC offline immediately
            ws.send_json({"type": "client_disconnect"})

        row_after = next(d for d in pc_client.get("/api/devices").json()["devices"] if d["id"] == dev.id)
        assert row_after["online"] is False

        # HTTP heartbeat must NOT clear explicit client_disconnect
        poll_res = lan_client.get("/api/phone/commands/next?wait=0", headers=headers)
        assert poll_res.status_code == 200
        row_still_off = next(d for d in pc_client.get("/api/devices").json()["devices"] if d["id"] == dev.id)
        assert row_still_off["online"] is False

        # Remote /api/remote/ws connects and marks online again; POST /api/remote/disconnect flips offline
        with lan_client.websocket_connect(f"/api/remote/ws?token={token}") as rws:
            snap = rws.receive_json()
            assert snap["event"] == "snapshot"
            row_ws = next(d for d in pc_client.get("/api/devices").json()["devices"] if d["id"] == dev.id)
            assert row_ws["online"] is True

            disc = lan_client.post("/api/remote/disconnect", headers=headers)
            assert disc.status_code == 200
            row_disc = next(d for d in pc_client.get("/api/devices").json()["devices"] if d["id"] == dev.id)
            assert row_disc["online"] is False

        # PC disconnect closes socket and marks offline without revoking
        with lan_client.websocket_connect(f"/api/remote/ws?token={token}") as rws:
            rws.receive_json()
            pc_disc = pc_client.post(f"/api/devices/{dev.id}/disconnect")
            assert pc_disc.status_code == 200
            ev = rws.receive_json()
            assert ev["type"] == "host_disconnect"
        row_pc_disc = next(d for d in pc_client.get("/api/devices").json()["devices"] if d["id"] == dev.id)
        assert row_pc_disc["online"] is False

        # PC reconnect request -> phone sees pending -> approve / decline
        req_res = pc_client.post(f"/api/devices/{dev.id}/reconnect-request")
        assert req_res.status_code == 200
        req_id = req_res.json()["request"]["request_id"]
        pending_res = lan_client.get("/api/remote/reconnect-pending", headers=headers)
        assert pending_res.status_code == 200
        assert pending_res.json()["pending"] is True
        assert pending_res.json()["request_id"] == req_id
        resp_res = lan_client.post(
            "/api/remote/reconnect-response",
            headers=headers,
            json={"request_id": req_id, "approved": True},
        )
        assert resp_res.status_code == 200
        assert resp_res.json()["approved"] is True
        assert lan_client.get("/api/remote/reconnect-pending", headers=headers).json()["pending"] is False

        # Revoke immediately invalidates auth cache (no 5s stale window)
        assert lan_client.get("/api/remote/status", headers=headers).status_code == 200
        pairing_service.revoke_device(dev.id)
        assert lan_client.get("/api/remote/status", headers=headers).status_code in (401, 403)
    finally:
        pairing_service.revoke_device(dev.id)
        sync_hub.mark_device_revoked(dev.id)


def test_frontend_sliders_and_disconnect_guards():
    air_mouse = Path("apps/web/src/mobile/phase4/AirMouseScreen.jsx").read_text(encoding="utf-8")
    assert "NotchSlider" in air_mouse
    assert "m4-range-input" not in air_mouse

    live_bridge = Path("apps/web/src/mobile/liveBridge.js").read_text(encoding="utf-8")
    assert "amethyst.manual_disconnect" in live_bridge
    assert "disconnectFromPc" in live_bridge
    assert "client_disconnect" in live_bridge

    devices_jsx = Path("apps/web/src/views/settings/Devices.jsx").read_text(encoding="utf-8")
    assert "subscribePhoneEvents" in devices_jsx
    assert "conn-status-pill" in devices_jsx


def test_transient_channel_drop_keeps_presence_while_http_alive_and_infers_site_icons():
    from backend.phone import sync_hub
    from backend.remote import media as remote_media

    dev_id = "dev-grace-test-1"
    sync_hub.mark_channel_connected(dev_id, "phone_ws")
    sync_hub.mark_http_heartbeat(dev_id)
    assert sync_hub.is_device_online(dev_id) is True

    # Dropping a socket without explicit client_disconnect must NOT drop HTTP-active presence immediately.
    sync_hub.mark_channel_disconnected(dev_id, "phone_ws")
    assert sync_hub.is_device_online(dev_id) is True

    # Explicit offline flips immediately.
    sync_hub.mark_device_offline(dev_id, reason="client_disconnect")
    assert sync_hub.is_device_online(dev_id) is False
    sync_hub.mark_device_revoked(dev_id)

    dom, name, thumb = remote_media._infer_site_info(
        "https://vumeto.live/#/watch/movies/438631",
        "Dune - Vumeto",
    )
    assert dom == "vumeto.live"
    assert name == "Vumeto"
    assert thumb is None

    yt_dom, yt_name, yt_thumb = remote_media._infer_site_info(
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        "Video - YouTube",
    )
    assert yt_dom == "youtube.com"
    assert yt_name == "YouTube"
    assert yt_thumb == "https://img.youtube.com/vi/dQw4w9WgXcQ/hqdefault.jpg"

    tab_dom, tab_name, _ = remote_media._infer_site_info(
        None,
        "(4) Trying LA's Viral Tiktok Burger Restaurants - YouTube",
    )
    assert tab_dom == "youtube.com"
    assert tab_name == "YouTube"
    assert remote_media._is_safe_public_domain("127.0.0.1") is False
    assert remote_media._is_safe_public_domain("localhost") is False

    # SVG favicon data URI caching & dummy stream filter
    import base64
    svg_b64 = base64.b64encode(b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"></svg>').decode()
    art_key, art_url = remote_media.cache_artwork(f"data:image/svg+xml;base64,{svg_b64}")
    assert art_key is not None and art_url == f"/api/remote/media/artwork?key={art_key}"
    cached_svg = remote_media.get_cached_artwork(art_key)
    assert cached_svg is not None and cached_svg[1] == "image/svg+xml"
    assert "video player ui" in remote_media._DUMMY_STREAM_TITLES


def test_chromium_history_tab_matching_and_hd_art_quality(tmp_path):
    import sqlite3
    from PIL import Image
    from backend.remote import media as remote_media

    assert remote_media._ART_MAX_SIDE >= 960
    assert remote_media._ART_MAX_BYTES >= 512 * 1024

    hist_db = tmp_path / "History"
    conn = sqlite3.connect(str(hist_db))
    conn.execute("CREATE TABLE urls (id INTEGER PRIMARY KEY, url TEXT, title TEXT, last_visit_time INTEGER)")
    conn.execute(
        "INSERT INTO urls (url, title, last_visit_time) VALUES (?, ?, ?)",
        (
            "https://www.youtube.com/watch?v=2-3_DLoT5B8",
            "(6) Who is Tony Stark in Avengers Doomsday? - YouTube",
            13380000000000000,
        ),
    )
    conn.commit()
    conn.close()

    rows = remote_media._read_chromium_history_rows(hist_db, limit=10)
    assert len(rows) == 1
    matched = remote_media._match_browser_tab("Who is Tony Stark in Avengers Doomsday?", None, rows)
    assert matched is not None
    assert matched["url"] == "https://www.youtube.com/watch?v=2-3_DLoT5B8"
    assert matched["domain"] == "youtube.com"
    assert matched["site_name"] == "YouTube"
    assert matched["icon_url"] == "/api/remote/media/favicon?domain=youtube.com"
    assert matched["yt_thumb"] == "https://img.youtube.com/vi/2-3_DLoT5B8/hqdefault.jpg"

    tiny_png = tmp_path / "tiny.png"
    Image.new("RGB", (150, 83), (20, 40, 80)).save(tiny_png, format="PNG")
    hd_png = tmp_path / "hd.png"
    Image.new("RGB", (1280, 720), (20, 40, 80)).save(hd_png, format="PNG")
    assert remote_media._is_low_res_art_file(tiny_png.as_uri()) is True
    assert remote_media._is_low_res_art_file(hd_png.as_uri()) is False

    # Proxied video stream tokens are opaque and reject private URLs / stale tokens.
    sid = remote_media._register_proxied_stream("https://example.com/clip.mp4", "video/mp4")
    entry = remote_media.get_proxied_stream_entry(sid)
    assert entry is not None and entry["url"] == "https://example.com/clip.mp4"
    assert remote_media.get_proxied_stream_entry("invalid") is None
    blocked = remote_media.resolve_playable_streams("http://127.0.0.1:8000/secret.mp4")
    assert blocked["ok"] is False


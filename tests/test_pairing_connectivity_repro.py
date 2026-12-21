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

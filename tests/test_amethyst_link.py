from __future__ import annotations

import asyncio
import json
import os
import socket
import subprocess
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.api.main import RemoteTunnelMiddleware, _is_local, app
from backend.db.connection import get_connection, transaction
from backend.link.service import LinkService
from backend.pairing.network import is_tailnet_ipv4
from backend.sync import devices


def test_tailnet_not_treated_as_local():
    assert is_tailnet_ipv4("100.64.0.1")
    assert is_tailnet_ipv4("100.101.202.3")
    assert not is_tailnet_ipv4("192.168.1.10")
    assert not _is_local("100.64.0.1")
    assert not _is_local("100.100.100.100")


def test_link_service_peer_authorization_and_revocation(tmp_path: Path):
    svc = LinkService(home=tmp_path)
    ep1 = "a" * 64
    ep2 = "b" * 64
    assert svc.authorize_device("dev1", ep1)
    assert svc.authorize_device("dev2", ep2)
    peers = json.loads(svc.peers_path.read_text(encoding="utf-8"))
    assert peers["peers"] == sorted([ep1, ep2])

    assert svc.revoke_device("dev1")
    peers = json.loads(svc.peers_path.read_text(encoding="utf-8"))
    assert peers["peers"] == [ep2]
    assert not svc.revoke_device("unknown")


def test_tunnel_middleware_enforces_token_and_permissions(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("AMETHYST_HOME", str(tmp_path))
    monkeypatch.setenv("AMETHYST_BIND_HOST", "127.0.0.1")

    # Even when main app binds 127.0.0.1, RemoteTunnelMiddleware marks scope["amethyst_tunnel"] = True,
    # forcing device token auth + per-device capability checks.
    tunnel_client = TestClient(RemoteTunnelMiddleware(app))
    unauth = tunnel_client.get("/api/remote/status")
    assert unauth.status_code == 403

    conn = get_connection()
    with transaction(conn):
        _, token = devices.register(conn, "Off-LAN Phone", role="control")

    authed = tunnel_client.get(
        "/api/remote/status",
        headers={"Authorization": f"Bearer {token}", "X-Amethyst-Client": "app.amethyst.companion"},
    )
    assert authed.status_code == 200

    # terminal is False by default; tunneled phone must not inherit desktop loopback trust.
    denied = tunnel_client.get(
        "/api/terminal/sessions",
        headers={"Authorization": f"Bearer {token}", "X-Amethyst-Client": "app.amethyst.companion"},
    )
    assert denied.status_code == 403

    # Also verify NectarLink client headers remain blocked over tunnel.
    rejected = tunnel_client.get(
        "/api/remote/status",
        headers={"Authorization": f"Bearer {token}", "User-Agent": "nectarlink/0.1.7"},
    )
    assert rejected.status_code == 403


def test_live_amethyst_link_quic_tunnel_to_fastapi(tmp_path: Path, monkeypatch):
    repo_root = Path(__file__).resolve().parents[1]
    binary = repo_root / "apps" / "native" / "amethyst-link" / "target" / "release" / "amethyst-link"
    if not binary.is_file():
        pytest.skip("amethyst-link release binary not built")

    monkeypatch.setenv("AMETHYST_HOME", str(tmp_path))
    monkeypatch.setenv("AMETHYST_BIND_HOST", "127.0.0.1")

    conn = get_connection()
    with transaction(conn):
        dev, token = devices.register(conn, "QUIC Test Phone", role="control")
        devices.update_permissions(conn, dev.id, {"phone": True})

    pc_dir = tmp_path / "pc-link"
    phone_dir = tmp_path / "phone-link"
    pc_id = subprocess.check_output([str(binary), "--data-dir", str(pc_dir), "id"], text=True).strip()
    phone_id = subprocess.check_output([str(binary), "--data-dir", str(phone_dir), "id"], text=True).strip()

    pc_svc = LinkService(home=tmp_path / "pc-home")
    pc_svc.data_dir = pc_dir
    pc_svc.peers_path = pc_dir / "peers.json"
    pc_svc.device_peers_path = pc_dir / "device_peers.json"
    pc_svc.authorize_device(dev.id, phone_id)

    async def _run_e2e():
        import uvicorn
        import urllib.request

        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind(("127.0.0.1", 0))
        sock.listen(32)
        sock.setblocking(False)
        backend_port = sock.getsockname()[1]

        server = uvicorn.Server(uvicorn.Config(RemoteTunnelMiddleware(app), log_level="error", lifespan="off"))
        server.install_signal_handlers = lambda: None
        srv_task = asyncio.create_task(server.serve(sockets=[sock]))

        serve_proc = await asyncio.create_subprocess_exec(
            str(binary), "--data-dir", str(pc_dir), "serve", "--target", f"127.0.0.1:{backend_port}",
            stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
        )
        conn_proc = await asyncio.create_subprocess_exec(
            str(binary), "--data-dir", str(phone_dir), "connect", "--peer", pc_id, "--listen", "127.0.0.1:0",
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
        )
        try:
            line = await asyncio.wait_for(conn_proc.stdout.readline(), timeout=10)
            info = json.loads(line.decode("utf-8"))
            tunnel_port = int(info["port"])

            def _fetch(headers: dict[str, str] | None = None) -> int:
                req = urllib.request.Request(
                    f"http://127.0.0.1:{tunnel_port}/api/remote/status",
                    headers=headers or {},
                )
                with urllib.request.urlopen(req, timeout=3) as resp:
                    return resp.status

            # Wait briefly for QUIC handshake and confirm tunneled HTTP call works with auth
            last_err = None
            for _ in range(30):
                try:
                    code = await asyncio.to_thread(
                        _fetch,
                        {
                            "Authorization": f"Bearer {token}",
                            "X-Amethyst-Client": "app.amethyst.companion",
                        },
                    )
                    assert code == 200
                    last_err = None
                    break
                except Exception as exc:
                    last_err = exc
                    await asyncio.sleep(0.25)
            assert last_err is None, f"QUIC tunnel HTTP failed: {last_err}"

            # Confirm unauthenticated request over QUIC tunnel is STILL 403 (never gets local trust)
            with pytest.raises(urllib.error.HTTPError) as exc_info:
                await asyncio.to_thread(_fetch, {})
            assert exc_info.value.code == 403

            # Confirm WebSocket (/api/remote/ws) ping/pong works end-to-end over QUIC tunnel
            import websockets

            ws_url = f"ws://127.0.0.1:{tunnel_port}/api/remote/ws?client=app.amethyst.companion&token={token}"
            async with websockets.connect(ws_url) as ws:
                await ws.send(json.dumps({"type": "ping", "time": 12345}))
                for _ in range(5):
                    raw = await asyncio.wait_for(ws.recv(), timeout=3)
                    msg = json.loads(raw)
                    if msg.get("type") == "pong":
                        assert msg.get("time") == 12345
                        break
                else:
                    raise AssertionError("Did not receive pong over QUIC WebSocket")
        finally:
            conn_proc.terminate()
            serve_proc.terminate()
            await asyncio.gather(conn_proc.wait(), serve_proc.wait(), return_exceptions=True)
            server.should_exit = True
            await asyncio.wait_for(srv_task, timeout=3)
            sock.close()

    asyncio.run(_run_e2e())


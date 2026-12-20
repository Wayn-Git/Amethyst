import asyncio
import time

import httpx
import pytest
from fastapi import FastAPI

from backend.nectarlink import router as route_module
from backend.nectarlink.service import NectarLinkError, NectarLinkService


@pytest.fixture
def service(tmp_path, monkeypatch):
    item = NectarLinkService()
    item.home = tmp_path
    item.data_dir = tmp_path / "nectarlink"
    item.binary = "/test/nectarlink"
    monkeypatch.setattr(item, "availability", lambda: True)
    return item


@pytest.mark.asyncio
async def test_devices_parses_upstream_table(service, monkeypatch):
    async def run(*args, **kwargs):
        assert args == ("devices",)
        return f"{'A Phone Name':<24} {'Phone':<10} offline  device-abc123  [wake]\n"

    monkeypatch.setattr(service, "_run", run)
    assert await service.devices() == [
        {"name": "A Phone Name", "id": "device-abc123", "status": "offline"}
    ]


@pytest.mark.asyncio
async def test_unavailable_binary_fails_closed(service, monkeypatch):
    monkeypatch.setattr(service, "availability", lambda: False)
    with pytest.raises(NectarLinkError) as error:
        await service.devices()
    assert error.value.status_code == 503


@pytest.mark.asyncio
async def test_timeout_kills_subprocess(service, monkeypatch):
    class Process:
        def __init__(self):
            self.returncode = None
            self.killed = False
            self.stdout = asyncio.StreamReader()
            self.stderr = asyncio.StreamReader()
            self.exited = asyncio.Event()

        async def wait(self):
            await self.exited.wait()
            return self.returncode

        def kill(self):
            self.killed = True
            self.returncode = -9
            self.stdout.feed_eof()
            self.stderr.feed_eof()
            self.exited.set()

    proc = Process()

    async def spawn(*args, **kwargs):
        return proc

    monkeypatch.setattr("asyncio.create_subprocess_exec", spawn)
    with pytest.raises(NectarLinkError) as error:
        await service._run("devices", timeout=0.001)
    assert error.value.status_code == 504
    assert proc.killed


@pytest.mark.asyncio
async def test_timeout_drains_large_output_before_reaping_subprocess(service, tmp_path):
    binary = tmp_path / "noisy-cli"
    binary.write_text(
        "#!/usr/bin/env python3\n"
        "import os, time\n"
        "os.write(1, b'x' * 1048576)\n"
        "os.write(2, b'y' * 1048576)\n"
        "time.sleep(30)\n"
    )
    binary.chmod(binary.stat().st_mode | 0o111)
    service.binary = str(binary)

    started = time.monotonic()
    with pytest.raises(NectarLinkError) as error:
        await asyncio.wait_for(service._run("ignored", timeout=0.2), timeout=3)

    assert error.value.status_code == 504
    assert time.monotonic() - started < 3


@pytest.mark.asyncio
async def test_nonzero_exit_does_not_disclose_cli_output(service, monkeypatch):
    class Process:
        returncode = 1
        stdout = asyncio.StreamReader()
        stderr = asyncio.StreamReader()

        def __init__(self):
            self.stdout.feed_data(b"pairing-secret")
            self.stdout.feed_eof()
            self.stderr.feed_data(b"private details")
            self.stderr.feed_eof()

        async def wait(self):
            return 1

    async def spawn(*args, **kwargs):
        return Process()

    monkeypatch.setattr("asyncio.create_subprocess_exec", spawn)
    with pytest.raises(NectarLinkError) as error:
        await service._run("devices")
    assert "pairing-secret" not in str(error.value)
    assert "private details" not in str(error.value)


@pytest.mark.asyncio
async def test_ring_uses_cli_positional_device_and_off(service, monkeypatch):
    calls = []

    async def run(*args, **kwargs):
        calls.append(args)
        return ""

    monkeypatch.setattr(service, "_run", run)
    assert await service.ring("device-id", off=True) == {"state": "stopped"}
    assert calls == [("ring", "device-id", "--off")]


@pytest.mark.asyncio
async def test_status_does_not_start_node_or_discover_devices(service, monkeypatch):
    monkeypatch.setattr(service, "_run", lambda *a, **k: pytest.fail("status spawned CLI"))
    assert await service.status() == {"available": True}


@pytest.mark.asyncio
async def test_ring_rejects_option_injection(service, monkeypatch):
    monkeypatch.setattr(service, "_run", lambda *a, **k: pytest.fail("invalid ID reached CLI"))
    with pytest.raises(NectarLinkError, match="Invalid"):
        await service.ring("--help")


class FakeInput:
    def __init__(self):
        self.writes = []

    def write(self, value):
        self.writes.append(value)

    async def drain(self):
        pass


class FakeProcess:
    returncode = None

    def __init__(self):
        self.stdin = FakeInput()
        self.killed = False
        self.terminated = False

    def terminate(self):
        self.terminated = True
        self.returncode = -15

    def kill(self):
        self.killed = True
        self.returncode = -9

    async def wait(self):
        self.returncode = -15
        return self.returncode


@pytest.mark.asyncio
async def test_pair_reader_exposes_secret_link_and_sas_then_confirmation(service, monkeypatch):
    proc = FakeProcess()
    proc.stdout = asyncio.StreamReader()
    service._pair_process = proc
    service._pair_expires_at = time.monotonic() + 300
    monkeypatch.setattr(service, "_pair_state", {"state": "running"})
    reader = asyncio.create_task(service._read_pair_output(proc))
    proc.stdout.feed_data(b'nectarlink join "nectarlink://pair/private-token"\n')
    await asyncio.sleep(0)
    status = await service.pair_status()
    assert status["pairing_link"] == "nectarlink://pair/private-token"
    proc.stdout.feed_data(b"Does the other device show 123 456? [y/N] ")
    await asyncio.sleep(0)
    status = await service.pair_status()
    assert status["state"] == "confirmation_required"
    assert status["sas_code"] == "123456"
    assert status["pairing_link"] == "nectarlink://pair/private-token"
    assert await service.pair_confirm(True, "123456") == {"state": "running"}
    assert proc.stdin.writes == [b"y\n"]
    reader.cancel()
    await asyncio.gather(reader, return_exceptions=True)


@pytest.mark.asyncio
async def test_pair_expiry_cancels_and_clears_pairing_secret(service):
    proc = FakeProcess()
    service._pair_process = proc
    service._pair_expires_at = time.monotonic() - 1
    service._pair_state = {"state": "running", "pairing_link": "secret"}
    await service._lock.acquire()
    service._pair_lock_owned = True
    assert await service.pair_status() == {"state": "expired"}
    assert proc.terminated
    assert "pairing_link" not in service._pair_state
    assert not service._lock.locked()


@pytest.mark.asyncio
async def test_pair_confirmation_expires_without_accepting_sas(service):
    proc = FakeProcess()
    service._pair_process = proc
    service._pair_expires_at = time.monotonic() - 1
    service._pair_state = {"state": "confirmation_required", "sas_code": "123456"}
    await service._lock.acquire()
    service._pair_lock_owned = True
    with pytest.raises(NectarLinkError) as error:
        await service.pair_confirm(True, "123456")
    assert error.value.status_code == 410
    assert proc.terminated
    assert "sas_code" not in service._pair_state


@pytest.mark.asyncio
async def test_cancel_race_releases_native_lock_once(service):
    proc = FakeProcess()
    service._pair_process = proc
    service._pair_state = {"state": "running"}
    service._pair_expires_at = time.monotonic() + 300
    await service._lock.acquire()
    service._pair_lock_owned = True
    assert await asyncio.gather(service.pair_cancel(), service.pair_cancel()) == [
        {"state": "cancelled"},
        {"state": "cancelled"},
    ]
    assert not service._lock.locked()


@pytest.mark.asyncio
async def test_unconfirmed_pairing_denied_and_remote_host_rejected(monkeypatch):
    app = FastAPI()
    app.include_router(route_module.router)
    calls = []

    async def start():
        calls.append("started")
        return {"state": "running"}

    monkeypatch.setattr(route_module.service, "pair_start", start)
    transport = httpx.ASGITransport(app=app, client=("127.0.0.1", 321))
    monkeypatch.setattr(route_module.ConfirmationService, "tool_rule", lambda *args: "allow")
    async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as client:
        denied = await client.post("/api/nectarlink/pairing", json={"confirmed": False})
        assert denied.status_code == 403
        non_boolean = await client.post("/api/nectarlink/pairing", json={"confirmed": "true"})
        assert non_boolean.status_code == 422
        status = await client.get("/api/nectarlink/status")
        assert "no-store" in status.headers["cache-control"]
        cross_origin = await client.get(
            "/api/nectarlink/status", headers={"origin": "http://evil.example"}
        )
        assert cross_origin.status_code == 403
        cross_site = await client.get(
            "/api/nectarlink/status", headers={"sec-fetch-site": "cross-site"}
        )
        assert cross_site.status_code == 403
    remote = httpx.ASGITransport(app=app, client=("192.0.2.1", 321))
    async with httpx.AsyncClient(transport=remote, base_url="http://127.0.0.1") as client:
        rejected = await client.post("/api/nectarlink/pairing", json={"confirmed": True})
    assert rejected.status_code == 403
    assert calls == []


@pytest.mark.asyncio
async def test_busy_operation_does_not_wait_for_pairing(service):
    await service._lock.acquire()
    try:
        with pytest.raises(NectarLinkError) as error:
            await service.devices()
        assert error.value.status_code == 409
    finally:
        service._lock.release()


@pytest.mark.asyncio
async def test_cancelled_command_reaps_native_process(service, monkeypatch):
    proc = FakeProcess()
    started = asyncio.Event()
    proc.stdout = asyncio.StreamReader()
    proc.stderr = asyncio.StreamReader()
    exited = asyncio.Event()

    async def wait():
        if proc.returncode is not None:
            return proc.returncode
        started.set()
        await exited.wait()
        return proc.returncode

    def kill():
        proc.killed = True
        proc.returncode = -9
        exited.set()

    proc.wait = wait
    proc.kill = kill

    async def spawn(*args, **kwargs):
        return proc

    monkeypatch.setattr(asyncio, "create_subprocess_exec", spawn)
    task = asyncio.create_task(service.devices())
    await started.wait()
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    assert proc.killed
    assert not service._lock.locked()


@pytest.mark.asyncio
async def test_stale_pairing_code_cannot_confirm_new_prompt(service):
    proc = FakeProcess()
    service._pair_process = proc
    service._pair_expires_at = time.monotonic() + 60
    service._pair_state = {"state": "confirmation_required", "sas_code": "654321"}
    with pytest.raises(NectarLinkError) as error:
        await service.pair_confirm(True, "123456")
    assert error.value.status_code == 409
    assert proc.stdin.writes == []


@pytest.mark.asyncio
async def test_device_name_and_observed_connection_are_preserved(service, monkeypatch):
    name = "A phone with a name longer than the column"

    async def run(*args):
        return f"{name} Phone online (Direct, 12 ms)  device-abc123\n"

    monkeypatch.setattr(service, "_run", run)
    assert await service.devices() == [{"name": name, "id": "device-abc123", "status": "online"}]


@pytest.mark.asyncio
async def test_malformed_device_output_is_not_an_empty_success(service, monkeypatch):
    async def run(*args):
        return "Unrecognized device output\n"

    monkeypatch.setattr(service, "_run", run)
    with pytest.raises(NectarLinkError) as error:
        await service.devices()
    assert error.value.status_code == 502


@pytest.mark.asyncio
async def test_nearby_discovery_runs_explicit_five_second_scan(service, monkeypatch):
    async def run(*args, **kwargs):
        assert args == ("nearby", "--wait", "5")
        assert kwargs == {"timeout": 15}
        return "Looking for devices on this network for 5s…\ndevice-abc123  Test phone\n"

    monkeypatch.setattr(service, "_run", run)
    assert await service.nearby_devices() == [{"id": "device-abc123", "name": "Test phone"}]


@pytest.mark.asyncio
async def test_nearby_pair_launches_native_nearby_mode_and_reads_sas(service, monkeypatch):
    started = []
    proc = FakeProcess()
    proc.stdout = asyncio.StreamReader()
    proc.stdout.feed_data(b"Does the other device show 123 456? [y/N]")
    proc.stdout.feed_eof()

    async def spawn(*args, **kwargs):
        started.append(args)
        return proc

    monkeypatch.setattr(asyncio, "create_subprocess_exec", spawn)
    state = await service.pair_start("device-abc123")
    assert state["state"] == "running"
    for _ in range(20):
        state = await service.pair_status()
        if state.get("sas_code"):
            break
        await asyncio.sleep(0)
    assert state["state"] == "confirmation_required"
    assert state["sas_code"] == "123456"
    assert started[0][-2:] == ("nearby", "device-abc123")
    await service.pair_cancel()


@pytest.mark.asyncio
async def test_nearby_pair_rejects_invalid_device_id_before_spawning(service, monkeypatch):
    async def spawn(*args, **kwargs):
        pytest.fail("invalid IDs must not reach the CLI")

    monkeypatch.setattr(asyncio, "create_subprocess_exec", spawn)
    with pytest.raises(NectarLinkError):
        await service.pair_start("--help")


@pytest.mark.asyncio
async def test_command_sets_private_download_directory_and_bounds_stdout(service, monkeypatch):
    proc = FakeProcess()
    proc.returncode = 0
    proc.stdout = asyncio.StreamReader()
    proc.stderr = asyncio.StreamReader()
    proc.stdout.feed_data(b"abcdef")
    proc.stdout.feed_eof()
    proc.stderr.feed_data(b"ignored stderr")
    proc.stderr.feed_eof()

    async def wait():
        return 0

    proc.wait = wait
    called = {}

    async def spawn(*args, **kwargs):
        called["args"] = args
        called["kwargs"] = kwargs
        return proc

    monkeypatch.setattr(asyncio, "create_subprocess_exec", spawn)
    monkeypatch.setattr(NectarLinkService, "_MAX_STDOUT", 3)
    assert await service._run("id") == "abc"
    downloads = service.data_dir / "downloads"
    assert called["args"][3:5] == ("--downloads-dir", str(downloads))
    assert downloads.is_dir()
    assert downloads.stat().st_mode & 0o777 == 0o700


@pytest.mark.asyncio
async def test_nearby_routes_require_confirmation_and_forward_device(monkeypatch):
    app = FastAPI()
    app.include_router(route_module.router)
    monkeypatch.setattr(route_module.ConfirmationService, "tool_rule", lambda *args: "allow")
    calls = []

    async def discover():
        calls.append("discover")
        return [{"id": "device-abc123", "name": "Test phone"}]

    async def pair(device=None):
        calls.append(device)
        return {"state": "running"}

    monkeypatch.setattr(route_module.service, "nearby_devices", discover)
    monkeypatch.setattr(route_module.service, "pair_start", pair)
    transport = httpx.ASGITransport(app=app, client=("127.0.0.1", 321))
    async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as client:
        denied = await client.post("/api/nectarlink/nearby", json={"confirmed": False})
        listed = await client.post("/api/nectarlink/nearby", json={"confirmed": True})
        invalid = await client.post(
            "/api/nectarlink/pair/nearby", json={"confirmed": True, "device": "--help"}
        )
        joined = await client.post(
            "/api/nectarlink/pair/nearby",
            json={"confirmed": True, "device": "device-abc123"},
        )
    assert denied.status_code == 403
    assert listed.json() == {"devices": [{"id": "device-abc123", "name": "Test phone"}]}
    assert invalid.status_code == 422
    assert joined.json() == {"state": "running"}
    assert calls == ["discover", "device-abc123"]


@pytest.mark.asyncio
async def test_ring_route_pauses_gateway_session(monkeypatch):
    app = FastAPI()
    app.include_router(route_module.router)
    monkeypatch.setattr(route_module.ConfirmationService, "tool_rule", lambda *args: "allow")
    state = {"paused": False, "ring_called_paused": False}

    class Paused:
        async def __aenter__(self):
            state["paused"] = True

        async def __aexit__(self, *_args):
            state["paused"] = False

    async def ring(device, off):
        state["ring_called_paused"] = state["paused"]
        return {"ok": True}

    monkeypatch.setattr(route_module.service, "ring", ring)
    monkeypatch.setattr("backend.nectarlink.gateway.session.paused", lambda: Paused())
    transport = httpx.ASGITransport(app=app, client=("127.0.0.1", 321))
    async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as client:
        response = await client.post(
            "/api/nectarlink/ring?device=device-abc123",
            json={"confirmed": True},
        )
    assert response.status_code == 200
    assert state["ring_called_paused"]
    assert not state["paused"]


def test_session_scrubs_amethyst_pair_uri_and_join_command():
    from backend.nectarlink.session import NativeSession

    raw = (
        'Scan amethyst://pair?id=abc123&s=supersecret&a=192.168.1.5:53320 '
        'or run amethyst join "token-xyz-999"'
    )
    cleaned = NativeSession._sanitize(raw)
    assert "supersecret" not in cleaned
    assert "token-xyz-999" not in cleaned
    assert "[redacted link]" in cleaned
    assert "[redacted]" in cleaned


@pytest.mark.asyncio
async def test_read_pair_output_matches_amethyst_join_command(service):
    class FakeStdout:
        def __init__(self, payload: bytes):
            self._chunks = [payload, b""]

        async def read(self, _n: int) -> bytes:
            return self._chunks.pop(0)

    class FakeProc:
        stdout = FakeStdout(b'Run:\n  amethyst join "amethyst://pair?id=123&s=sec"\n')
        returncode = None

    proc = FakeProc()
    service._pair_process = proc
    service._pair_expires_at = time.monotonic() + 60
    service._pair_state = {"state": "starting"}
    await service._read_pair_output(proc)
    assert service._pair_state["state"] == "running"
    assert service._pair_state["pairing_link"] == "amethyst://pair?id=123&s=sec"

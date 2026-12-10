import asyncio

import pytest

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
        return "Alias Desktop offline device-abc123\n"

    monkeypatch.setattr(service, "_run", run)
    assert await service.devices() == [{"name": "Alias", "id": "device-abc123"}]


@pytest.mark.asyncio
async def test_unavailable_binary_fails_closed(service, monkeypatch):
    monkeypatch.setattr(service, "availability", lambda: False)
    with pytest.raises(NectarLinkError) as error:
        await service.devices()
    assert error.value.status_code == 503


@pytest.mark.asyncio
async def test_timeout_kills_subprocess(service, monkeypatch):
    class Process:
        returncode = None
        killed = False

        async def communicate(self):
            await asyncio.sleep(5)

        def kill(self):
            self.killed = True

        async def wait(self):
            self.returncode = -9

    proc = Process()

    async def spawn(*args, **kwargs):
        return proc

    monkeypatch.setattr("asyncio.create_subprocess_exec", spawn)
    with pytest.raises(NectarLinkError) as error:
        await service._run("devices", timeout=0.001)
    assert error.value.status_code == 504
    assert proc.killed


@pytest.mark.asyncio
async def test_nonzero_exit_does_not_disclose_cli_output(service, monkeypatch):
    class Process:
        returncode = 1

        async def communicate(self):
            return b"pairing-secret", b"private details"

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

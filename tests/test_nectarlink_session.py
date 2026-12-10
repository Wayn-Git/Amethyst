import asyncio
import os
import sys
from types import SimpleNamespace

import pytest

from backend.nectarlink.session import NativeSession


@pytest.fixture
def service(tmp_path):
    return SimpleNamespace(
        binary=sys.executable,
        data_dir=tmp_path / "identity",
        download_dir=tmp_path / "downloads",
        _lock=asyncio.Lock(),
        availability=lambda: True,
    )


@pytest.mark.asyncio
async def test_start_stop_and_downloads_argument(service, tmp_path):
    script = tmp_path / "cli.py"
    args_path = tmp_path / "args"
    script.write_text(
        "import pathlib,sys,time\n"
        f"pathlib.Path({str(args_path)!r}).write_text(' '.join(sys.argv[1:]))\n"
        "print('notification received', flush=True)\n"
        "print('nectarlink join \\\"pair-secret\\\"', file=sys.stderr, flush=True)\n"
        "time.sleep(30)\n"
    )
    service.binary = sys.executable
    session = NativeSession(service)
    session._start_args = ("-u", str(script))
    # Exercise the real process lifecycle while retaining a Python fixture executable.
    async with service._lock:
        await session._spawn(session._start_args)
    session._restart = True
    await asyncio.sleep(0.1)
    args = args_path.read_text()
    assert "--downloads-dir" in args
    assert str(service.download_dir) in args
    state = await session.status()
    assert state["state"] == "running"
    assert any(event["message"] == "notification received" for event in state["events"])
    assert all("pair-secret" not in event["message"] for event in state["events"])
    await session.stop()
    assert (await session.status())["state"] == "stopped"


@pytest.mark.asyncio
async def test_start_uses_native_run_command(service):
    service.binary = sys.executable
    script = service.data_dir.parent / "native-cli.py"
    script.write_text("import sys,time; print(' '.join(sys.argv[1:]), flush=True); time.sleep(30)")
    session = NativeSession(service)
    session._start_args = ("-u", str(script))
    await session.start()
    assert (await session.status())["state"] == "running"
    await session.stop()


@pytest.mark.asyncio
async def test_paused_yields_lock_and_resumes_session(service):
    session = NativeSession(service)
    session._start_args = ("run",)
    session.service.binary = sys.executable
    cli = service.data_dir.parent / "cli.py"
    cli.write_text("import time; time.sleep(30)")
    session._start_args = ("-u", str(cli))
    await session.start()
    old_proc = session.process
    async with session.paused():
        assert service._lock.locked()
        assert old_proc.returncode is not None
        assert (await session.status())["state"] == "stopped"
    assert not service._lock.locked()
    assert (await session.status())["state"] == "running"
    await session.stop()


@pytest.mark.asyncio
async def test_event_buffer_is_bounded_and_secrets_redacted(service, tmp_path):
    session = NativeSession(service, max_events=2)
    proc = await asyncio.create_subprocess_exec(
        sys.executable, "-u", "-c",
        "print('first'); print('nectarlink join \\\"private-link\\\"'); print('third')",
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
    )
    session.process = proc
    session._reader = asyncio.create_task(session._read_stdout(proc))
    await proc.wait()
    await session._reader
    assert len(session.events) == 2
    assert all("private-link" not in event["message"] for event in session.events)


@pytest.mark.asyncio
async def test_concurrent_start_is_idempotent(service):
    session = NativeSession(service)
    script = service.data_dir.parent / "cli.py"
    script.write_text("import time; time.sleep(30)")
    session._start_args = ("-u", str(script))
    first, second = await asyncio.gather(session.start(), session.start())
    assert first["state"] == second["state"] == "running"
    await session.stop()

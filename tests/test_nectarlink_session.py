import asyncio
import sys
from types import SimpleNamespace

import pytest

from backend.nectarlink.session import NativeSession


def fake_cli(path, body="import time; time.sleep(30)"):
    path.write_text("#!/usr/bin/env python3\nimport sys\n" + body + "\n")
    path.chmod(0o755)
    return path


@pytest.fixture
def service(tmp_path):
    binary = fake_cli(tmp_path / "nectarlink")
    return SimpleNamespace(
        binary=str(binary),
        data_dir=tmp_path / "identity",
        download_dir=tmp_path / "downloads",
        _lock=asyncio.Lock(),
        availability=lambda: True,
    )


@pytest.mark.asyncio
async def test_start_stop_and_downloads_argument(service, tmp_path):
    script = tmp_path / "cli.py"
    fake_cli(
        script,
        "import sys,time\n"
        "print('args=' + ' '.join(sys.argv[1:]), flush=True)\n"
        "print('notification received', flush=True)\n"
        "print('nectarlink join \\\"pair-secret\\\"', file=sys.stderr, flush=True)\n"
        "time.sleep(30)\n",
    )
    service.binary = str(script)
    session = NativeSession(service)
    await session.start()
    await asyncio.sleep(0.1)
    state = await session.status()
    assert state["state"] == "running"
    args_event = next(
        event["message"] for event in state["events"] if event["message"].startswith("args=")
    )
    assert "run" in args_event and "--downloads-dir" in args_event
    assert str(service.download_dir) in args_event
    assert any(event["message"] == "notification received" for event in state["events"])
    assert all("pair-secret" not in event["message"] for event in state["events"])
    await session.stop()
    assert (await session.status())["state"] == "stopped"


@pytest.mark.asyncio
async def test_start_uses_native_run_command(service):
    session = NativeSession(service)
    await session.start()
    assert session._start_args == ("run",)
    assert (await session.status())["state"] == "running"
    await session.stop()


@pytest.mark.asyncio
async def test_paused_yields_lock_and_resumes_session(service):
    session = NativeSession(service)
    await session.start()
    old_proc = session.process
    async with session.paused():
        assert not service._lock.locked()
        assert old_proc.returncode is not None
        assert (await session.status())["state"] == "stopped"
    assert not service._lock.locked()
    assert (await session.status())["state"] == "running"
    await session.stop()


@pytest.mark.asyncio
async def test_event_buffer_is_bounded_and_secrets_redacted(service, tmp_path):
    session = NativeSession(service, max_events=2)
    proc = await asyncio.create_subprocess_exec(
        sys.executable,
        "-u",
        "-c",
        "print('first'); print('nectarlink join \\\"private-link\\\"'); print('third')",
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL,
    )
    session.process = proc
    session._reader = asyncio.create_task(session._read_stdout(proc))
    await proc.wait()
    await session._reader
    assert len(session.events) == 2
    assert all("private-link" not in event["message"] for event in session.events)
    await asyncio.sleep(0)


@pytest.mark.asyncio
async def test_stdout_strips_ansi_controls_and_stderr_is_never_exposed(service):
    session = NativeSession(service)
    proc = await asyncio.create_subprocess_exec(
        sys.executable,
        "-u",
        "-c",
        (
            "import sys; print('\\x1b[31mnotice\\x1b[0m\\x01ok'); print('private "
            "stderr', file=sys.stderr)"
        ),
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    session.process = proc
    session._reader = asyncio.create_task(session._read_stdout(proc))
    session._stderr_reader = asyncio.create_task(session._read_stderr(proc))
    await proc.wait()
    await asyncio.gather(session._reader, session._stderr_reader)
    assert [event["message"] for event in session.events] == ["noticeok"]


@pytest.mark.asyncio
async def test_session_lifecycle_fails_fast_while_command_owns_service_lock(service):
    from backend.nectarlink.service import NectarLinkError

    session = NativeSession(service)
    await service._lock.acquire()
    try:
        for operation in (session.start, session.stop):
            with pytest.raises(NectarLinkError) as error:
                await operation()
            assert error.value.status_code == 409
        with pytest.raises(NectarLinkError) as error:
            async with session.paused():
                pytest.fail("pause unexpectedly entered")
        assert error.value.status_code == 409
    finally:
        service._lock.release()


@pytest.mark.asyncio
async def test_lifecycle_lock_serializes_nested_pauses(service):
    session = NativeSession(service)
    await session.start()
    entered, release = asyncio.Event(), asyncio.Event()

    async def first_pause():
        async with session.paused():
            entered.set()
            await release.wait()

    first = asyncio.create_task(first_pause())
    await entered.wait()
    second_entered = asyncio.Event()

    async def second_pause():
        async with session.paused():
            second_entered.set()

    second = asyncio.create_task(second_pause())
    await asyncio.sleep(0.05)
    assert not second_entered.is_set()
    assert (await session.status())["state"] == "stopped"
    release.set()
    await asyncio.gather(first, second)
    assert second_entered.is_set()
    assert (await session.status())["state"] == "running"
    await session.stop()


@pytest.mark.asyncio
async def test_concurrent_start_is_idempotent(service):
    session = NativeSession(service)
    first, second = await asyncio.gather(session.start(), session.start())
    assert first["state"] == second["state"] == "running"
    await session.stop()

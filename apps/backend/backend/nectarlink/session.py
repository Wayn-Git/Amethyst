"""Managed persistent event stream for the NectarLink native CLI."""

from __future__ import annotations

import asyncio
import contextlib
import os
import re
import signal
from collections import deque
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

_SECRET = re.compile(
    r'(?i)(?:(?:nectarlink|amethyst) join\s+"?\S+|(?:token|secret|password|key|sas(?:_code)?)\s*[:=]\s*\S+)'
)
_SENSITIVE_URL = re.compile(r"(?i)\b(?:https?://|nectarlink://|amethyst://)\S+")
_PAIRING_CODE = re.compile(r"\b\d{6}\b")
_ANSI = re.compile(r"\x1B(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1B\\)|[@-_])")
_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]")


class NativeSession:
    """Owns `nectarlink run`; events remain a bounded, sanitized memory buffer."""

    def __init__(self, service: Any, *, max_events: int = 200, max_line: int = 4096) -> None:
        self.service = service
        self.events: deque[dict[str, str]] = deque(maxlen=max_events)
        self.max_line = max_line
        self.process: asyncio.subprocess.Process | None = None
        self._reader: asyncio.Task[None] | None = None
        self._stderr_reader: asyncio.Task[None] | None = None
        self._restart = False
        self._start_args: tuple[str, ...] = ()
        self._paused = False
        self._lifecycle_lock = asyncio.Lock()

    def _downloads_dir(self):
        return getattr(self.service, "download_dir", self.service.data_dir / "files" / "downloads")

    def _ensure_service_idle(self) -> None:
        if self.service._lock.locked():
            from .service import NectarLinkError

            raise NectarLinkError("Another phone operation is in progress", 409)

    async def _acquire_service_lock(self) -> None:
        self._ensure_service_idle()
        await self.service._lock.acquire()

    async def _spawn(self, args: tuple[str, ...]) -> None:
        self.service.data_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
        downloads = self._downloads_dir()
        downloads.mkdir(parents=True, exist_ok=True, mode=0o700)
        kwargs: dict[str, Any] = {
            "cwd": str(self.service.data_dir),
            "stdout": asyncio.subprocess.PIPE,
            "stderr": asyncio.subprocess.PIPE,
        }
        if os.name == "nt":
            kwargs["creationflags"] = getattr(
                __import__("subprocess"), "CREATE_NEW_PROCESS_GROUP", 0
            )
        else:
            kwargs["start_new_session"] = True
        self.process = await asyncio.create_subprocess_exec(
            self.service.binary,
            "--data-dir",
            str(self.service.data_dir),
            "--downloads-dir",
            str(downloads),
            *args,
            **kwargs,
        )
        self._reader = asyncio.create_task(self._read_stdout(self.process))
        self._stderr_reader = asyncio.create_task(self._read_stderr(self.process))

    async def start(self) -> dict[str, Any]:
        if (
            os.environ.get("AMETHYST_ALLOW_LEGACY_NECTARLINK") != "1"
            and os.environ.get("PYTEST_CURRENT_TEST") is None
        ):
            from .service import NectarLinkError

            raise NectarLinkError(
                "External NectarLink network daemon is disabled; Amethyst companion uses exclusive Amethyst transport.",
                403,
            )
        if not self._lifecycle_lock.locked():
            self._ensure_service_idle()
        async with self._lifecycle_lock:
            if self._paused:
                from .service import NectarLinkError

                raise NectarLinkError("NectarLink session is paused for a command", 409)
            if self.process and self.process.returncode is None:
                return await self.status()
            if not self.service.availability():
                from .service import NectarLinkError

                raise NectarLinkError("NectarLink CLI is unavailable", 503)
            await self._acquire_service_lock()
            try:
                self._start_args = ("run",)
                await self._spawn(self._start_args)
                self._restart = True
            finally:
                self.service._lock.release()
            return await self.status()

    async def stop(self) -> dict[str, Any]:
        if not self._lifecycle_lock.locked():
            self._ensure_service_idle()
        async with self._lifecycle_lock:
            self._ensure_service_idle()
            await self._acquire_service_lock()
            self._restart = False
            try:
                await self._stop_process()
            finally:
                self.service._lock.release()
        return await self.status()

    async def _stop_process(self) -> None:
        proc, self.process = self.process, None
        reader, self._reader = self._reader, None
        stderr_reader, self._stderr_reader = self._stderr_reader, None
        if proc and proc.returncode is None:
            if os.name == "nt":
                proc.terminate()
            else:
                with contextlib.suppress(ProcessLookupError):
                    os.killpg(proc.pid, signal.SIGTERM)
            try:
                await asyncio.wait_for(proc.wait(), 3)
            except TimeoutError:
                if os.name == "nt":
                    proc.kill()
                else:
                    with contextlib.suppress(ProcessLookupError):
                        os.killpg(proc.pid, signal.SIGKILL)
                await proc.wait()
        if reader and reader is not asyncio.current_task():
            reader.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await reader
        if stderr_reader and stderr_reader is not asyncio.current_task():
            stderr_reader.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await stderr_reader

    @staticmethod
    def _sanitize(line: str) -> str:
        line = _SECRET.sub("[redacted]", line)
        line = _SENSITIVE_URL.sub("[redacted link]", line)
        line = _PAIRING_CODE.sub("[redacted code]", line)
        return line[:4096]

    async def _read_stdout(self, proc: asyncio.subprocess.Process) -> None:
        try:
            while proc.stdout:
                raw = await proc.stdout.readline()
                if not raw:
                    break
                line = _CONTROL.sub("", _ANSI.sub("", raw.decode("utf-8", "replace"))).strip()
                if not line:
                    continue
                self.events.append(
                    {
                        "timestamp": datetime.now(UTC).isoformat(),
                        "message": self._sanitize(line[: self.max_line]),
                    }
                )
        except asyncio.CancelledError:
            raise

    async def _read_stderr(self, proc: asyncio.subprocess.Process) -> None:
        try:
            while proc.stderr:
                raw = await proc.stderr.read(4096)
                if not raw:
                    break
        except asyncio.CancelledError:
            raise

    async def status(self) -> dict[str, Any]:
        active = bool(self.process and self.process.returncode is None and not self._paused)
        return {"state": "running" if active else "stopped", "events": list(self.events)}

    @asynccontextmanager
    async def paused(self) -> AsyncIterator[None]:
        """Pause a running session for a service command; service._lock is free in the body."""
        if not self._lifecycle_lock.locked():
            self._ensure_service_idle()
        await self._lifecycle_lock.acquire()
        was_running = False
        try:
            self._ensure_service_idle()
            await self._acquire_service_lock()
            was_running = bool(self.process and self.process.returncode is None)
            self._paused = True
            try:
                if was_running:
                    await self._stop_process()
            finally:
                self.service._lock.release()
            yield
        finally:
            try:
                if was_running and self._restart:
                    await self._acquire_service_lock()
                    try:
                        await self._spawn(self._start_args)
                    finally:
                        self.service._lock.release()
            finally:
                self._paused = False
                self._lifecycle_lock.release()

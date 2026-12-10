"""Managed persistent event stream for the NectarLink native CLI."""

from __future__ import annotations

import asyncio
import contextlib
import os
import re
import signal
from collections import deque
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Any, AsyncIterator


_SECRET = re.compile(r'(?i)(?:nectarlink join\s+"?\S+|(?:token|secret|password|key|sas(?:_code)?)\s*[:=]\s*\S+)')
_SENSITIVE_URL = re.compile(r'(?i)\b(?:https?://|nectarlink://)\S+')
_PAIRING_CODE = re.compile(r'\b\d{6}\b')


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

    def _downloads_dir(self):
        return getattr(self.service, "download_dir", self.service.data_dir / "downloads")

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
            kwargs["creationflags"] = getattr(__import__("subprocess"), "CREATE_NEW_PROCESS_GROUP", 0)
        else:
            kwargs["start_new_session"] = True
        self.process = await asyncio.create_subprocess_exec(
            self.service.binary, "--data-dir", str(self.service.data_dir),
            "--downloads-dir", str(downloads), *args, **kwargs,
        )
        self._reader = asyncio.create_task(self._read_stdout(self.process))
        self._stderr_reader = asyncio.create_task(self._read_stderr(self.process))

    async def start(self) -> dict[str, Any]:
        if self._paused:
            from .service import NectarLinkError
            raise NectarLinkError("NectarLink session is paused for a command", 409)
        if self.process and self.process.returncode is None:
            return await self.status()
        if not self.service.availability():
            from .service import NectarLinkError
            raise NectarLinkError("NectarLink CLI is unavailable", 503)
        self._start_args = ("run",)
        async with self.service._lock:
            await self._spawn(self._start_args)
        self._restart = True
        return await self.status()

    async def stop(self) -> dict[str, Any]:
        self._restart = False
        async with self.service._lock:
            await self._stop_process()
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
            except asyncio.TimeoutError:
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
                line = raw.decode("utf-8", "replace").strip()
                if not line:
                    continue
                self.events.append({"timestamp": datetime.now(timezone.utc).isoformat(),
                                    "message": self._sanitize(line[:self.max_line])})
        except asyncio.CancelledError:
            raise

    async def _read_stderr(self, proc: asyncio.subprocess.Process) -> None:
        try:
            while proc.stderr:
                raw = await proc.stderr.readline()
                if not raw:
                    break
                line = self._sanitize(raw.decode("utf-8", "replace").strip())
                if line:
                    self.events.append({"timestamp": datetime.now(timezone.utc).isoformat(),
                                        "message": line[:self.max_line], "stream": "stderr"})
        except asyncio.CancelledError:
            raise

    async def status(self) -> dict[str, Any]:
        active = bool(self.process and self.process.returncode is None and not self._paused)
        return {"state": "running" if active else "stopped", "events": list(self.events)}

    @asynccontextmanager
    async def paused(self) -> AsyncIterator[None]:
        """Temporarily yield CLI ownership to a short command, then resume `run`."""
        await self.service._lock.acquire()
        was_running = bool(self.process and self.process.returncode is None)
        self._paused = True
        try:
            if was_running:
                await self._stop_process()
            self.service._lock.release()
            yield
        finally:
            try:
                await self.service._lock.acquire()
                if was_running and self._restart:
                    await self._spawn(self._start_args)
            finally:
                self._paused = False
                self.service._lock.release()

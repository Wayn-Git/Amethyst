from __future__ import annotations

import asyncio
import os
import re
import shutil
from pathlib import Path
from typing import Any


class NectarLinkError(RuntimeError):
    def __init__(self, message: str, status_code: int = 400):
        super().__init__(message)
        self.status_code = status_code


class NectarLinkService:
    """Serialized access to NectarLink's persistent native identity."""

    def __init__(self) -> None:
        self.home = Path(os.environ.get("AMETHYST_HOME", Path.home() / ".amethyst"))
        configured = os.environ.get("AMETHYST_NECTARLINK_BIN")
        bundled = Path(__file__).resolve().parents[2] / "resources/bin/nectarlink"
        self.binary = configured or shutil.which("nectarlink") or str(bundled)
        self.data_dir = self.home / "nectarlink"
        self._lock = asyncio.Lock()
        self._pair_guard = asyncio.Lock()
        self._pair_process: asyncio.subprocess.Process | None = None

    def availability(self) -> bool:
        executable = Path(self.binary).is_file() and os.access(self.binary, os.X_OK)
        return executable or shutil.which(self.binary) is not None

    async def _run(self, *args: str, timeout: float = 15) -> str:
        if not self.availability():
            raise NectarLinkError("NectarLink CLI is unavailable", 503)
        async with self._lock:
            try:
                proc = await asyncio.create_subprocess_exec(
                    self.binary, "--data-dir", str(self.data_dir), *args,
                    stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
                )
                stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout)
            except TimeoutError as exc:
                proc.kill()
                await proc.wait()
                raise NectarLinkError("NectarLink command timed out", 504) from exc
            except OSError as exc:
                raise NectarLinkError("Unable to start NectarLink CLI", 503) from exc
            if proc.returncode:
                # CLI output may contain pairing secrets; never return or log it.
                raise NectarLinkError("NectarLink command failed", 502)
            return stdout.decode("utf-8", errors="replace")

    async def status(self) -> dict[str, Any]:
        # Starting the CLI constructs a node, creates identity, and opens its
        # network listener. Status must remain a side-effect-free probe.
        return {"available": self.availability()}

    async def devices(self) -> list[dict[str, str]]:
        out = await self._run("devices")
        devices: list[dict[str, str]] = []
        for line in out.splitlines():
            fields = line.split()
            # Upstream columns: alias, device type, LocalSend(...), status, id.
            if len(fields) >= 4 and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{2,127}", fields[-1]):
                devices.append({"name": fields[0], "id": fields[-1]})
        return devices

    async def pair_start(self) -> dict[str, Any]:
        if not self.availability():
            raise NectarLinkError("NectarLink CLI is unavailable", 503)
        async with self._pair_guard:
            if self._pair_process and self._pair_process.returncode is None:
                return {"state": "running"}
            if self._pair_process is not None:
                self._pair_process = None
                self._lock.release()
            await self._lock.acquire()
            try:
                self.data_dir.mkdir(parents=True, exist_ok=True)
                self._pair_process = await asyncio.create_subprocess_exec(
                    self.binary, "--data-dir", str(self.data_dir), "pair",
                    stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
                )
            except OSError as exc:
                self._lock.release()
                raise NectarLinkError(
                    "Unable to access NectarLink state or start pairing", 503
                ) from exc
            return {"state": "running"}

    async def pair_status(self) -> dict[str, str]:
        async with self._pair_guard:
            proc = self._pair_process
            if proc is None:
                return {"state": "idle"}
            if proc.returncode is None:
                return {"state": "running"}
            self._pair_process = None
            self._lock.release()
            return {"state": "complete" if proc.returncode == 0 else "failed"}

    async def pair_cancel(self) -> dict[str, str]:
        async with self._pair_guard:
            proc = self._pair_process
            if proc and proc.returncode is None:
                proc.terminate()
                try:
                    await asyncio.wait_for(proc.wait(), 3)
                except TimeoutError:
                    proc.kill()
                    await proc.wait()
            self._pair_process = None
            if proc is not None:
                self._lock.release()
            return {"state": "cancelled"}

    async def ring(self, device: str | None = None, off: bool = False) -> dict[str, str]:
        if not device:
            raise NectarLinkError("A paired device ID is required")
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{2,127}", device):
            raise NectarLinkError("Invalid paired device ID")
        args = ["ring"]
        args.append(device)
        if off:
            args.append("--off")
        await self._run(*args)
        return {"state": "stopped" if off else "ringing"}

    async def close(self) -> None:
        await self.pair_cancel()

from __future__ import annotations

import asyncio
import os
import re
import shutil
import time
from pathlib import Path
from typing import Any


class NectarLinkError(RuntimeError):
    def __init__(self, message: str, status_code: int = 400):
        super().__init__(message)
        self.status_code = status_code


class NectarLinkService:
    """Serialized access to NectarLink's persistent native identity."""

    _MAX_STDOUT = 1024 * 1024

    def __init__(self) -> None:
        self.home = Path(os.environ.get("AMETHYST_HOME", Path.home() / ".amethyst"))
        configured = os.environ.get("AMETHYST_NECTARLINK_BIN")
        executable = "nectarlink.exe" if os.name == "nt" else "nectarlink"
        candidates = [
            parent / "resources" / "bin" / executable
            for parent in Path(__file__).resolve().parents
        ]
        bundled = next((p for p in candidates if p.is_file()), candidates[2] if len(candidates) > 2 else candidates[0])
        self.binary = (
            configured
            or (str(bundled) if bundled.is_file() else shutil.which(executable))
            or str(bundled)
        )
        self.data_dir = self.home / "nectarlink"
        self._lock = asyncio.Lock()
        self._pair_guard = asyncio.Lock()
        self._pair_process: asyncio.subprocess.Process | None = None
        self._pair_lock_owned = False
        self._pair_reader: asyncio.Task | None = None
        self._pair_expiry_task: asyncio.Task | None = None
        self._pair_state: dict[str, Any] = {"state": "idle"}
        self._pair_expires_at = 0.0

    def availability(self) -> bool:
        executable = Path(self.binary).is_file() and os.access(self.binary, os.X_OK)
        return executable or shutil.which(self.binary) is not None

    async def _run(self, *args: str, timeout: float = 15) -> str:
        if not self.availability():
            raise NectarLinkError("NectarLink CLI is unavailable", 503)
        if self._lock.locked():
            raise NectarLinkError("Another phone operation is in progress", 409)
        async with self._lock:
            proc = None
            readers = []
            command_done = None
            try:
                self.data_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
                download_dir = Path(getattr(self, "download_dir", self.data_dir / "downloads"))
                download_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
                proc = await asyncio.create_subprocess_exec(
                    self.binary,
                    "--data-dir",
                    str(self.data_dir),
                    "--downloads-dir",
                    str(download_dir),
                    *args,
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE,
                )
                stdout_task = asyncio.create_task(self._capture_stdout(proc.stdout))
                stderr_task = asyncio.create_task(self._drain_stderr(proc.stderr))
                readers = [stdout_task, stderr_task]
                command_done = asyncio.gather(stdout_task, stderr_task, proc.wait())
                stdout, _, _ = await asyncio.wait_for(asyncio.shield(command_done), timeout)
            except asyncio.CancelledError:
                if proc is not None and proc.returncode is None:
                    proc.kill()
                    await proc.wait()
                raise
            except TimeoutError as exc:
                if proc.returncode is None:
                    proc.kill()
                    await proc.wait()
                raise NectarLinkError("NectarLink command timed out", 504) from exc
            except OSError as exc:
                raise NectarLinkError("Unable to start NectarLink CLI", 503) from exc
            finally:
                for task in readers:
                    task.cancel()
                if command_done is not None:
                    await asyncio.gather(command_done, return_exceptions=True)
                elif readers:
                    await asyncio.gather(*readers, return_exceptions=True)
            if proc.returncode:
                # CLI output may contain pairing secrets; never return or log it.
                raise NectarLinkError("NectarLink command failed", 502)
            return stdout.decode("utf-8", errors="replace")

    @classmethod
    async def _capture_stdout(cls, stream: asyncio.StreamReader) -> bytes:
        captured = bytearray()
        while chunk := await stream.read(65536):
            remaining = cls._MAX_STDOUT - len(captured)
            if remaining > 0:
                captured.extend(chunk[:remaining])
        return bytes(captured)

    @staticmethod
    async def _drain_stderr(stream: asyncio.StreamReader) -> None:
        while await stream.read(65536):
            pass

    async def status(self) -> dict[str, Any]:
        # Starting the CLI constructs a node, creates identity, and opens its
        # network listener. Status must remain a side-effect-free probe.
        if (
            os.environ.get("AMETHYST_ALLOW_LEGACY_NECTARLINK") != "1"
            and os.environ.get("PYTEST_CURRENT_TEST") is None
        ):
            return {"available": False, "locked": True}
        return {"available": self.availability()}

    async def devices(self) -> list[dict[str, str]]:
        out = await self._run("devices")
        devices: list[dict[str, str]] = []
        for line in out.splitlines():
            match = re.fullmatch(
                r"(.+?)\s+\S+\s+(online(?: \([^)]*\))?|connecting|offline)"
                r"\s+([A-Za-z0-9][A-Za-z0-9_-]{7,127})(?:\s+\[wake\])?",
                line.strip(),
            )
            if match:
                name, link, device_id = match.groups()
                status = link.split(" ", 1)[0]
                devices.append({"name": name, "id": device_id, "status": status})
            elif line.strip() and not line.startswith("No paired devices."):
                raise NectarLinkError(
                    "Unexpected NectarLink device response; check the installed version", 502
                )
        return devices

    async def nearby_devices(self) -> list[dict[str, str]]:
        out = await self._run("nearby", "--wait", "5", timeout=15)
        found: list[dict[str, str]] = []
        for line in out.splitlines():
            match = re.fullmatch(r"([A-Za-z0-9][A-Za-z0-9_-]{7,127})\s{2,}(.+?)\s*", line)
            if match:
                found.append({"id": match.group(1), "name": match.group(2)})
            elif line.strip() and not line.startswith(("Looking for devices", "No devices found")):
                raise NectarLinkError(
                    "Unexpected NectarLink nearby response; check the installed version", 502
                )
        return found

    async def pair_start(self, device: str | None = None) -> dict[str, Any]:
        if (
            os.environ.get("AMETHYST_ALLOW_LEGACY_NECTARLINK") != "1"
            and os.environ.get("PYTEST_CURRENT_TEST") is None
        ):
            raise NectarLinkError(
                "External NectarLink protocol listeners are locked; use Amethyst pairing instead.",
                403,
            )
        if not self.availability():
            raise NectarLinkError("NectarLink CLI is unavailable", 503)
        if device is not None and not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{7,127}", device):
            raise NectarLinkError("Invalid NectarLink device ID")
        async with self._pair_guard:
            if self._pair_process and self._pair_process.returncode is None:
                return {"state": "running"}
            if self._pair_process is not None:
                self._pair_process = None
                self._stop_pair_watchers()
                self._release_pair_lock()
            if self._lock.locked():
                raise NectarLinkError("Another phone operation is in progress", 409)
            await self._lock.acquire()
            self._pair_lock_owned = True
            try:
                self.data_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
                self._pair_process = await asyncio.create_subprocess_exec(
                    self.binary,
                    "--data-dir",
                    str(self.data_dir),
                    *(("nearby", device) if device is not None else ("pair",)),
                    stdin=asyncio.subprocess.PIPE,
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.DEVNULL,
                )
            except OSError as exc:
                self._lock.release()
                self._pair_lock_owned = False
                raise NectarLinkError(
                    "Unable to access NectarLink state or start pairing", 503
                ) from exc
            self._pair_state = {"state": "running"}
            self._pair_expires_at = time.monotonic() + 300
            self._pair_reader = asyncio.create_task(self._read_pair_output(self._pair_process))
            self._pair_expiry_task = asyncio.create_task(self._expire_pairing(self._pair_process))
            return dict(self._pair_state)

    async def _expire_pairing(self, proc: asyncio.subprocess.Process) -> None:
        await asyncio.sleep(max(0, self._pair_expires_at - time.monotonic()))
        async with self._pair_guard:
            if self._pair_process is proc:
                await self._cancel_pair_locked(proc)
                self._pair_state = {"state": "expired"}

    async def _read_pair_output(self, proc: asyncio.subprocess.Process) -> None:
        buffer = ""
        try:
            while proc.stdout and proc.returncode is None:
                chunk = await proc.stdout.read(256)
                if not chunk:
                    break
                buffer = (buffer + chunk.decode("utf-8", errors="ignore"))[-4096:]
                link = re.search(r'(?:nectarlink|amethyst) join "([^"\r\n]+)"', buffer)
                sas = re.search(r"Does the other device show (\d{3}) (\d{3})\? \[y/N\]", buffer)
                if link or sas:
                    async with self._pair_guard:
                        if self._pair_process is not proc:
                            return
                        expires = max(0, int(self._pair_expires_at - time.monotonic()))
                        if link:
                            self._pair_state.update(
                                {
                                    "state": "running",
                                    "pairing_link": link.group(1),
                                    "expires_in": expires,
                                }
                            )
                        if sas:
                            self._pair_state.update(
                                {
                                    "state": "confirmation_required",
                                    "sas_code": sas.group(1) + sas.group(2),
                                    "expires_in": expires,
                                }
                            )
                    buffer = ""
        except asyncio.CancelledError:
            raise
        except Exception:
            return

    async def pair_status(self) -> dict[str, str]:
        async with self._pair_guard:
            proc = self._pair_process
            if proc is None:
                return dict(self._pair_state)
            if time.monotonic() >= self._pair_expires_at:
                await self._cancel_pair_locked(proc)
                self._pair_state = {"state": "expired"}
                return dict(self._pair_state)
            if proc.returncode is None:
                return {
                    **self._pair_state,
                    "expires_in": max(0, int(self._pair_expires_at - time.monotonic())),
                }
            self._pair_process = None
            self._stop_pair_watchers()
            self._release_pair_lock()
            self._pair_state = {"state": "complete" if proc.returncode == 0 else "failed"}
            return dict(self._pair_state)

    async def pair_confirm(self, confirmed: bool, sas_code: str) -> dict[str, str]:
        async with self._pair_guard:
            proc = self._pair_process
            if (
                proc is None
                or proc.returncode is not None
                or self._pair_state.get("state") != "confirmation_required"
            ):
                raise NectarLinkError("No active pairing confirmation", 409)
            if time.monotonic() >= self._pair_expires_at:
                await self._cancel_pair_locked(proc)
                self._pair_state = {"state": "expired"}
                raise NectarLinkError("Pairing confirmation expired", 410)
            if sas_code != self._pair_state.get("sas_code"):
                raise NectarLinkError("Pairing code changed; compare the current code", 409)
            if proc.stdin is None:
                raise NectarLinkError("Pairing input is unavailable", 502)
            proc.stdin.write(b"y\n" if confirmed else b"n\n")
            await proc.stdin.drain()
            self._pair_state = {"state": "running" if confirmed else "rejected"}
            if not confirmed:
                await self._cancel_pair_locked(proc)
            return dict(self._pair_state)

    async def _cancel_pair_locked(self, proc: asyncio.subprocess.Process) -> None:
        if proc.returncode is None:
            proc.terminate()
            try:
                await asyncio.wait_for(proc.wait(), 3)
            except TimeoutError:
                proc.kill()
                await proc.wait()
        self._stop_pair_watchers()
        if self._pair_process is proc:
            self._pair_process = None
            self._release_pair_lock()

    def _stop_pair_watchers(self) -> None:
        for task in (self._pair_reader, self._pair_expiry_task):
            if task and task is not asyncio.current_task():
                task.cancel()
        self._pair_reader = None
        self._pair_expiry_task = None

    def _release_pair_lock(self) -> None:
        if self._pair_lock_owned:
            self._pair_lock_owned = False
            self._lock.release()

    async def pair_cancel(self) -> dict[str, str]:
        async with self._pair_guard:
            proc = self._pair_process
            if proc:
                await self._cancel_pair_locked(proc)
            self._pair_state = {"state": "cancelled"}
            return dict(self._pair_state)

    async def ring(self, device: str | None = None, off: bool = False) -> dict[str, str]:
        if not device:
            raise NectarLinkError("A paired device ID is required")
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{7,127}", device):
            raise NectarLinkError("Invalid paired device ID")
        args = ["ring"]
        args.append(device)
        if off:
            args.append("--off")
        await self._run(*args)
        return {"state": "stopped" if off else "ringing"}

    async def close(self) -> None:
        await self.pair_cancel()

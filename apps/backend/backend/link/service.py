"""Lifecycle and state management for the native `amethyst-link` QUIC tunnel."""

from __future__ import annotations

import asyncio
import base64
import hmac
import json
import logging
import os
import secrets
import shutil
import socket
import subprocess
import time
from pathlib import Path
from typing import Any

log = logging.getLogger(__name__)

ALPN_TUNNEL = "amethyst/0"
ALPN_PAIR = "amethyst-pair/0"
PAIR_SCHEME = "amethyst-link://pair"


def _clean_host_name(raw: str) -> str:
    kept = "".join(ch for ch in raw if ch.isalnum() or ch in " -_.")[:48].strip()
    return kept or "Amethyst PC"


class LinkService:
    """Manages the Amethyst-isolated `amethyst-link` daemon and peer allowlist."""

    def __init__(self, home: Path | None = None) -> None:
        self.home = home or Path(os.environ.get("AMETHYST_HOME", Path.home() / ".amethyst"))
        self.data_dir = self.home / "link"
        self.peers_path = self.data_dir / "peers.json"
        self.device_peers_path = self.data_dir / "device_peers.json"
        self.status_path = self.data_dir / "status.json"
        self.pairing_path = self.data_dir / "pairing.json"
        self.process: asyncio.subprocess.Process | None = None
        self._target_port: int | None = None
        self._api_port: int | None = None
        self._endpoint_id: str | None = None
        self._active_pair_secret: str | None = None
        self._active_pair_expires_at: float = 0.0
        self._stderr_task: asyncio.Task[None] | None = None
        self._lock = asyncio.Lock()

    def resolve_binary(self) -> str | None:
        configured = os.environ.get("AMETHYST_LINK_BIN", "").strip()
        if configured:
            p = Path(configured)
            if p.is_file() and os.access(p, os.X_OK):
                return str(p)
        exe = "amethyst-link.exe" if os.name == "nt" else "amethyst-link"
        here = Path(__file__).resolve()
        candidates = [
            *(parent / "resources" / "bin" / exe for parent in here.parents),
            *(parent / "apps" / "native" / "amethyst-link" / "target" / "release" / exe for parent in here.parents),
            *(parent / "apps" / "native" / "amethyst-link" / "target" / "debug" / exe for parent in here.parents),
        ]
        for cand in candidates:
            if cand.is_file() and os.access(cand, os.X_OK):
                return str(cand)
        return shutil.which(exe)

    def available(self) -> bool:
        return self.resolve_binary() is not None

    def _ensure_dir(self) -> None:
        self.data_dir.mkdir(parents=True, exist_ok=True)
        try:
            os.chmod(self.data_dir, 0o700)
        except OSError:
            pass

    def _atomic_write_json(self, path: Path, payload: dict[str, Any]) -> None:
        self._ensure_dir()
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
        try:
            os.chmod(tmp, 0o600)
        except OSError:
            pass
        os.replace(tmp, path)

    def _read_device_peers(self) -> dict[str, str]:
        try:
            data = json.loads(self.device_peers_path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return {
                    str(k): str(v).strip()
                    for k, v in data.items()
                    if isinstance(k, str) and isinstance(v, str) and v.strip()
                }
        except (OSError, ValueError):
            pass
        return {}

    def _write_peers(self, mapping: dict[str, str]) -> None:
        self._atomic_write_json(self.device_peers_path, mapping)
        unique_peers = sorted({ep for ep in mapping.values() if ep})
        self._atomic_write_json(self.peers_path, {"peers": unique_peers})

    def authorize_device(self, device_id: str, endpoint_id: str | None) -> bool:
        clean_dev = str(device_id or "").strip()
        clean_ep = str(endpoint_id or "").strip()
        if not clean_dev or not clean_ep:
            return False
        mapping = self._read_device_peers()
        mapping[clean_dev] = clean_ep
        self._write_peers(mapping)
        return True

    def revoke_device(self, device_id: str) -> bool:
        clean_dev = str(device_id or "").strip()
        if not clean_dev:
            return False
        mapping = self._read_device_peers()
        if clean_dev not in mapping:
            return False
        mapping.pop(clean_dev, None)
        self._write_peers(mapping)
        return True

    def endpoint_id(self) -> str:
        if self._endpoint_id:
            return self._endpoint_id
        st = self._read_status_file()
        if st and st.get("endpoint_id"):
            self._endpoint_id = str(st["endpoint_id"])
            return self._endpoint_id
        binary = self.resolve_binary()
        if not binary:
            return ""
        try:
            self._ensure_dir()
            out = subprocess.run(
                [binary, "--data-dir", str(self.data_dir), "id"],
                capture_output=True,
                text=True,
                timeout=5,
                check=True,
            )
            ep = out.stdout.strip()
            if ep:
                self._endpoint_id = ep
            return ep
        except Exception as exc:
            log.debug("Could not read amethyst-link endpoint id: %s", exc)
            return ""

    def _read_status_file(self) -> dict[str, Any] | None:
        try:
            data = json.loads(self.status_path.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else None
        except (OSError, ValueError):
            return None

    def bundle_metadata(self) -> dict[str, Any]:
        ep = self.endpoint_id()
        if not ep:
            return {}
        return {
            "endpoint_id": ep,
            "alpn": ALPN_TUNNEL,
            "pair_alpn": ALPN_PAIR,
            "scheme": PAIR_SCHEME,
        }

    def start_pair_session(self, ttl_seconds: int = 300) -> dict[str, Any]:
        ep = self.endpoint_id()
        if not ep:
            raise RuntimeError("Amethyst Link is not available on this machine")
        secret_b64 = base64.urlsafe_b64encode(secrets.token_bytes(24)).decode("ascii").rstrip("=")
        expires_at = int(time.time()) + ttl_seconds
        host_name = _clean_host_name(socket.gethostname())
        self._active_pair_secret = secret_b64
        self._active_pair_expires_at = float(expires_at)
        self._atomic_write_json(
            self.pairing_path,
            {"secret_b64": secret_b64, "expires_at": expires_at, "host_name": host_name},
        )
        encoded_name = host_name.replace(" ", "%20")
        uri = f"{PAIR_SCHEME}?v=0&id={ep}&s={secret_b64}&n={encoded_name}"
        return {
            "ok": True,
            "uri": uri,
            "endpoint_id": ep,
            "expires_at": expires_at,
            "expires_in": ttl_seconds,
        }

    def verify_pair_secret(self, candidate: str) -> bool:
        if not self._active_pair_secret or time.time() > self._active_pair_expires_at:
            return False
        return hmac.compare_digest(str(candidate or "").strip(), self._active_pair_secret)

    def clear_pair_session(self) -> None:
        self._active_pair_secret = None
        self._active_pair_expires_at = 0.0
        try:
            self.pairing_path.unlink(missing_ok=True)
        except OSError:
            pass

    async def _drain_stderr(self, proc: asyncio.subprocess.Process) -> None:
        stream = proc.stderr
        if stream is None:
            return
        try:
            while True:
                line = await stream.readline()
                if not line:
                    break
                text = line.decode("utf-8", errors="replace").strip()
                if text:
                    log.debug("amethyst-link: %s", text)
        except asyncio.CancelledError:
            pass
        except Exception:
            pass

    async def start(self, *, target_port: int, api_port: int) -> bool:
        async with self._lock:
            if self.process and self.process.returncode is None:
                return True
            if self._stderr_task and not self._stderr_task.done():
                self._stderr_task.cancel()
                self._stderr_task = None
            binary = self.resolve_binary()
            if not binary:
                log.info("amethyst-link binary not found; off-LAN QUIC tunnel inactive")
                return False
            self._ensure_dir()
            if not self.peers_path.exists():
                self._write_peers(self._read_device_peers())
            self._target_port = target_port
            self._api_port = api_port
            self.process = await asyncio.create_subprocess_exec(
                binary,
                "--data-dir",
                str(self.data_dir),
                "serve",
                "--target",
                f"127.0.0.1:{target_port}",
                "--api-port",
                str(api_port),
                stdout=asyncio.subprocess.DEVNULL,
                stderr=asyncio.subprocess.PIPE,
            )
            self._stderr_task = asyncio.create_task(self._drain_stderr(self.process))
            return True

    async def stop(self) -> None:
        async with self._lock:
            proc = self.process
            self.process = None
            stderr_task = self._stderr_task
            self._stderr_task = None
            if stderr_task and not stderr_task.done():
                stderr_task.cancel()
            if proc and proc.returncode is None:
                proc.terminate()
                try:
                    await asyncio.wait_for(proc.wait(), timeout=3.0)
                except TimeoutError:
                    proc.kill()
                    await proc.wait()

    def status(self) -> dict[str, Any]:
        running = self.process is not None and self.process.returncode is None
        file_status = self._read_status_file() or {}
        ep = str(file_status.get("endpoint_id") or self._endpoint_id or "")
        if not ep and self.available():
            ep = self.endpoint_id()
        return {
            "available": self.available(),
            "running": running,
            "endpoint_id": ep,
            "alpn": ALPN_TUNNEL,
            "pair_alpn": ALPN_PAIR,
            "scheme": PAIR_SCHEME,
            "tunnel_target_port": self._target_port,
            "connected": bool(file_status.get("connected", False)) if running else False,
            "path": file_status.get("path", "offline" if not running else "ready"),
            "rtt_ms": file_status.get("rtt_ms", -1),
            "connected_peers": file_status.get("connected_peers", []) if running else [],
        }


link_service = LinkService()


from __future__ import annotations

import os
import re
import secrets
from pathlib import Path

from .service import NectarLinkError

MAX_UPLOAD_BYTES = 100 * 1024 * 1024


class PhoneFiles:
    """Only files explicitly uploaded or received in the phone workspace are exposed."""

    def __init__(self, root: Path):
        self.root = root
        self.uploads = root / "uploads"
        self.downloads = root / "downloads"
        self._received: dict[str, Path] = {}

    def prepare(self) -> None:
        for path in (self.root, self.uploads, self.downloads):
            path.mkdir(parents=True, exist_ok=True, mode=0o700)

    async def upload(self, source) -> dict:
        self.prepare()
        name = Path((source.filename or "upload").replace("\\", "/")).name
        name = re.sub(r"[^\w. -]", "_", name)[:120].strip(". ") or "upload"
        token = secrets.token_hex(16)
        path = self.uploads / f"{token}-{name}"
        size = 0
        try:
            with path.open("xb") as target:
                os.chmod(path, 0o600)
                while chunk := await source.read(1024 * 1024):
                    size += len(chunk)
                    if size > MAX_UPLOAD_BYTES:
                        raise NectarLinkError("File exceeds the 100 MiB upload limit", 413)
                    target.write(chunk)
        except BaseException:
            path.unlink(missing_ok=True)
            raise
        finally:
            await source.close()
        return {"token": path.name, "name": name, "size": size}

    def resolve_upload(self, token: str) -> Path:
        if not isinstance(token, str) or not re.fullmatch(r"[a-f0-9]{32}-[\w. -]{1,120}", token):
            raise NectarLinkError("Select an uploaded file", 400)
        path = self.uploads / token
        if (
            path.is_symlink()
            or not path.is_file()
            or path.resolve().parent != self.uploads.resolve()
        ):
            raise NectarLinkError("Uploaded file is unavailable", 404)
        return path

    def list_received(self) -> list[dict]:
        self.prepare()
        files = []
        self._received.clear()
        for path in sorted(self.downloads.rglob("*")):
            if len(files) >= 500:
                break
            if (
                path.is_symlink()
                or not path.is_file()
                or not path.resolve().is_relative_to(self.downloads.resolve())
            ):
                continue
            relative = path.relative_to(self.downloads).as_posix()
            import hashlib

            token = hashlib.sha256(relative.encode()).hexdigest()
            self._received[token] = path
            files.append(
                {
                    "token": token,
                    "name": relative,
                    "size": path.stat().st_size,
                    "url": f"/api/nectarlink/files/{token}",
                }
            )
        return files

    def received(self, token: str) -> Path:
        self.list_received()
        path = self._received.get(token)
        if path is None:
            raise NectarLinkError("Received file not found", 404)
        return path

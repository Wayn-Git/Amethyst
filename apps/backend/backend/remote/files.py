"""Secure phone-to-PC file transfer area scoped to ~/Downloads/Amethyst Transfers."""

from __future__ import annotations

import datetime
import logging
import os
from pathlib import Path
from typing import Any

log = logging.getLogger(__name__)

TRANSFER_DIR = Path(os.path.expanduser("~/Downloads/Amethyst Transfers")).resolve()


def _ensure_dir() -> Path:
    TRANSFER_DIR.mkdir(parents=True, exist_ok=True)
    return TRANSFER_DIR


def list_transfer_files() -> list[dict[str, Any]]:
    """List all files in the Amethyst transfer directory."""
    d = _ensure_dir()
    files = []
    try:
        for p in sorted(d.iterdir(), key=lambda x: x.stat().st_mtime, reverse=True):
            if p.name.startswith("."):
                continue
            st = p.stat()
            mod_time = datetime.datetime.fromtimestamp(st.st_mtime).strftime("%Y-%m-%d %H:%M")
            files.append({
                "name": p.name,
                "size_bytes": st.st_size,
                "size_human": _human_size(st.st_size),
                "modified_at": mod_time,
                "is_dir": p.is_dir(),
            })
    except Exception as e:
        log.error("Could not list transfer directory: %s", e)
    return files


def _human_size(bytes_val: int) -> str:
    for unit in ["B", "KB", "MB", "GB"]:
        if bytes_val < 1024.0:
            return f"{bytes_val:.1f} {unit}"
        bytes_val /= 1024.0
    return f"{bytes_val:.1f} TB"


def save_transfer_file(filename: str, content: bytes) -> dict[str, Any]:
    """Save an uploaded file safely inside the transfer directory."""
    d = _ensure_dir()
    # Strip any directory path components to prevent path traversal
    safe_name = Path(filename).name
    if not safe_name:
        safe_name = "transfer_file.bin"

    target = d / safe_name
    # Avoid accidental overwrites by renaming if duplicate exists
    counter = 1
    base_stem = target.stem
    base_suffix = target.suffix
    while target.exists():
        target = d / f"{base_stem} ({counter}){base_suffix}"
        counter += 1

    target.write_bytes(content)
    st = target.stat()
    return {
        "ok": True,
        "name": target.name,
        "size_bytes": st.st_size,
        "size_human": _human_size(st.st_size),
        "path": str(target),
    }


def get_transfer_path(filename: str) -> Path | None:
    """Resolve and validate a file path within the transfer area."""
    d = _ensure_dir()
    safe_name = Path(filename).name
    target = (d / safe_name).resolve()
    if target.is_file() and target.is_relative_to(d):
        return target
    return None


def delete_transfer_file(filename: str) -> bool:
    """Delete a file in the transfer directory."""
    target = get_transfer_path(filename)
    if target and target.is_file():
        try:
            target.unlink()
            return True
        except Exception:
            pass
    return False


_HOME_ROOT = Path.home().resolve()


def _resolve_pc_path(rel_path: str) -> Path:
    """Resolve a relative PC folder/file path confined strictly inside the user's home directory."""
    clean = (rel_path or "/").strip().lstrip("/")
    candidate = (_HOME_ROOT / clean).resolve() if clean else _HOME_ROOT
    if not (candidate == _HOME_ROOT or candidate.is_relative_to(_HOME_ROOT)):
        raise ValueError("Path escapes home directory")
    return candidate


def list_pc_directory(rel_path: str = "/") -> dict[str, Any]:
    """List visible directories and files under a home-confined relative path."""
    target = _resolve_pc_path(rel_path)
    if not target.is_dir():
        raise FileNotFoundError("Directory not found")
    entries: list[dict[str, Any]] = []
    for child in target.iterdir():
        if child.name.startswith("."):
            continue
        try:
            resolved = child.resolve()
            if not (resolved == _HOME_ROOT or resolved.is_relative_to(_HOME_ROOT)):
                continue
            st = resolved.stat()
        except OSError:
            continue
        is_dir = resolved.is_dir()
        rel = "/" + resolved.relative_to(_HOME_ROOT).as_posix()
        ext = resolved.suffix.lower()
        kind = "image" if ext in {".png", ".jpg", ".jpeg", ".webp", ".gif"} else (
            "video" if ext in {".mp4", ".mov", ".webm", ".mkv"} else (
                "doc" if ext in {".pdf", ".md", ".txt", ".doc", ".docx", ".csv", ".json"} else "file"
            )
        )
        entries.append({
            "id": f"pc-{rel}",
            "path": rel,
            "name": child.name,
            "type": "folder" if is_dir else "file",
            "kind": "folder" if is_dir else kind,
            "bytes": 0 if is_dir else st.st_size,
            "meta": "Folder" if is_dir else _human_size(st.st_size),
            "modifiedAt": int(st.st_mtime * 1000),
            "selectable": not is_dir,
        })
    entries.sort(key=lambda item: (0 if item["type"] == "folder" else 1, item["name"].lower()))
    rel_cur = "/" if target == _HOME_ROOT else "/" + target.relative_to(_HOME_ROOT).as_posix()
    return {"path": rel_cur, "entries": entries}


def get_pc_file_path(rel_path: str) -> Path | None:
    """Resolve a home-confined readable file for download."""
    try:
        target = _resolve_pc_path(rel_path)
    except ValueError:
        return None
    if target.is_file() and not any(part.startswith(".") for part in target.relative_to(_HOME_ROOT).parts):
        return target
    return None

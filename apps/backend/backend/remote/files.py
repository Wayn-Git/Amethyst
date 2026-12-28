"""Secure phone-to-PC file transfer area scoped to ~/Downloads/Amethyst Transfers."""

from __future__ import annotations

import datetime
import hashlib
import io
import json
import logging
import mimetypes
import os
import re
import shutil
import subprocess
import time
import urllib.parse
import uuid
from pathlib import Path
from typing import Any

log = logging.getLogger(__name__)

TRANSFER_DIR = Path(os.path.expanduser("~/Downloads/Amethyst Transfers")).resolve()
SYNCED_DIR = Path(os.path.expanduser("~/Amethyst Synced")).resolve()

_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".svg", ".ico", ".avif"}
_VIDEO_EXTS = {".mp4", ".mov", ".webm", ".mkv", ".avi", ".m4v"}
_AUDIO_EXTS = {".mp3", ".wav", ".ogg", ".flac", ".m4a", ".aac", ".opus"}
_CODE_EXTS = {
    ".py", ".pyw", ".pyi", ".js", ".mjs", ".cjs", ".jsx", ".ts", ".mts", ".tsx",
    ".rs", ".go", ".sh", ".bash", ".zsh", ".c", ".h", ".cpp", ".cc", ".hpp",
    ".java", ".kt", ".kts", ".swift", ".rb", ".php", ".html", ".htm", ".css",
    ".scss", ".json", ".jsonc", ".yaml", ".yml", ".toml", ".xml", ".sql",
    ".vue", ".svelte", ".ini", ".conf", ".env",
}
_DOC_EXTS = {".pdf", ".md", ".mdx", ".txt", ".doc", ".docx", ".odt", ".rtf", ".csv", ".xlsx", ".xls", ".ppt", ".pptx", ".log"}
_ARCHIVE_EXTS = {".zip", ".tar", ".gz", ".tgz", ".bz2", ".xz", ".7z", ".rar"}
_APP_EXTS = {".apk", ".aab", ".appimage", ".desktop", ".deb", ".rpm", ".exe", ".msi", ".dmg", ".pkg", ".ipa"}
_TEXT_PREVIEW_EXTS = _CODE_EXTS | {".md", ".mdx", ".txt", ".csv", ".log", ".desktop", ".svg"}
_THUMB_CACHE_DIR = Path(os.path.expanduser("~/.amethyst/cache/fs_thumbs")).resolve()


def _classify_file(path: Path) -> dict[str, Any]:
    ext = path.suffix.lower()
    name_lower = path.name.lower()
    mime, _ = mimetypes.guess_type(str(path))
    if not mime:
        mime = "text/plain" if (ext in _TEXT_PREVIEW_EXTS or name_lower in {"dockerfile", "makefile", "license", "readme"}) else "application/octet-stream"

    if ext in _IMAGE_EXTS:
        kind = "image"
    elif ext in _VIDEO_EXTS:
        kind = "video"
    elif ext in _AUDIO_EXTS:
        kind = "audio"
    elif ext in _CODE_EXTS or name_lower in {"dockerfile", "makefile"}:
        kind = "code"
    elif ext in _ARCHIVE_EXTS or name_lower.endswith(".tar.gz") or name_lower.endswith(".tar.xz"):
        kind = "archive"
    elif ext in _APP_EXTS:
        kind = "app"
    elif ext in _DOC_EXTS:
        kind = "doc"
    else:
        kind = "file"

    return {
        "ext": ext.lstrip("."),
        "mime": mime,
        "kind": kind,
        "hasThumb": kind in {"image", "video"},
    }


def _ensure_dir() -> Path:
    TRANSFER_DIR.mkdir(parents=True, exist_ok=True)
    return TRANSFER_DIR


def open_folder_on_host(folder: Path) -> bool:
    """Open a local directory in the host desktop file manager cleanly."""
    import sys

    try:
        folder.mkdir(parents=True, exist_ok=True)
        if sys.platform == "darwin":
            subprocess.Popen(["open", str(folder)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
            return True
        if sys.platform == "win32":
            subprocess.Popen(["explorer", str(folder)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
            return True
        opener = shutil.which("xdg-open") or shutil.which("gio")
        if not opener:
            return False
        cmd = [opener, "open", str(folder)] if opener.endswith("gio") else [opener, str(folder)]
        subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        return True
    except Exception as exc:
        log.warning("Could not open folder %s: %s", folder, exc)
        return False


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
            is_dir = p.is_dir()
            meta = {"ext": "", "mime": "inode/directory", "kind": "folder", "hasThumb": False} if is_dir else _classify_file(p)
            files.append({
                "name": p.name,
                "size": st.st_size,
                "size_bytes": st.st_size,
                "size_human": _human_size(st.st_size),
                "modified": st.st_mtime,
                "modified_at": mod_time,
                "is_dir": is_dir,
                **meta,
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


def _save_to_directory(
    directory: Path,
    filename: str,
    content: bytes,
    *,
    fallback_name: str,
    replace: bool = False,
) -> dict[str, Any]:
    """Save bytes inside `directory`, either replacing same name or auto-numbering collisions."""
    directory.mkdir(parents=True, exist_ok=True)
    safe_name = Path(filename).name or fallback_name
    target = directory / safe_name
    if not replace:
        counter = 1
        base_stem = target.stem
        base_suffix = target.suffix
        while target.exists():
            target = directory / f"{base_stem} ({counter}){base_suffix}"
            counter += 1
    target.write_bytes(content)
    st = target.stat()
    meta = _classify_file(target)
    return {
        "ok": True,
        "name": target.name,
        "size": st.st_size,
        "size_bytes": st.st_size,
        "size_human": _human_size(st.st_size),
        "modified": st.st_mtime,
        "modified_at": datetime.datetime.fromtimestamp(st.st_mtime).strftime("%Y-%m-%d %H:%M"),
        "path": str(target),
        **meta,
    }


def save_transfer_file(filename: str, content: bytes) -> dict[str, Any]:
    """Save an uploaded file safely inside the transfer directory."""
    return _save_to_directory(_ensure_dir(), filename, content, fallback_name="transfer_file.bin", replace=False)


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


def _parse_xdg_user_dirs() -> dict[str, Path]:
    """Read XDG user-dirs.dirs mappings when available inside the home directory."""
    cfg = _HOME_ROOT / ".config" / "user-dirs.dirs"
    mapping: dict[str, Path] = {}
    if not cfg.is_file():
        return mapping
    try:
        for line in cfg.read_text(encoding="utf-8", errors="ignore").splitlines():
            m = re.match(r'^\s*(XDG_[A-Z_]+_DIR)\s*=\s*"(.+)"\s*$', line)
            if not m:
                continue
            key, raw_val = m.group(1), m.group(2).replace("$HOME", str(_HOME_ROOT))
            resolved = Path(raw_val).expanduser().resolve()
            if resolved == _HOME_ROOT or resolved.is_relative_to(_HOME_ROOT):
                mapping[key] = resolved
    except OSError:
        pass
    return mapping


def _quick_locations() -> list[dict[str, str]]:
    """Return home-confined standard locations (Home, Downloads, Documents, Desktop, Pictures, Videos, Music, Transfers)."""
    xdg = _parse_xdg_user_dirs()
    candidates = [
        ("home", "Home", _HOME_ROOT),
        ("downloads", "Downloads", xdg.get("XDG_DOWNLOAD_DIR", _HOME_ROOT / "Downloads")),
        ("documents", "Documents", xdg.get("XDG_DOCUMENTS_DIR", _HOME_ROOT / "Documents")),
        ("desktop", "Desktop", xdg.get("XDG_DESKTOP_DIR", _HOME_ROOT / "Desktop")),
        ("pictures", "Pictures", xdg.get("XDG_PICTURES_DIR", _HOME_ROOT / "Pictures")),
        ("videos", "Videos", xdg.get("XDG_VIDEOS_DIR", _HOME_ROOT / "Videos")),
        ("music", "Music", xdg.get("XDG_MUSIC_DIR", _HOME_ROOT / "Music")),
        ("synced", "Synced folder", _ensure_synced_dir()),
        ("shared", "Transfers", _ensure_dir()),
    ]
    locations: list[dict[str, str]] = []
    seen_paths: set[str] = set()
    for loc_id, label, folder in candidates:
        try:
            resolved = folder.resolve()
        except OSError:
            continue
        if not (resolved == _HOME_ROOT or resolved.is_relative_to(_HOME_ROOT)):
            continue
        if not resolved.is_dir():
            continue
        rel = "/" if resolved == _HOME_ROOT else "/" + resolved.relative_to(_HOME_ROOT).as_posix()
        if rel in seen_paths:
            continue
        seen_paths.add(rel)
        locations.append({"id": loc_id, "name": label, "path": rel})
    return locations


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
        meta = (
            {"ext": "", "mime": "inode/directory", "kind": "folder", "hasThumb": False}
            if is_dir
            else _classify_file(resolved)
        )
        entries.append({
            "id": f"pc-{rel}",
            "path": rel,
            "name": child.name,
            "type": "folder" if is_dir else "file",
            "bytes": 0 if is_dir else st.st_size,
            "meta": "Folder" if is_dir else _human_size(st.st_size),
            "modifiedAt": int(st.st_mtime * 1000),
            "selectable": not is_dir,
            **meta,
        })
    entries.sort(key=lambda item: (0 if item["type"] == "folder" else 1, item["name"].lower()))
    rel_cur = "/" if target == _HOME_ROOT else "/" + target.relative_to(_HOME_ROOT).as_posix()
    return {"path": rel_cur, "entries": entries, "locations": _quick_locations()}


def get_pc_file_path(rel_path: str) -> Path | None:
    """Resolve a home-confined readable file for download."""
    try:
        target = _resolve_pc_path(rel_path)
    except ValueError:
        return None
    if target.is_file() and not any(part.startswith(".") for part in target.relative_to(_HOME_ROOT).parts):
        return target
    return None


def get_file_thumbnail(target: Path, max_size: int = 192) -> tuple[bytes, str] | None:
    """Generate and cache a lightweight thumbnail for an image or video file."""
    if not target or not target.is_file():
        return None
    ext = target.suffix.lower()
    if ext == ".svg":
        try:
            data = target.read_bytes()
            if len(data) <= 512 * 1024:
                return data, "image/svg+xml"
        except OSError:
            return None
        return None

    try:
        st = target.stat()
    except OSError:
        return None

    size = max(64, min(512, int(max_size)))
    cache_key = hashlib.sha256(f"{target}:{st.st_mtime_ns}:{st.st_size}:{size}".encode("utf-8")).hexdigest()[:24]
    _THUMB_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cached_path = _THUMB_CACHE_DIR / f"{cache_key}.jpg"
    if cached_path.is_file():
        try:
            return cached_path.read_bytes(), "image/jpeg"
        except OSError:
            pass

    if ext in _IMAGE_EXTS:
        try:
            from PIL import Image, ImageOps

            with Image.open(target) as img:
                img = ImageOps.exif_transpose(img)
                if img.mode not in ("RGB", "RGBA"):
                    img = img.convert("RGBA" if "A" in img.mode else "RGB")
                if img.mode == "RGBA":
                    bg = Image.new("RGB", img.size, (255, 255, 255))
                    bg.paste(img, mask=img.split()[3])
                    img = bg
                img.thumbnail((size, size), Image.Resampling.BILINEAR)
                buf = io.BytesIO()
                img.save(buf, format="JPEG", quality=82, optimize=True)
                data = buf.getvalue()
                try:
                    cached_path.write_bytes(data)
                except OSError:
                    pass
                return data, "image/jpeg"
        except Exception as exc:
            log.debug("Image thumbnail failed for %s: %s", target, exc)
            return None

    if ext in _VIDEO_EXTS:
        ffmpeg = shutil.which("ffmpeg")
        if not ffmpeg:
            return None
        try:
            proc = subprocess.run(
                [
                    ffmpeg,
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-ss",
                    "00:00:01",
                    "-i",
                    str(target),
                    "-frames:v",
                    "1",
                    "-vf",
                    f"scale='min({size},iw)':'-2'",
                    "-f",
                    "image2pipe",
                    "-vcodec",
                    "mjpeg",
                    "-",
                ],
                capture_output=True,
                timeout=4,
                check=False,
            )
            if proc.returncode == 0 and proc.stdout:
                try:
                    cached_path.write_bytes(proc.stdout)
                except OSError:
                    pass
                return proc.stdout, "image/jpeg"
        except Exception as exc:
            log.debug("Video thumbnail failed for %s: %s", target, exc)
            return None

    return None


def read_file_preview(target: Path, max_bytes: int = 65536) -> dict[str, Any]:
    """Return preview metadata and bounded UTF-8 text snippet for code/text files."""
    st = target.stat()
    meta = _classify_file(target)
    payload: dict[str, Any] = {
        "name": target.name,
        "size": st.st_size,
        "size_human": _human_size(st.st_size),
        "modified": st.st_mtime,
        **meta,
        "previewType": meta["kind"],
    }
    is_text_like = meta["kind"] in {"code", "doc"} and target.suffix.lower() != ".pdf"
    if not is_text_like and meta["mime"].startswith("text/"):
        is_text_like = True
    if is_text_like and target.suffix.lower() not in {".doc", ".docx", ".xlsx", ".xls", ".ppt", ".pptx", ".odt"}:
        try:
            with target.open("rb") as fh:
                raw = fh.read(max_bytes + 1)
            truncated = len(raw) > max_bytes
            chunk = raw[:max_bytes]
            if b"\x00" not in chunk:
                payload["previewType"] = "text"
                payload["text"] = chunk.decode("utf-8", errors="replace")
                payload["truncated"] = truncated
        except OSError:
            pass
    return payload


_URL_RE = re.compile(r"^(?:https?://|www\.)\S+$", re.IGNORECASE)
_DOMAIN_RE = re.compile(r"^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:/\S*)?$", re.IGNORECASE)


def _ensure_synced_dir() -> Path:
    SYNCED_DIR.mkdir(parents=True, exist_ok=True)
    return SYNCED_DIR


def _shared_meta_path() -> Path:
    return _ensure_synced_dir() / ".amethyst-shared.json"


def list_synced_files() -> list[dict[str, Any]]:
    """List all files in the dedicated Amethyst Synced folder."""
    d = _ensure_synced_dir()
    files = []
    try:
        for p in sorted(d.iterdir(), key=lambda x: x.stat().st_mtime, reverse=True):
            if p.name.startswith("."):
                continue
            st = p.stat()
            mod_time = datetime.datetime.fromtimestamp(st.st_mtime).strftime("%Y-%m-%d %H:%M")
            is_dir = p.is_dir()
            meta = {"ext": "", "mime": "inode/directory", "kind": "folder", "hasThumb": False} if is_dir else _classify_file(p)
            files.append({
                "name": p.name,
                "size": st.st_size,
                "size_bytes": st.st_size,
                "size_human": _human_size(st.st_size),
                "modified": st.st_mtime,
                "modified_at": mod_time,
                "is_dir": is_dir,
                **meta,
            })
    except Exception as e:
        log.error("Could not list synced directory: %s", e)
    return files


def save_synced_file(filename: str, content: bytes, *, replace: bool = False) -> dict[str, Any]:
    """Save an uploaded file safely inside the dedicated Synced folder."""
    return _save_to_directory(
        _ensure_synced_dir(),
        filename,
        content,
        fallback_name="synced_file.bin",
        replace=replace,
    )


def copy_transfer_to_synced(filename: str) -> dict[str, Any] | None:
    """Copy a file from Amethyst Transfers into the Synced folder."""
    target = get_transfer_path(filename)
    if not target or not target.is_file():
        return None
    return save_synced_file(target.name, target.read_bytes(), replace=False)


def get_synced_file_path(filename: str) -> Path | None:
    """Resolve and validate a file path within the Synced folder."""
    d = _ensure_synced_dir()
    safe_name = Path(filename).name
    target = (d / safe_name).resolve()
    if target.is_file() and target.is_relative_to(d):
        return target
    return None


def delete_synced_file(filename: str) -> bool:
    """Delete a file in the Synced folder."""
    target = get_synced_file_path(filename)
    if target and target.is_file():
        try:
            target.unlink()
            return True
        except Exception:
            pass
    return False


def _load_shared_notes() -> list[dict[str, Any]]:
    meta = _shared_meta_path()
    if not meta.is_file():
        return []
    try:
        raw = json.loads(meta.read_text(encoding="utf-8"))
        notes = raw.get("notes") if isinstance(raw, dict) else []
        return [n for n in notes if isinstance(n, dict) and n.get("id")] if isinstance(notes, list) else []
    except Exception:
        return []


def _save_shared_notes(notes: list[dict[str, Any]]) -> None:
    meta = _shared_meta_path()
    tmp = meta.with_suffix(".json.tmp")
    tmp.write_text(json.dumps({"version": 1, "notes": notes[:500]}, indent=2), encoding="utf-8")
    tmp.replace(meta)


def _normalize_note_payload(text: str, title: str = "", kind: str = "auto") -> dict[str, Any]:
    clean = (text or "").strip()
    if not clean:
        raise ValueError("Text or link cannot be empty")
    if len(clean) > 32768:
        clean = clean[:32768]
    detected_kind = kind if kind in {"link", "note"} else "note"
    url = ""
    domain = ""
    if kind == "auto" or kind == "link":
        first_line = clean.splitlines()[0].strip()
        if "\n" not in clean and (_URL_RE.match(first_line) or _DOMAIN_RE.match(first_line)):
            detected_kind = "link"
            url = first_line if first_line.lower().startswith(("http://", "https://")) else f"https://{first_line}"
            parsed = urllib.parse.urlparse(url)
            domain = (parsed.netloc or "").removeprefix("www.")
    resolved_title = (title or "").strip()
    if not resolved_title:
        resolved_title = domain or (clean.splitlines()[0][:80] if clean.splitlines() else "Shared note")
    return {
        "kind": detected_kind,
        "title": resolved_title,
        "text": clean,
        "url": url,
        "domain": domain,
    }


def _sort_shared_notes(notes: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return sorted(
        notes,
        key=lambda n: (1 if n.get("pinned") else 0, int(n.get("updatedAt") or 0)),
        reverse=True,
    )


def get_shared_folder_snapshot() -> dict[str, Any]:
    """Return synchronized Synced Folder files and saved text/link items."""
    d = _ensure_synced_dir()
    pc_path = "/" + d.relative_to(_HOME_ROOT).as_posix() if d.is_relative_to(_HOME_ROOT) else "/Amethyst Synced"
    files = list_synced_files()
    notes = _sort_shared_notes(_load_shared_notes())
    return {
        "folder": {
            "id": "amethyst-synced",
            "name": "Synced folder",
            "pcPath": pc_path,
            "displayPath": "~/Amethyst Synced",
            "phonePath": "Downloads/Amethyst",
        },
        "files": files,
        "notes": notes,
    }


def add_shared_note(
    text: str,
    title: str = "",
    kind: str = "auto",
    pinned: bool = False,
    source: str = "phone",
) -> dict[str, Any]:
    """Save a text note or link into the Shared Folder and persist to disk."""
    parsed = _normalize_note_payload(text, title=title, kind=kind)
    now_ms = int(time.time() * 1000)
    notes = _load_shared_notes()
    for existing in notes:
        if existing.get("text") == parsed["text"]:
            existing["updatedAt"] = now_ms
            if title.strip():
                existing["title"] = parsed["title"]
            if pinned:
                existing["pinned"] = True
            _save_shared_notes(notes)
            return existing
    entry = {
        "id": f"sh-{uuid.uuid4().hex[:12]}",
        **parsed,
        "pinned": bool(pinned),
        "source": source if source in {"phone", "pc"} else "phone",
        "createdAt": now_ms,
        "updatedAt": now_ms,
    }
    notes.insert(0, entry)
    _save_shared_notes(notes)
    return entry


def update_shared_note(
    note_id: str,
    pinned: bool | None = None,
    title: str | None = None,
    text: str | None = None,
) -> dict[str, Any] | None:
    """Update pin status or text of a saved Shared Folder note/link."""
    notes = _load_shared_notes()
    for entry in notes:
        if entry.get("id") != note_id:
            continue
        if pinned is not None:
            entry["pinned"] = bool(pinned)
        if text is not None and text.strip():
            parsed = _normalize_note_payload(text, title=title or entry.get("title", ""), kind="auto")
            entry.update(parsed)
        elif title is not None:
            entry["title"] = title.strip() or entry.get("title", "")
        entry["updatedAt"] = int(time.time() * 1000)
        _save_shared_notes(notes)
        return entry
    return None


def delete_shared_note(note_id: str) -> bool:
    """Delete a saved note or link from the Shared Folder."""
    notes = _load_shared_notes()
    filtered = [n for n in notes if n.get("id") != note_id]
    if len(filtered) == len(notes):
        return False
    _save_shared_notes(filtered)
    return True


_EXT_ICON_ALIASES: dict[str, tuple[str, ...]] = {
    "py": ("python", "text-x-python"),
    "pyw": ("python", "text-x-python"),
    "pyi": ("python", "text-x-python"),
    "js": ("text-x-javascript", "application-javascript"),
    "mjs": ("text-x-javascript",),
    "cjs": ("text-x-javascript",),
    "jsx": ("text-x-javascript",),
    "ts": ("text-x-typescript",),
    "tsx": ("text-x-typescript",),
    "pdf": ("application-pdf",),
    "json": ("application-json",),
    "md": ("text-markdown",),
    "sh": ("application-x-shellscript", "terminal"),
    "bash": ("application-x-shellscript", "terminal"),
    "zsh": ("application-x-shellscript", "terminal"),
    "apk": ("application-apk", "android-package-archive"),
    "zip": ("application-x-zip", "application-x-archive"),
    "tar": ("application-x-archive",),
    "gz": ("application-x-gzip", "application-x-compressed-tar"),
    "appimage": ("application-vnd.appimage",),
    "html": ("text-html", "google-chrome"),
    "css": ("text-css",),
    "toml": ("application-toml",),
    "sql": ("application-sql",),
}


def get_file_icon_path(rel_path: str = "", ext: str = "", name: str = "") -> str | None:
    """Resolve a host desktop/theme SVG/PNG icon for .desktop apps, extensions, or files."""
    from backend.remote.system import find_application_icon_path

    candidates: list[str] = []
    if rel_path:
        target = get_pc_file_path(rel_path)
        if target and target.suffix.lower() == ".desktop":
            try:
                content = target.read_text(encoding="utf-8", errors="ignore")
                m = re.search(r"^Icon=(.+)$", content, re.MULTILINE)
                if m:
                    candidates.append(m.group(1).strip())
            except OSError:
                pass
        if target and not ext:
            ext = target.suffix.lstrip(".").lower()
        if target and not name:
            name = target.name

    clean_ext = ext.lstrip(".").lower()
    if not clean_ext and name and "." in name:
        clean_ext = name.rsplit(".", 1)[-1].lower()

    if clean_ext in _EXT_ICON_ALIASES:
        candidates.extend(_EXT_ICON_ALIASES[clean_ext])

    for cand in candidates:
        resolved = find_application_icon_path(cand)
        if resolved:
            return resolved
    return None

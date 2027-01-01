"""Two-way synchronization and ingestion engine for Library cloud storage.

Discovers existing items in Google Drive, deduplicates against local database,
ingests and indexes new cloud items, and synchronizes unmigrated local items to Drive.
"""

from __future__ import annotations

import ast
import asyncio
from datetime import date, datetime
import hashlib
import json
import logging
import mimetypes
from pathlib import Path
import re
import threading
from typing import Any
from urllib.parse import unquote

from backend.db.connection import get_connection
from backend.library.markdown_utils import split_frontmatter
from backend.library.storage.base import StorageError, StorageUnavailableError
from backend.library.storage.gdrive_bridge import GoogleDriveBridge, MARKER_FILE_NAME
from backend.library.store import LibraryStore, library_dir
from backend.library.tag_utils import parse_raw_tags

log = logging.getLogger(__name__)

STANDARD_SUBFOLDERS = ("articles", "books", "notes", "media", "recipes", "places", "other")
IGNORED_SUBFOLDERS = frozenset({"summaries", "inbox", "done", "trash", ".trash", "cache", ".amethyst"})
IGNORED_FILENAMES = frozenset({MARKER_FILE_NAME, ".DS_Store", "Thumbs.db", "tombstones.json", "sync-state.json"})
_HEX_HASH_STEM_RE = re.compile(r"^(?:[A-Za-z0-9_-]{8}-)*[0-9a-f]{12,64}$", re.IGNORECASE)
_JOB_TITLE_RE = re.compile(r"^job\s+[0-9a-f]{8,}$", re.IGNORECASE)


def _normalize_url_key(url: str | None) -> tuple[str, str]:
    """Return (trimmed_url, query_stripped_base_url) for deduplication."""
    if not url or not isinstance(url, str):
        return "", ""
    norm = url.strip().rstrip("/")
    base = norm.split("?", 1)[0].rstrip("/")
    return norm, base


def _is_stub_item(title: str | None, url: str | None = None, body: str | None = None) -> bool:
    """Return True if an item is an empty mobile/inbox job or raw hex-hash stub."""
    t = (title or "").strip()
    u = (url or "").strip()
    if body and "No URL or text content provided in job." in body:
        return True
    if _JOB_TITLE_RE.match(t) and not u:
        return True
    if _JOB_TITLE_RE.match(t):
        # Mobile/inbox failure stubs ("Job <hex>") are never valid library items.
        return True
    if _HEX_HASH_STEM_RE.match(t) and not u:
        return True
    return False


def _split_yaml_frontmatter(text_str: str) -> tuple[dict[str, Any], str]:
    """Extract YAML frontmatter if present at the top of markdown."""
    return split_frontmatter(text_str)


def _infer_kind_from_hint(hint: str | None, fallback: str) -> str:
    h = (hint or "").strip().lower()
    if h in ("video", "reel", "reels", "short", "shorts", "youtube", "tiktok"):
        return "video"
    if h in ("movie", "film", "series", "tv", "show"):
        return "movie"
    if h in ("recipe", "food", "cooking"):
        return "recipe"
    if h in ("book", "ebook", "novel", "pdf", "epub"):
        return "book"
    if h in ("game", "gaming"):
        return "game"
    if h in ("podcast", "audio", "music", "song"):
        return "podcast" if "podcast" in h else "music"
    if h in ("place", "restaurant", "cafe", "travel"):
        return "place"
    if h in ("product", "shopping"):
        return "product"
    if h in ("post", "tweet", "thread", "carousel", "image", "photo"):
        return "post"
    if h in ("note", "checklist"):
        return "note"
    if h in ("article", "newsletter", "paper"):
        return "article"
    return fallback


class LibrarySyncEngine:
    """Orchestrates two-way sync between Google Drive and Amethyst Library."""

    _is_running: bool = False
    _cancelled: bool = False
    _status: dict[str, Any] = {
        "is_running": False,
        "stage": "idle",
        "found_drive_items": 0,
        "inbound_imported": 0,
        "uploaded_outbound": 0,
        "skipped_duplicates": 0,
        "errors": [],
        "last_error": None,
    }

    def __init__(self, bridge: GoogleDriveBridge | None = None) -> None:
        self.bridge = bridge or GoogleDriveBridge()

    def get_status(self) -> dict[str, Any]:
        """Get live synchronization metrics."""
        st = dict(self._status)
        st["is_running"] = self._is_running
        return st

    def cancel(self) -> None:
        """Signal running synchronization to cancel."""
        LibrarySyncEngine._cancelled = True

    async def scan_drive_items(self, root_folder_id: str) -> list[dict[str, Any]]:
        """Discover all files in Drive root and subfolders."""
        discovered: list[dict[str, Any]] = []
        seen_ids: set[str] = set()

        # 1. Inspect all items directly under root
        root_files = await self.bridge.list_files_in_folder(root_folder_id)
        subfolders_to_scan: list[tuple[str, str]] = []  # (folder_id, folder_name)

        for f in root_files:
            fid = f.get("id")
            fname = f.get("name", "")
            if not fid or fid in seen_ids or fname in IGNORED_FILENAMES:
                continue

            if f.get("mimeType") == "application/vnd.google-apps.folder":
                if fname.strip().lower() in IGNORED_SUBFOLDERS:
                    continue
                subfolders_to_scan.append((str(fid), fname))
            else:
                item = dict(f)
                item["parent_folder"] = ""
                discovered.append(item)
                seen_ids.add(fid)

        # 2. Also ensure standard subfolders are scanned if not already found in root_files
        found_subfolder_names = {name.lower() for _, name in subfolders_to_scan}
        for sub in STANDARD_SUBFOLDERS:
            if sub.lower() not in found_subfolder_names:
                sub_id = await self.bridge._find_folder(sub, root_folder_id)
                if sub_id and sub_id not in [fid for fid, _ in subfolders_to_scan]:
                    subfolders_to_scan.append((sub_id, sub))

        # 3. Scan each discovered subfolder
        for sub_id, sub_name in subfolders_to_scan:
            if sub_name.strip().lower() in IGNORED_SUBFOLDERS:
                continue
            sub_files = await self.bridge.list_files_in_folder(sub_id)
            for sf in sub_files:
                sfid = sf.get("id")
                sfname = sf.get("name", "")
                if sfid and sfid not in seen_ids and sfname not in IGNORED_FILENAMES:
                    if sf.get("mimeType") != "application/vnd.google-apps.folder":
                        item = dict(sf)
                        item["parent_folder"] = sub_name.lower()
                        discovered.append(item)
                        seen_ids.add(sfid)

        # Sort discovered files so library-catalog.json is processed first and shards are loaded alongside it
        catalog_files = [f for f in discovered if f.get("name") in ("library-catalog.json", ".amethyst-catalog.json")]
        other_files = [
            f
            for f in discovered
            if f.get("name") not in ("library-catalog.json", ".amethyst-catalog.json")
            and not re.match(r"^library-catalog\.part-\d+\.json$", str(f.get("name") or ""))
        ]
        return catalog_files + other_files

    async def ingest_inbound_item(self, drive_file: dict[str, Any]) -> dict[str, Any]:
        """Ingest a single Google Drive file into Amethyst Library with deduplication."""
        drive_id = drive_file.get("id")
        if not drive_id:
            return {"status": "error", "error": "Missing file ID"}

        name = drive_file.get("name", "Untitled")
        ext = Path(name).suffix.lower()
        parent_folder = (drive_file.get("parent_folder") or "").strip().lower()
        if parent_folder in IGNORED_SUBFOLDERS or name in IGNORED_FILENAMES:
            return {"status": "skipped", "reason": "ignored_folder"}
        file_checksum = drive_file.get("md5Checksum") or drive_file.get("sha256Checksum") or ""

        conn = get_connection()
        store = LibraryStore(conn)

        # Special case: library-catalog.json (with optional sharded parts) from Google Drive
        if name in ("library-catalog.json", ".amethyst-catalog.json"):
            try:
                content = await self.bridge.download_file(drive_id)
                catalog_data = json.loads(content.decode("utf-8"))
                shard_names = catalog_data.get("shards")
                if isinstance(shard_names, list) and shard_names:
                    merged_items = list(catalog_data.get("items") or [])
                    parents = drive_file.get("parents") or []
                    root_id = parents[0] if isinstance(parents, list) and parents else None
                    q_shard = (
                        f"'{root_id}' in parents and name contains 'library-catalog.part-' and trashed = false"
                        if root_id
                        else "name contains 'library-catalog.part-' and trashed = false"
                    )
                    shard_listing = await self.bridge._execute("GOOGLEDRIVE_FIND_FILE", {"q": q_shard})
                    by_name = {
                        f.get("name"): f.get("id")
                        for f in (shard_listing.get("files") or [])
                        if isinstance(f, dict) and f.get("id")
                    } if isinstance(shard_listing, dict) else {}
                    for s_name in shard_names:
                        s_id = by_name.get(s_name)
                        if not s_id:
                            continue
                        try:
                            s_bytes = await self.bridge.download_file(s_id)
                            s_json = json.loads(s_bytes.decode("utf-8"))
                            if isinstance(s_json.get("items"), list):
                                merged_items.extend(s_json["items"])
                        except Exception as s_err:
                            log.debug("Could not download catalog shard %s: %s", s_name, s_err)
                    catalog_data["items"] = merged_items
                await self.import_catalog_data(catalog_data)
                return {"status": "imported", "item_id": 0, "title": "Library Catalog"}
            except Exception as cat_err:
                log.warning("Could not import catalog from Drive: %s", cat_err)
                return {"status": "error", "error": str(cat_err)}

        # Special case: thumbnail files (e.g. 000010-thumb.jpg, 000010-thumb-opt.jpg)
        if ext in (".jpg", ".jpeg", ".png", ".webp") and ("thumb" in name or "-thumb" in name):
            m_id = re.match(r"^(\d{6})(?:-|\.)", name)
            if m_id:
                num = int(m_id.group(1))
                from backend.library.store import media_dir
                m_dir = media_dir()
                m_dir.mkdir(parents=True, exist_ok=True)
                dest = m_dir / name
                if not dest.exists() or dest.stat().st_size < 500:
                    try:
                        content = await self.bridge.download_file(drive_id)
                        dest.write_bytes(content)
                    except Exception as err:
                        log.warning("Could not download thumbnail %s: %s", name, err)
                cand = conn.execute(
                    "SELECT id, text_path, thumbnail_path FROM library_items WHERE id = ? OR text_path LIKE ?",
                    (num, f"%{num:06d}%"),
                ).fetchone()
                if cand:
                    store.update(cand["id"], thumbnail_path=str(dest))
                    conn.commit()
                    return {"status": "merged_thumbnail", "item_id": cand["id"]}
                return {"status": "saved_thumbnail", "path": str(dest)}

        # 1. Match by external_id (skip only if checksum matches and metadata looks clean)
        existing = conn.execute(
            "SELECT id, title, checksum, kind, url, summary FROM library_items WHERE external_id = ?",
            (drive_id,),
        ).fetchone()
        stale_metadata = bool(
            existing
            and (
                "**URL:**" in (existing["summary"] or "")
                or "**Source:**" in (existing["summary"] or "")
                or (existing["kind"] == "note" and not existing["url"] and ext == ".md")
            )
        )
        checksum_changed = bool(
            existing
            and file_checksum
            and existing["checksum"]
            and len(file_checksum) == len(existing["checksum"])
            and file_checksum != existing["checksum"]
        )
        if existing and not stale_metadata and not checksum_changed:
            return {"status": "skipped", "reason": "already_synced", "item_id": existing["id"]}

        # 2. Match by checksum
        if not existing and file_checksum:
            existing_sum = conn.execute(
                "SELECT id, title FROM library_items WHERE checksum = ?",
                (file_checksum,),
            ).fetchone()
            if existing_sum:
                store.update(
                    existing_sum["id"],
                    external_id=drive_id,
                    storage_provider="google_drive",
                    sync_state="synced",
                )
                conn.commit()
                return {"status": "skipped", "reason": "checksum_match", "item_id": existing_sum["id"]}

        # 3. Match by normalized title & kind
        title_candidate = Path(name).stem.replace("-", " ").replace("_", " ").strip()
        if not existing:
            existing_title = conn.execute(
                "SELECT id FROM library_items WHERE LOWER(title) = LOWER(?)",
                (title_candidate,),
            ).fetchone()
            if existing_title:
                store.update(
                    existing_title["id"],
                    external_id=drive_id,
                    storage_provider="google_drive",
                    sync_state="synced",
                )
                conn.commit()
                return {"status": "skipped", "reason": "title_match", "item_id": existing_title["id"]}

        # Determine item kind
        if parent_folder == "articles":
            kind = "article"
        elif parent_folder == "books":
            kind = "book"
        elif parent_folder == "notes":
            kind = "note"
        elif parent_folder in ("recipes", "recipe"):
            kind = "recipe"
        elif parent_folder in ("places", "place"):
            kind = "place"
        elif parent_folder == "media":
            kind = "music" if ext in (".mp3", ".m4a", ".wav", ".flac") else "video"
        else:
            if ext in (".md", ".txt"):
                kind = "note"
            elif ext in (".pdf", ".epub"):
                kind = "book"
            elif ext in (".mp3", ".m4a", ".wav"):
                kind = "music"
            elif ext in (".mp4", ".mov", ".webm"):
                kind = "video"
            else:
                kind = "article"

        # Check if this media file corresponds to an existing text item (e.g. 000339.mp4)
        if ext in (".mp4", ".mov", ".webm", ".mp3", ".m4a", ".wav"):
            m_id = re.match(r"^(\d{6})(?:-|\.)", name)
            if m_id:
                num = int(m_id.group(1))
                from backend.library.store import media_dir
                m_dir = media_dir()
                m_dir.mkdir(parents=True, exist_ok=True)
                dest = m_dir / name
                if not dest.exists() or dest.stat().st_size < 1000:
                    try:
                        content = await self.bridge.download_file(drive_id)
                        dest.write_bytes(content)
                    except Exception as err:
                        log.warning("Could not download media %s: %s", name, err)
                cand = conn.execute(
                    "SELECT id, text_path, media_path FROM library_items WHERE id = ? OR text_path LIKE ?",
                    (num, f"%{num:06d}%"),
                ).fetchone()
                if cand:
                    store.update(cand["id"], media_path=str(dest), kind="video", sync_state="synced")
                    conn.commit()
                    return {"status": "merged_media", "item_id": cand["id"]}
                return {"status": "saved_media", "path": str(dest)}

        # Download file payload
        content = await self.bridge.download_file(drive_id)
        computed_checksum = hashlib.sha256(content).hexdigest()

        # 2b. Match by SHA-256 content checksum
        if not existing:
            existing_sha = conn.execute(
                "SELECT id, external_id FROM library_items WHERE checksum = ?",
                (computed_checksum,),
            ).fetchone()
            if existing_sha:
                if not existing_sha["external_id"]:
                    store.update(
                        existing_sha["id"],
                        external_id=drive_id,
                        storage_provider="google_drive",
                        sync_state="synced",
                    )
                    conn.commit()
                return {"status": "skipped", "reason": "checksum_match", "item_id": existing_sha["id"]}

        # For text markdown / JSON Drive payloads, parse metadata before writing or creating DB rows
        local_text_path: Path | None = None
        extracted_title = title_candidate
        parsed_summary: str | None = None
        parsed_notes: str | None = None
        parsed_tags: list[str] = []
        parsed_resources: list[dict[str, Any]] = []
        parsed_author: str | None = None
        parsed_category: str | None = None
        parsed_consumed_on: str | None = None
        parsed_entity: dict[str, Any] | None = None
        parsed_extra_data: dict[str, Any] | None = None
        parsed_duration_seconds: int | None = None
        real_url: str | None = None
        markdown_for_disk: str | None = None

        if ext == ".json":
            try:
                payload = json.loads(content.decode("utf-8", errors="replace"))
                if isinstance(payload, dict):
                    cand_url = payload.get("canonicalUrl") or payload.get("originalUrl") or payload.get("url")
                    if isinstance(cand_url, str) and cand_url.strip():
                        if not any(x in cand_url for x in ["drive.google.com", "support.google.com", "aistudio.google.com"]):
                            real_url = cand_url.strip()
                    if isinstance(payload.get("summary"), str) and payload["summary"].strip():
                        parsed_summary = payload["summary"].strip()
                    if isinstance(payload.get("title"), str) and payload["title"].strip():
                        extracted_title = payload["title"].strip()
                    elif isinstance(payload.get("markdownNote"), str):
                        _, md_body = _split_yaml_frontmatter(payload["markdownNote"])
                        for mline in md_body.splitlines():
                            tline = mline.strip()
                            if tline.startswith("# "):
                                extracted_title = tline[2:].strip()
                                break
                    if (not extracted_title or _HEX_HASH_STEM_RE.match(extracted_title)) and parsed_summary:
                        extracted_title = parsed_summary.splitlines()[0][:80].strip()
                    if payload.get("tags"):
                        parsed_tags = parse_raw_tags(payload.get("tags"))
                    if isinstance(payload.get("resources"), list):
                        parsed_resources = [r for r in payload["resources"] if isinstance(r, dict)]
                    owner = payload.get("owner")
                    if isinstance(owner, dict):
                        parsed_author = owner.get("name") or owner.get("username") or owner.get("handle")
                    elif isinstance(owner, str) and owner.strip():
                        parsed_author = owner.strip()
                    elif isinstance(payload.get("author"), str) and payload["author"].strip():
                        parsed_author = payload["author"].strip()
                    if isinstance(payload.get("category"), str) and payload["category"].strip():
                        parsed_category = payload["category"].strip()
                    saved_dt = payload.get("savedAt") or payload.get("saved_at") or payload.get("created_at")
                    if isinstance(saved_dt, str) and len(saved_dt) >= 10:
                        parsed_consumed_on = saved_dt[:10]
                    kind = _infer_kind_from_hint(
                        payload.get("kind") or payload.get("mediaType") or payload.get("media_type"),
                        kind,
                    )
                    if isinstance(payload.get("entity"), dict):
                        parsed_entity = payload["entity"]
                    if isinstance(payload.get("extra_data"), dict):
                        parsed_extra_data = payload["extra_data"]
                    if isinstance(payload.get("duration_seconds"), (int, float)):
                        parsed_duration_seconds = int(payload["duration_seconds"])
                    if isinstance(payload.get("markdownNote"), str) and payload["markdownNote"].strip():
                        markdown_for_disk = payload["markdownNote"]
                    elif parsed_summary or payload.get("transcript"):
                        parts = [f"# {extracted_title or 'Saved Item'}"]
                        if parsed_summary:
                            parts.append(f"## Summary\n{parsed_summary}")
                        if payload.get("transcript"):
                            parts.append(f"## Transcript\n{payload['transcript']}")
                        markdown_for_disk = "\n\n".join(parts)
            except Exception as json_err:
                log.warning("JSON parse error for %s: %s", name, json_err)

        elif ext in (".md", ".txt", ".html"):
            try:
                text_str = content.decode("utf-8", errors="replace")
                fm, body_str = _split_yaml_frontmatter(text_str)
                if fm.get("url") and not any(x in str(fm["url"]) for x in ["drive.google.com", "support.google.com", "aistudio.google.com"]):
                    real_url = str(fm["url"])
                if fm.get("title"):
                    extracted_title = str(fm["title"])
                if fm.get("author") or fm.get("artist"):
                    parsed_author = str(fm.get("author") or fm.get("artist"))
                if fm.get("category"):
                    parsed_category = str(fm["category"])
                if fm.get("kind") or fm.get("media_type"):
                    kind = _infer_kind_from_hint(str(fm.get("kind") or fm.get("media_type")), kind)
                if fm.get("tags"):
                    parsed_tags = parse_raw_tags(fm.get("tags"))
                fm_date = fm.get("consumed_on") or fm.get("saved_at") or fm.get("created_at")
                if fm_date and len(str(fm_date)) >= 10:
                    parsed_consumed_on = str(fm_date)[:10]

                lines = body_str.splitlines()

                # Title
                if not fm.get("title"):
                    for line in lines:
                        trimmed = line.strip()
                        if trimmed.startswith("# "):
                            extracted_title = trimmed[2:].strip()
                            break
                if extracted_title and extracted_title.endswith(" - Google Drive"):
                    extracted_title = extracted_title[:-15].strip()

                # Parse top-level bold key-value headers (**URL:**, **Author:**, **Date:**, **Tags:**)
                for hmatch in re.finditer(
                    r"^\*\*(URL|Source|Author|Creator|Artist|Date|Published|Category|Tags|Kind|Type):\*\*\s*(.+)$",
                    body_str,
                    re.MULTILINE | re.IGNORECASE,
                ):
                    hkey = hmatch.group(1).strip().lower()
                    hval = hmatch.group(2).strip()
                    if not hval:
                        continue
                    if hkey in ("url", "source") and not real_url:
                        url_m = re.search(r"https?://[^\s\)\"\'>]+", hval)
                        if url_m:
                            cand_u = url_m.group(0).strip()
                            if not any(x in cand_u for x in ["drive.google.com", "support.google.com", "aistudio.google.com"]):
                                real_url = cand_u
                    elif hkey in ("author", "creator", "artist") and not parsed_author:
                        parsed_author = hval
                    elif hkey in ("date", "published") and not parsed_consumed_on:
                        date_m = re.search(r"\d{4}-\d{2}-\d{2}", hval)
                        if date_m:
                            parsed_consumed_on = date_m.group(0)
                    elif hkey == "category" and not parsed_category:
                        parsed_category = hval
                    elif hkey in ("kind", "type"):
                        kind = _infer_kind_from_hint(hval, kind)
                    elif hkey == "tags" and not parsed_tags:
                        parsed_tags = parse_raw_tags(hval)

                # Strip metadata lines for fallback prose scanning
                body_prose = re.sub(
                    r"^\*\*(?:URL|Source|Author|Creator|Artist|Date|Published|Category|Tags|Kind|Type|Processed):\*\*[^\n]*$",
                    "",
                    body_str,
                    flags=re.MULTILINE | re.IGNORECASE,
                )

                # Summary: prefer explicit Summary/Overview section, else first prose block after title
                sum_match = re.search(
                    r"^#{2,3}\s*(?:Summary|Executive Overview|Overview)\s*\n(.*?)(?=\n#{1,3}\s|\n---|\Z)",
                    body_prose,
                    re.MULTILINE | re.DOTALL | re.IGNORECASE,
                )
                if sum_match:
                    parsed_summary = " ".join(
                        l.strip() for l in sum_match.group(1).splitlines() if l.strip()
                    )
                else:
                    sum_lines = []
                    saw_title = False
                    for line in body_prose.splitlines():
                        sline = line.strip()
                        if not saw_title and sline.startswith("# "):
                            saw_title = True
                            continue
                        if sline.startswith("## ") or sline.startswith("### ") or sline.startswith("Tags:") or sline == "---":
                            if sum_lines:
                                break
                            continue
                        if sline:
                            sum_lines.append(sline)
                    if sum_lines:
                        parsed_summary = " ".join(sum_lines)

                # Notes section
                notes_match = re.search(
                    r"^#{2,3}\s*Notes\s*\n(.*?)(?=\n#{1,3}\s|\n---|\Z)",
                    body_str,
                    re.MULTILINE | re.DOTALL | re.IGNORECASE,
                )
                if notes_match:
                    cleaned_notes = "\n".join(
                        l.lstrip("> ").rstrip() if l.strip().startswith(">") else l.rstrip()
                        for l in notes_match.group(1).splitlines()
                    ).strip()
                    if cleaned_notes and not cleaned_notes.startswith("Source: ["):
                        parsed_notes = cleaned_notes

                # Structured details section (## Details, ## Location Details, ## Product Details)
                parsed_details: dict[str, Any] = {}
                for det_match in re.finditer(
                    r"^#{2,3}\s*(?:Details|Location Details|Product Details|Metadata)\s*\n(.*?)(?=\n#{1,3}\s|\n---|\Z)",
                    body_str,
                    re.MULTILINE | re.DOTALL | re.IGNORECASE,
                ):
                    for dline in det_match.group(1).splitlines():
                        dm = re.match(r"^-\s*\*\*([^*]+?):\*\*\s*(.+)$", dline.strip())
                        if not dm:
                            continue
                        raw_k, raw_v = dm.groups()
                        norm_k = re.sub(r"[^a-z0-9]+", "_", raw_k.strip().lower()).strip("_")
                        val_str = raw_v.strip()
                        val: Any = val_str
                        if val_str.startswith("[") and val_str.endswith("]"):
                            try:
                                evaluated = ast.literal_eval(val_str)
                                if isinstance(evaluated, list):
                                    val = evaluated
                            except Exception:
                                pass
                        if norm_k:
                            parsed_details[norm_k] = val

                # Recipe markdown blocks (*Prep: ... · Cook: ... · Servings: ...*, ## Ingredients, ## Steps)
                prep_meta_m = re.search(
                    r"\*Prep:\s*([^·*\n]+)\s*·\s*Cook:\s*([^·*\n]+)\s*·\s*Servings:\s*([^·*\n]+)\*",
                    body_str,
                    re.IGNORECASE,
                )
                if prep_meta_m:
                    parsed_details.setdefault("prep_time", prep_meta_m.group(1).strip())
                    parsed_details.setdefault("cook_time", prep_meta_m.group(2).strip())
                    srv_str = prep_meta_m.group(3).strip()
                    parsed_details.setdefault("servings", int(srv_str) if srv_str.isdigit() else srv_str)

                ing_match = re.search(
                    r"^#{2,3}\s*Ingredients\s*\n(.*?)(?=\n#{1,3}\s|\n---|\Z)",
                    body_str,
                    re.MULTILINE | re.DOTALL | re.IGNORECASE,
                )
                if ing_match:
                    ing_lines = [
                        re.sub(r"^[-*•]\s+", "", l.strip()).strip()
                        for l in ing_match.group(1).splitlines()
                        if l.strip()
                    ]
                    if ing_lines:
                        parsed_details["ingredients"] = ing_lines

                steps_match = re.search(
                    r"^#{2,3}\s*(?:Steps|Instructions|Method|Directions)\s*\n(.*?)(?=\n#{1,3}\s|\n---|\Z)",
                    body_str,
                    re.MULTILINE | re.DOTALL | re.IGNORECASE,
                )
                if steps_match:
                    step_lines = [
                        re.sub(r"^\d+[.)]\s*|^[-*•]\s+", "", l.strip()).strip()
                        for l in steps_match.group(1).splitlines()
                        if l.strip()
                    ]
                    if step_lines:
                        parsed_details["steps"] = step_lines

                if parsed_details:
                    parsed_entity = {**(parsed_entity or {}), **parsed_details}
                    parsed_extra_data = {**(parsed_extra_data or {}), **parsed_details}
                    if not parsed_category and isinstance(parsed_details.get("category"), str):
                        parsed_category = parsed_details["category"]

                # Infer semantic kind from parsed structured fields if folder was generic
                if kind in ("note", "article", "other"):
                    if "platforms" in parsed_details or "developer" in parsed_details or (real_url and "store.steampowered.com" in real_url.lower()):
                        kind = "game"
                    elif "director" in parsed_details or "where_to_watch" in parsed_details or ("cast" in parsed_details and ("duration" in parsed_details or "release_year" in parsed_details)) or (real_url and "imdb.com/title" in real_url.lower()):
                        kind = "movie"
                    elif "ingredients" in parsed_details or "prep_time" in parsed_details or "cook_time" in parsed_details:
                        kind = "recipe"
                    elif "address" in parsed_details or "coordinates" in parsed_details:
                        kind = "place"
                    elif "price" in parsed_details or "merchant" in parsed_details:
                        kind = "product"

                # Tags
                if not parsed_tags:
                    tags_m = re.search(r"Tags:\s*([^\n]+)", body_str)
                    if tags_m:
                        parsed_tags = parse_raw_tags(tags_m.group(1))
                if not parsed_tags:
                    hashtags = re.findall(r"#([a-zA-Z0-9_-]+)", body_str)
                    parsed_tags = list(set([h.lower() for h in hashtags if len(h) > 2 and h.lower() not in ("ad", "link")]))[:5]

                # Explicit Source / Frontmatter URL
                if not real_url:
                    source_m = re.search(r"(?:\*\*Source:\*\*|^Source:|^url:)\s*(https?://[^\s\)\"\'>]+)", text_str, re.MULTILINE | re.IGNORECASE)
                    if source_m:
                        cand_src = source_m.group(1).strip()
                        if not any(x in cand_src for x in ["drive.google.com", "support.google.com", "aistudio.google.com"]):
                            real_url = cand_src

                # Resources
                mentioned_match = re.search(r"## Mentioned\s*\n(.*?)(?=\n##|\n---|\Z)", body_str, re.DOTALL)
                if mentioned_match:
                    for line in mentioned_match.group(1).splitlines():
                        m = re.match(r"^-\s*([a-zA-Z0-9_-]+)\s*[—-]\s*([^:]+):\s*(.*?)\s*\((https?://[^\)]+)\)", line.strip())
                        if m:
                            rtype, rname, rdetail, rurl = m.groups()
                            rurl = rurl.strip()
                            if not any(x in rurl for x in ["drive.google.com", "support.google.com", "google.com/search", "aistudio.google.com"]):
                                parsed_resources.append({
                                    "type": rtype.strip(),
                                    "name": rname.strip(),
                                    "detail": rdetail.strip(),
                                    "url": rurl,
                                })

                # Real URL
                if not real_url:
                    for r in parsed_resources:
                        if r["type"] in ("link", "article", "post", "video"):
                            real_url = r["url"]
                            break

                if not real_url:
                    for pattern in [
                        r"https?://(?:www\.)?reddit\.com/r/[^\s\)\"\'>]+",
                        r"https?://(?:www\.)?youtube\.com/watch\?v=[a-zA-Z0-9_-]{11}",
                        r"https?://(?:www\.)?youtu\.be/[a-zA-Z0-9_-]{11}",
                        r"https?://(?:www\.)?x\.com/[a-zA-Z0-9_]+/status/[0-9]+",
                        r"https?://(?:www\.)?twitter\.com/[a-zA-Z0-9_]+/status/[0-9]+",
                        r"https?://(?:www\.)?instagram\.com/(?:reel|p)/[a-zA-Z0-9_-]+",
                        r"https?://(?:www\.)?threads\.net/@[a-zA-Z0-9_.]+/post/[a-zA-Z0-9_-]+",
                        r"https?://l\.threads\.com/\?u=([^&]+)",
                    ]:
                        m = re.search(pattern, text_str)
                        if m:
                            real_url = unquote(m.group(1)) if "l.threads.com" in m.group(0) else m.group(0)
                            break

                if not real_url:
                    ig_m = re.search(r"instagram-reel-([a-zA-Z0-9_-]{10,})", name.lower()) or (re.search(r"instagram reel ([a-zA-Z0-9_-]{10,})", (extracted_title or "").lower()))
                    if ig_m:
                        real_url = f"https://www.instagram.com/reel/{ig_m.group(1)}/"

                if not real_url and extracted_title:
                    x_m = re.match(r"^(?:Post|Thread)?\s*(?:by\s*)?@([a-zA-Z0-9_]+)", extracted_title, re.IGNORECASE)
                    if x_m:
                        real_url = f"https://x.com/{x_m.group(1)}"

                if not real_url and parsed_resources:
                    real_url = parsed_resources[0]["url"]

            except Exception as parse_err:
                log.warning("Markdown parse error for %s: %s", name, parse_err)

        # Skip pure hex-hash stub files and empty inbox Job files without real title/URL
        stem = Path(name).stem
        decoded_body = content.decode("utf-8", errors="replace") if ext in (".md", ".txt", ".html", ".json") else None
        if _HEX_HASH_STEM_RE.match(stem) and not real_url:
            clean_et = (extracted_title or "").strip().lower()
            if not clean_et or _HEX_HASH_STEM_RE.match(clean_et) or clean_et == stem.lower():
                return {"status": "skipped", "reason": "stub_hash_file"}
        if _is_stub_item(extracted_title or stem, real_url, decoded_body):
            return {"status": "skipped", "reason": "empty_job_stub"}

        # 4. Deduplicate by extracted URL (matching both exact and query-stripped base URL)
        norm_url, base_url = _normalize_url_key(real_url)
        if not existing and base_url:
            existing_url = conn.execute(
                "SELECT id, external_id FROM library_items WHERE RTRIM(url, '/') = ? OR RTRIM(url, '/') = ? OR url LIKE ?",
                (norm_url, base_url, f"{base_url}?%"),
            ).fetchone()
            if existing_url:
                if not existing_url["external_id"]:
                    store.update(
                        existing_url["id"],
                        external_id=drive_id,
                        storage_provider="google_drive",
                        sync_state="synced",
                    )
                    conn.commit()
                return {"status": "skipped", "reason": "url_match", "item_id": existing_url["id"]}

        # 5. Deduplicate by extracted title
        if not existing and extracted_title and extracted_title.lower() != title_candidate.lower():
            existing_extracted = conn.execute(
                "SELECT id, external_id FROM library_items WHERE LOWER(title) = LOWER(?)",
                (extracted_title,),
            ).fetchone()
            if existing_extracted:
                if not existing_extracted["external_id"]:
                    store.update(
                        existing_extracted["id"],
                        external_id=drive_id,
                        storage_provider="google_drive",
                        sync_state="synced",
                    )
                    conn.commit()
                return {"status": "skipped", "reason": "title_match", "item_id": existing_extracted["id"]}

        # Cache file locally
        cache_dir = Path("~/.amethyst/cache/library").expanduser()
        cache_dir.mkdir(parents=True, exist_ok=True)
        cached_file_path = cache_dir / f"{drive_id}_{name}"
        cached_file_path.write_bytes(content)

        if ext in (".md", ".txt", ".html"):
            lib_dir = library_dir()
            lib_dir.mkdir(parents=True, exist_ok=True)
            has_prefix = bool(re.match(r"^(?:\d{6}|[A-Za-z0-9_-]{8})-", name))
            local_text_path = lib_dir / (name if has_prefix else f"{drive_id[:8]}-{name}")
            local_text_path.write_bytes(content)
        elif ext == ".json" and markdown_for_disk:
            lib_dir = library_dir()
            lib_dir.mkdir(parents=True, exist_ok=True)
            md_name = f"{Path(name).stem}.md"
            has_prefix = bool(re.match(r"^(?:\d{6}|[A-Za-z0-9_-]{8})-", md_name))
            local_text_path = lib_dir / (md_name if has_prefix else f"{drive_id[:8]}-{md_name}")
            local_text_path.write_text(markdown_for_disk, encoding="utf-8")

        # Kind inference from real_url (only if not already specialized like recipe/movie/game)
        if real_url and kind in ("article", "note", "other"):
            u_lower = real_url.lower()
            if any(k in u_lower for k in ["youtube.com", "youtu.be", "/reel/", "/shorts/"]):
                kind = "video"
            elif any(k in u_lower for k in ["reddit.com", "x.com", "twitter.com", "threads.net"]):
                kind = "post"

        # Date from parsed frontmatter/JSON or drive_file createdTime / modifiedTime
        consumed_on: str | None = parsed_consumed_on
        if not consumed_on and drive_file.get("createdTime"):
            consumed_on = str(drive_file["createdTime"])[:10]
        elif not consumed_on and drive_file.get("modifiedTime"):
            consumed_on = str(drive_file["modifiedTime"])[:10]

        # Check target_id only from a leading 6-digit prefix (never random digits inside hashes)
        target_id: int | None = None
        m_id = re.match(r"^(\d{6})(?:-|\.|$)", name)
        if m_id:
            target_id = int(m_id.group(1))

        existing_item = existing
        if existing_item is None and target_id is not None:
            existing_item = conn.execute("SELECT id FROM library_items WHERE id = ?", (target_id,)).fetchone()

        if existing_item:
            item_id = existing_item["id"]
            store.update(
                item_id,
                kind=kind,
                title=extracted_title or title_candidate,
                url=real_url,
                author=parsed_author,
                category=parsed_category or "general",
                consumed_on=consumed_on or date.today().isoformat(),
            )
        else:
            item_id = store.create(
                item_id=target_id,
                kind=kind,
                title=extracted_title or title_candidate,
                category=parsed_category or "general",
                url=real_url,  # NEVER drive.google.com!
                author=parsed_author,
                consumed_on=consumed_on or date.today().isoformat(),
            )

        update_kwargs: dict[str, Any] = {
            "storage_provider": "google_drive",
            "external_id": drive_id,
            "checksum": computed_checksum,
            "cached_locally": 1,
            "sync_state": "synced",
        }
        if parsed_summary:
            update_kwargs["summary"] = parsed_summary
        if parsed_notes:
            update_kwargs["notes"] = parsed_notes
        if parsed_tags:
            update_kwargs["tags"] = json.dumps(parsed_tags)
        if parsed_resources:
            update_kwargs["resources"] = json.dumps(parsed_resources)
        if parsed_entity:
            update_kwargs["entity"] = json.dumps(parsed_entity)
        if parsed_extra_data:
            update_kwargs["extra_data"] = json.dumps(parsed_extra_data)
        if parsed_duration_seconds:
            update_kwargs["duration_seconds"] = parsed_duration_seconds
        if local_text_path:
            update_kwargs["text_path"] = str(local_text_path)
        else:
            update_kwargs["media_path"] = str(cached_file_path)

        # Check if thumbnail or video media already exists on disk for this ID
        from backend.library.store import media_dir
        m_dir = media_dir()
        thumb_candidate = m_dir / f"{item_id:06d}-thumb.jpg"
        if thumb_candidate.is_file() and thumb_candidate.stat().st_size > 500:
            update_kwargs["thumbnail_path"] = str(thumb_candidate)

        for v_ext in (".mp4", ".mov", ".webm", ".mkv"):
            media_candidate = m_dir / f"{item_id:06d}{v_ext}"
            if media_candidate.is_file() and media_candidate.stat().st_size > 1000:
                update_kwargs["media_path"] = str(media_candidate)
                break

        store.update(item_id, **update_kwargs)
        conn.commit()

        # Try fetching real thumbnail if real_url is present
        if real_url and not any(d in real_url for d in ("drive.google.com", "localhost", "127.0.0.1")):
            try:
                from backend.library.service import LibraryService
                asyncio.create_task(LibraryService(store).fetch_thumbnail_for_item(item_id))
            except Exception as exc:
                log.debug("Thumbnail fetch skipped for item %s: %s", item_id, exc)

        # Background indexing (non-blocking)
        try:
            from backend.retrieval.indexer import Indexer
            indexer = Indexer()
            if local_text_path and hasattr(indexer, "index_item"):
                asyncio.create_task(indexer.index_item(item_id))
        except Exception as exc:
            log.debug("Indexing dispatch skipped for item %s: %s", item_id, exc)

        return {"status": "imported", "item_id": item_id, "title": extracted_title}

    async def import_catalog_data(self, catalog_data: dict[str, Any]) -> None:
        """Import full library catalog data from Google Drive."""
        conn = get_connection()
        store = LibraryStore(conn)

        items = catalog_data.get("items", [])
        skipped_ids: set[int] = set()
        seen_urls: set[str] = set()
        seen_external_ids: set[str] = set()

        for item in items:
            item_id = item.get("id")
            if not item_id:
                continue
            if item.get("deleted_at"):
                skipped_ids.add(item_id)
                continue
            if _is_stub_item(
                item.get("title"),
                item.get("url"),
                item.get("notes") or item.get("summary"),
            ):
                skipped_ids.add(item_id)
                continue

            existing = conn.execute(
                "SELECT id, deleted_at FROM library_items WHERE id = ?",
                (item_id,),
            ).fetchone()
            if existing and existing["deleted_at"]:
                skipped_ids.add(item_id)
                continue

            ext_id = (item.get("external_id") or "").strip()
            norm_url, base_url = _normalize_url_key(item.get("url"))

            if not existing:
                if ext_id:
                    if ext_id in seen_external_ids:
                        skipped_ids.add(item_id)
                        continue
                    dup_ext = conn.execute(
                        "SELECT id FROM library_items WHERE external_id = ? AND deleted_at IS NULL",
                        (ext_id,),
                    ).fetchone()
                    if dup_ext:
                        skipped_ids.add(item_id)
                        continue
                if base_url:
                    if base_url in seen_urls or norm_url in seen_urls:
                        skipped_ids.add(item_id)
                        continue
                    dup_url = conn.execute(
                        "SELECT id FROM library_items WHERE deleted_at IS NULL AND (RTRIM(url, '/') = ? OR RTRIM(url, '/') = ? OR url LIKE ?)",
                        (norm_url, base_url, f"{base_url}?%"),
                    ).fetchone()
                    if dup_url:
                        skipped_ids.add(item_id)
                        continue

                store.create(
                    item_id=item_id,
                    kind=item.get("kind") or "article",
                    title=item.get("title") or "Untitled",
                    category=item.get("category"),
                    url=item.get("url"),
                    author=item.get("author"),
                    site=item.get("site"),
                    published_on=item.get("published_on"),
                    consumed_on=item.get("consumed_on"),
                    notes=item.get("notes"),
                    rating=item.get("rating"),
                    source_ref=item.get("source_ref"),
                )

            if ext_id:
                seen_external_ids.add(ext_id)
            if base_url:
                seen_urls.add(base_url)
                seen_urls.add(norm_url)

            update_fields: dict[str, Any] = {}
            for col in (
                "kind", "title", "url", "author", "site", "published_on", "consumed_on",
                "saved_at", "notes", "rating", "summary", "tags", "resources", "category",
                "progress", "is_pinned", "is_favorite", "position", "duration_seconds", "status",
                "entity", "extra_data", "checklist", "latitude", "longitude",
                "enrichment_model", "enriched_at", "text_source", "remind_at", "remind_action",
                "uuid", "updated_hlc", "summary_fields",
                "external_id", "storage_provider", "sync_state"
            ):
                if col in item and item[col] is not None:
                    val = item[col]
                    if col in ("tags", "resources", "entity", "extra_data", "checklist", "summary_fields") and not isinstance(val, str):
                        val = json.dumps(val)
                    update_fields[col] = val

            from backend.library.store import media_dir
            m_dir = media_dir()
            thumb = m_dir / f"{item_id:06d}-thumb.jpg"
            if thumb.is_file() and thumb.stat().st_size > 500:
                update_fields["thumbnail_path"] = str(thumb)
            for ext in (".mp4", ".mov", ".webm"):
                v = m_dir / f"{item_id:06d}{ext}"
                if v.is_file() and v.stat().st_size > 1000:
                    update_fields["media_path"] = str(v)
                    break

            if update_fields:
                store.update(item_id, **update_fields)

        # Restore lists
        lists = catalog_data.get("lists", [])
        for l in lists:
            lid = l.get("id")
            if not lid:
                continue
            cur = conn.execute("SELECT id FROM library_lists WHERE id = ?", (lid,)).fetchone()
            now_iso = datetime.now().isoformat()
            if not cur:
                conn.execute(
                    "INSERT INTO library_lists (id, title, description, icon, is_smart, uuid, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    (lid, l.get("title") or "List", l.get("description") or "", l.get("icon") or "bookmark", 1 if l.get("is_smart") else 0, l.get("uuid"), l.get("created_at") or now_iso, l.get("updated_at") or now_iso),
                )
            else:
                conn.execute(
                    "UPDATE library_lists SET title = ?, description = ?, icon = ?, is_smart = ? WHERE id = ?",
                    (l.get("title") or "List", l.get("description") or "", l.get("icon") or "bookmark", 1 if l.get("is_smart") else 0, lid),
                )

        # Restore list members
        members = catalog_data.get("list_members", [])
        for m in members:
            lid = m.get("list_id")
            iid = m.get("item_id")
            link_id = m.get("link_id")
            pos = m.get("position", 0)
            if lid and iid:
                if iid in skipped_ids:
                    continue
                exists_item = conn.execute(
                    "SELECT 1 FROM library_items WHERE id = ? AND deleted_at IS NULL",
                    (iid,),
                ).fetchone()
                if exists_item:
                    conn.execute("INSERT OR IGNORE INTO library_list_members (list_id, item_id, position) VALUES (?, ?, ?)", (lid, iid, pos))
            elif lid and link_id:
                conn.execute("INSERT OR IGNORE INTO library_list_members (list_id, link_id, position) VALUES (?, ?, ?)", (lid, link_id, pos))

        conn.commit()

    async def export_catalog_to_drive(self, root_folder_id: str) -> None:
        """Export full library catalog to Google Drive, sharding automatically to avoid HTTP 413."""
        conn = get_connection()
        rows = conn.execute(
            "SELECT * FROM library_items WHERE (deleted_at IS NULL OR deleted_at = '') ORDER BY id DESC"
        ).fetchall()
        items: list[dict[str, Any]] = []
        exported_ids: set[int] = set()
        for r in rows:
            d = dict(r)
            if _is_stub_item(d.get("title"), d.get("url"), d.get("notes") or d.get("summary")):
                continue
            exported_ids.add(int(d["id"]))
            d.pop("document_id", None)
            d.pop("text_path", None)
            th_path = d.pop("thumbnail_path", None)
            d.pop("media_path", None)

            # Resolve lightweight non-base64 thumbnail_url so catalog never balloons with multi-MB inline blobs
            thumb_url = None
            raw_res = d.get("resources")
            parsed_res = []
            if raw_res:
                try:
                    parsed_res = json.loads(raw_res) if isinstance(raw_res, str) else raw_res
                except Exception:
                    parsed_res = []

            if d.get("url"):
                yt_m = re.search(r"(?:watch\?v=|shorts/|youtu\.be/)([\w-]{11})", d["url"])
                if yt_m:
                    thumb_url = f"https://img.youtube.com/vi/{yt_m.group(1)}/hqdefault.jpg"

            if not thumb_url and parsed_res:
                for res in parsed_res:
                    if not isinstance(res, dict):
                        continue
                    r_type = res.get("type")
                    r_url = res.get("url") or ""
                    r_remote = res.get("remote_url") or ""
                    if r_type in ("slide", "image", "avatar") and r_url.startswith("http"):
                        thumb_url = r_url
                        break
                    if r_remote.startswith("http"):
                        thumb_url = r_remote
                        break

            # Trim transient evidence strings from extra_data copy if oversized
            raw_ed = d.get("extra_data")
            if raw_ed:
                try:
                    ed_obj = json.loads(raw_ed) if isinstance(raw_ed, str) else dict(raw_ed)
                    if isinstance(ed_obj, dict) and isinstance(ed_obj.get("entities"), list):
                        for ent in ed_obj["entities"]:
                            if isinstance(ent, dict) and "evidence" in ent:
                                ent.pop("evidence", None)
                        d["extra_data"] = json.dumps(ed_obj, separators=(",", ":"))
                except Exception:
                    pass

            if not thumb_url and (th_path or d.get("id")):
                thumb_url = f"/api/library/{d['id']}/thumbnail"

            d["thumbnail_url"] = thumb_url
            d["has_thumbnail"] = bool(thumb_url or th_path)
            items.append(d)

        lists = [dict(r) for r in conn.execute("SELECT * FROM library_lists ORDER BY id ASC").fetchall()]
        members = [
            dict(r)
            for r in conn.execute("SELECT * FROM library_list_members").fetchall()
            if not r["item_id"] or int(r["item_id"]) in exported_ids
        ]

        # Shard oversized catalogs so every Drive upload stays comfortably below Composio 413 payload caps
        MAX_PART_BYTES = 520 * 1024
        primary_items: list[dict[str, Any]] = []
        shard_batches: list[list[dict[str, Any]]] = []
        meta_overhead = len(json.dumps({"lists": lists, "list_members": members}, separators=(",", ":")).encode("utf-8")) + 1024
        running_bytes = meta_overhead
        current_shard: list[dict[str, Any]] = []
        current_shard_bytes = 64

        for it in items:
            it_bytes = len(json.dumps(it, separators=(",", ":")).encode("utf-8")) + 2
            if not shard_batches and (running_bytes + it_bytes <= MAX_PART_BYTES or not primary_items):
                primary_items.append(it)
                running_bytes += it_bytes
            else:
                if current_shard and current_shard_bytes + it_bytes > MAX_PART_BYTES:
                    shard_batches.append(current_shard)
                    current_shard = [it]
                    current_shard_bytes = 64 + it_bytes
                else:
                    current_shard.append(it)
                    current_shard_bytes += it_bytes
        if current_shard:
            shard_batches.append(current_shard)

        shard_names = [f"library-catalog.part-{idx + 1}.json" for idx in range(len(shard_batches))]
        exported_at = datetime.now().isoformat()
        catalog = {
            "version": 2 if shard_names else 1,
            "app": "amethyst",
            "exported_at": exported_at,
            "items": primary_items,
            "lists": lists,
            "list_members": members,
            **({"shards": shard_names} if shard_names else {}),
        }
        catalog_bytes = json.dumps(catalog, separators=(",", ":")).encode("utf-8")
        try:
            existing = await self.bridge._execute(
                "GOOGLEDRIVE_FIND_FILE",
                {"q": f"'{root_folder_id}' in parents and name contains 'library-catalog' and trashed = false"},
            )
            if isinstance(existing, dict) and existing.get("files"):
                for old_f in existing["files"]:
                    old_name = str(old_f.get("name") or "")
                    if old_f.get("id") and (old_name == "library-catalog.json" or re.match(r"^library-catalog\.part-\d+\.json$", old_name)):
                        try:
                            await self.bridge.delete_file(old_f["id"])
                        except Exception:
                            pass
            for shard_name, shard_items in zip(shard_names, shard_batches):
                shard_bytes = json.dumps(
                    {"version": 2, "app": "amethyst", "exported_at": exported_at, "items": shard_items},
                    separators=(",", ":"),
                ).encode("utf-8")
                await self.bridge.upload_file(
                    name=shard_name,
                    content=shard_bytes,
                    mime_type="application/json",
                    parent_id=root_folder_id,
                )
            await self.bridge.upload_file(
                name="library-catalog.json",
                content=catalog_bytes,
                mime_type="application/json",
                parent_id=root_folder_id,
            )
        except Exception as exc:
            log.warning("Could not export library-catalog.json to Drive: %s", exc)

    async def reconcile_drive_structure(self, root_folder_id: str) -> dict[str, int]:
        """Prune duplicate filenames, deleted-item artifacts, 0-byte binary stubs, and orphan stubs."""
        conn = get_connection()
        active_rows = conn.execute(
            "SELECT id, source_ref, text_path FROM library_items WHERE deleted_at IS NULL OR deleted_at = ''"
        ).fetchall()
        active_ids = {int(r["id"]) for r in active_rows}
        active_stems: set[str] = set()
        for r in active_rows:
            if r["source_ref"]:
                active_stems.add(str(r["source_ref"]).strip())
            if r["text_path"]:
                active_stems.add(Path(r["text_path"]).stem)

        deleted_count = 0
        kept_count = 0
        hash_stub_re = re.compile(r"^[A-Za-z0-9_-]{6,12}-[A-Za-z0-9_-]{6,12}-[0-9a-f]{12,}\.md$")
        id_prefix_re = re.compile(r"^0*(\d+)-")
        to_delete: list[str] = []

        root_entries = await self.bridge.list_files_in_folder(root_folder_id)
        for folder in root_entries:
            if folder.get("mimeType") != "application/vnd.google-apps.folder":
                continue
            fname = (folder.get("name") or "").lower()
            if fname in ("inbox", "done", "summaries"):
                continue
            fid = folder.get("id")
            if not fid:
                continue
            files = await self.bridge.list_files_in_folder(fid)
            by_name: dict[str, list[dict[str, Any]]] = {}
            for f in files:
                if f.get("mimeType") == "application/vnd.google-apps.folder":
                    continue
                name = str(f.get("name") or "")
                size_int = int(f.get("size") or 0) if str(f.get("size") or "").isdigit() else -1
                m_id = id_prefix_re.match(name)
                if m_id and int(m_id.group(1)) not in active_ids:
                    to_delete.append(f["id"])
                    continue
                if fname == "media" and not name.endswith(".md") and size_int == 0:
                    to_delete.append(f["id"])
                    continue
                if hash_stub_re.match(name) and Path(name).stem not in active_stems and size_int <= 512:
                    to_delete.append(f["id"])
                    continue
                by_name.setdefault(name, []).append(f)

            for name, group in by_name.items():
                if len(group) > 1:
                    group.sort(key=lambda x: str(x.get("modifiedTime") or ""), reverse=True)
                    kept_count += 1
                    for dup in group[1:]:
                        to_delete.append(dup["id"])
                else:
                    kept_count += 1

        if to_delete:
            sem = asyncio.Semaphore(10)

            async def _del(fid_to_del: str) -> int:
                async with sem:
                    try:
                        return 1 if await self.bridge.delete_file(fid_to_del) else 0
                    except Exception:
                        return 0

            results = await asyncio.gather(*[_del(fid_d) for fid_d in to_delete])
            deleted_count = sum(results)
        return {"deleted": deleted_count, "kept": kept_count}

    async def run_two_way_sync(self, root_folder_id: str | None = None) -> dict[str, Any]:
        """Execute complete two-way synchronization."""
        if LibrarySyncEngine._is_running:
            return self.get_status()

        LibrarySyncEngine._is_running = True
        LibrarySyncEngine._cancelled = False
        LibrarySyncEngine._status = {
            "is_running": True,
            "stage": "scanning",
            "found_drive_items": 0,
            "inbound_imported": 0,
            "uploaded_outbound": 0,
            "skipped_duplicates": 0,
            "errors": [],
            "last_error": None,
        }

        try:
            # 1. Resolve root folder ID
            root_id = root_folder_id
            from backend.library.storage.config import StorageConfigStore

            cfg_store = StorageConfigStore()
            cfg = cfg_store.get_config()

            if not root_id:
                root_id = cfg.get("gdrive_root_id")

            if not root_id:
                custom_path = cfg.get("gdrive_root_name")
                detect = await self.bridge.detect_library_root(
                    mode="custom" if custom_path else "auto",
                    custom_path=custom_path,
                )
                root_id = detect.get("folder_id")
                if not root_id:
                    target_name = custom_path or "Amethyst/library"
                    root_id = await self.bridge.ensure_verified_root(target_name, write_marker=True)

            if root_id:
                cfg_store.update_config(gdrive_root_id=root_id)

            if LibrarySyncEngine._cancelled:
                LibrarySyncEngine._status["stage"] = "cancelled"
                return self.get_status()

            # 2. Inbound Discovery
            drive_files = await self.scan_drive_items(root_id)
            LibrarySyncEngine._status["found_drive_items"] = len(drive_files)
            LibrarySyncEngine._status["stage"] = "importing"

            # Inbound ingestion
            for df in drive_files:
                if LibrarySyncEngine._cancelled:
                    break
                try:
                    res = await self.ingest_inbound_item(df)
                    if res.get("status") == "imported":
                        LibrarySyncEngine._status["inbound_imported"] += 1
                    elif res.get("status") == "skipped":
                        LibrarySyncEngine._status["skipped_duplicates"] += 1
                except Exception as exc:
                    log.warning("Inbound sync item failed: %s", exc)
                    LibrarySyncEngine._status["errors"].append(str(exc))
                    LibrarySyncEngine._status["last_error"] = str(exc)

            if LibrarySyncEngine._cancelled:
                LibrarySyncEngine._status["stage"] = "cancelled"
                return self.get_status()

            # 3. Outbound Migration of Local Items
            LibrarySyncEngine._status["stage"] = "uploading"
            from backend.library.storage.migration import MigrationEngine

            mig = MigrationEngine()
            await mig.build_manifest()

            while not LibrarySyncEngine._cancelled:
                batch = await mig.step(batch_size=5)
                completed = batch.get("completed", 0)
                failed = batch.get("failed", 0)
                LibrarySyncEngine._status["uploaded_outbound"] += completed
                if batch.get("error"):
                    LibrarySyncEngine._status["last_error"] = batch["error"]
                    break
                if completed == 0 and failed == 0:
                    break

            # 4. Export full catalog to Google Drive as library-catalog.json
            if root_id and not LibrarySyncEngine._cancelled:
                try:
                    await self.export_catalog_to_drive(root_id)
                except Exception as cat_export_err:
                    log.warning("Could not export catalog to Drive: %s", cat_export_err)

            LibrarySyncEngine._status["stage"] = "complete" if not LibrarySyncEngine._cancelled else "cancelled"

        except Exception as exc:
            err_str = str(exc).lower()
            is_offline = any(term in err_str for term in ("connect", "network", "offline", "unreachable", "name resolution", "timeout", "ehostunreach", "enotfound"))
            if is_offline:
                log.info("Two-way library sync paused (offline): %s", exc)
                LibrarySyncEngine._status["stage"] = "offline_paused"
                LibrarySyncEngine._status["last_error"] = "Offline: Sync paused until internet reconnected"
            else:
                log.exception("Two-way library sync failed: %s", exc)
                LibrarySyncEngine._status["stage"] = "failed"
                LibrarySyncEngine._status["last_error"] = str(exc)
                LibrarySyncEngine._status["errors"].append(str(exc))
        finally:
            LibrarySyncEngine._is_running = False
            LibrarySyncEngine._status["is_running"] = False

        return self.get_status()


_EXPORT_TASK: asyncio.Task | None = None


_EXPORT_TIMER: threading.Timer | None = None
_EXPORT_LOCK = threading.Lock()


def schedule_catalog_export(delay: float = 3.0) -> None:
    """Schedule background catalog export to Google Drive with debounce (async or sync thread safe)."""
    global _EXPORT_TASK, _EXPORT_TIMER
    try:
        from backend.library.storage.config import StorageConfigStore
        cfg = StorageConfigStore().get_config()
        root_id = cfg.get("gdrive_root_id")
        if not root_id:
            from backend.pairing.service import load_drive_inbox_settings
            inbox_cfg = load_drive_inbox_settings()
            root_id = inbox_cfg.root_folder_id
        if not root_id:
            return
    except Exception:
        return

    async def _run_export() -> None:
        bridge = GoogleDriveBridge()
        if bridge.is_connected():
            engine = LibrarySyncEngine(bridge=bridge)
            await engine.export_catalog_to_drive(root_id)

    async def _debounced_export():
        try:
            await asyncio.sleep(delay)
            await _run_export()
        except Exception as exc:
            log.debug("Debounced catalog export skipped: %s", exc)

    try:
        loop = asyncio.get_running_loop()
        if _EXPORT_TASK and not _EXPORT_TASK.done():
            _EXPORT_TASK.cancel()
        _EXPORT_TASK = loop.create_task(_debounced_export())
    except RuntimeError:
        def _thread_export() -> None:
            try:
                asyncio.run(_run_export())
            except Exception as exc:
                log.debug("Threaded catalog export skipped: %s", exc)

        with _EXPORT_LOCK:
            if _EXPORT_TIMER is not None:
                _EXPORT_TIMER.cancel()
            timer = threading.Timer(max(0.2, float(delay)), _thread_export)
            timer.daemon = True
            _EXPORT_TIMER = timer
            timer.start()

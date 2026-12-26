"""Resumable migration engine.

Scans local Library items, constructs an idempotent persistent migration manifest,
and uploads files to Google Drive in verified batches.
"""

from __future__ import annotations

import hashlib
import inspect
import logging
import mimetypes
from pathlib import Path
from typing import Any

from backend.db.connection import get_connection
from backend.library.storage.base import StorageProvider, StorageUnavailableError
from backend.library.store import LibraryStore

log = logging.getLogger(__name__)


def _compute_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(64 * 1024):
            h.update(chunk)
    return h.hexdigest()


def _resolve_remote_source_url(conn: Any, item_id: int, file_type: str) -> str | None:
    """Best-effort public HTTPS URL for binary media/thumbnails when uploading via Drive URL fetch."""
    import json
    import re
    row = conn.execute(
        "SELECT url, resources, extra_data, entity FROM library_items WHERE id = ?",
        (item_id,),
    ).fetchone()
    if not row:
        return None
    if file_type == "thumbnail":
        if row["url"]:
            yt_m = re.search(r"(?:watch\?v=|shorts/|youtu\.be/)([\w-]{11})", str(row["url"]))
            if yt_m:
                return f"https://img.youtube.com/vi/{yt_m.group(1)}/hqdefault.jpg"
        for col in ("extra_data", "entity", "resources"):
            raw = row[col]
            if not raw:
                continue
            try:
                parsed = json.loads(raw) if isinstance(raw, str) else raw
                if isinstance(parsed, dict):
                    for key in ("thumbnail_url", "cover", "poster", "icon"):
                        tu = parsed.get(key)
                        if isinstance(tu, str) and tu.startswith("https://") and "google.com/s2/favicons" not in tu:
                            return tu
                elif isinstance(parsed, list):
                    for res in parsed:
                        if isinstance(res, dict) and res.get("type") in ("slide", "image", "avatar"):
                            ru = res.get("url") or res.get("remote_url")
                            if isinstance(ru, str) and ru.startswith("https://"):
                                return ru
            except Exception:
                pass
    elif file_type == "media" and row["resources"]:
        try:
            parsed = json.loads(row["resources"]) if isinstance(row["resources"], str) else row["resources"]
            if isinstance(parsed, list):
                for res in parsed:
                    if isinstance(res, dict) and res.get("type") == "video":
                        ru = res.get("url") or res.get("remote_url")
                        if isinstance(ru, str) and ru.startswith("https://"):
                            return ru
        except Exception:
            pass
    return None


def classify_target_folder(kind: str | None) -> str:
    """Classify item kind into destination Google Drive subfolder."""
    k = (kind or "article").lower()
    if k in ("video", "podcast", "music"):
        return "media"
    if k == "book":
        return "books"
    if k in ("note", "idea"):
        return "notes"
    if k == "recipe":
        return "recipes"
    if k == "place":
        return "places"
    if k in ("article", "paper", "post", "newsletter"):
        return "articles"
    return "other"


def ensure_item_markdown_file(conn: Any, item_id: int, *, force: bool = False) -> Path | None:
    """Ensure a local structured markdown file exists on disk for item_id, synthesizing if needed."""
    row = conn.execute("SELECT * FROM library_items WHERE id = ?", (item_id,)).fetchone()
    if not row:
        return None

    tp_str = row["text_path"]
    if not force and tp_str:
        p = Path(tp_str).expanduser()
        if p.is_file() and p.stat().st_size > 0:
            head = p.read_text(encoding="utf-8", errors="replace")[:16]
            if head.startswith("---\n"):
                return p

    # Synthesize clean structured markdown from item fields & metadata
    from backend.config import write_atomic
    from backend.library.markdown_utils import merge_frontmatter_preserving_body
    from backend.library.store import text_path
    from backend.library.tag_utils import normalize_tags
    import json

    def _col(name: str, default: Any = None) -> Any:
        try:
            return row[name]
        except (IndexError, KeyError):
            return default

    title = _col("title") or f"Item {row['id']}"
    kind = _col("kind") or "article"
    dest = text_path(row["id"], title)

    tags_list = normalize_tags(_col("tags"), apply_synonyms=False)

    existing_md = ""
    if tp_str:
        old_p = Path(tp_str).expanduser()
        if old_p.is_file() and old_p.stat().st_size > 0:
            existing_md = old_p.read_text(encoding="utf-8", errors="replace")
    if not existing_md and dest.is_file() and dest.stat().st_size > 0:
        existing_md = dest.read_text(encoding="utf-8", errors="replace")

    meta: dict[str, Any] = {
        "id": int(row["id"]),
        "uuid": _col("uuid") or "",
        "kind": kind,
        "category": _col("category") or "general",
        "title": title,
        "url": _col("url") or "",
        "author": _col("author") or "",
        "site": _col("site") or "",
        "consumed_on": _col("consumed_on") or "",
        "tags": tags_list,
    }

    body_sections: list[str] = [f"# {title}"]
    if _col("url"):
        body_sections.append(f"**URL:** {_col('url')}")
    if _col("author"):
        body_sections.append(f"**Author:** {_col('author')}")
    if _col("consumed_on"):
        body_sections.append(f"**Date:** {_col('consumed_on')}")

    if _col("summary"):
        body_sections.append(f"## Summary\n{str(_col('summary')).strip()}")

    if _col("notes"):
        body_sections.append(f"## Notes\n{str(_col('notes')).strip()}")

    # Parse entity/extra_data for recipes, places, structured items
    raw_entity = _col("entity") or _col("extra_data")
    if raw_entity:
        try:
            ent = json.loads(raw_entity) if isinstance(raw_entity, str) else raw_entity
            if isinstance(ent, dict):
                if kind == "recipe" or "ingredients" in ent or "steps" in ent:
                    meta_parts = []
                    if ent.get("prep_time"):
                        meta_parts.append(f"Prep: {ent['prep_time']}")
                    if ent.get("cook_time"):
                        meta_parts.append(f"Cook: {ent['cook_time']}")
                    if ent.get("servings"):
                        meta_parts.append(f"Servings: {ent['servings']}")
                    if meta_parts:
                        body_sections.append(f"*{' · '.join(meta_parts)}*")
                    if ent.get("ingredients"):
                        ing_lines = ["## Ingredients"]
                        for ing in ent["ingredients"]:
                            if isinstance(ing, dict):
                                amt = ing.get("amount", "")
                                unit = ing.get("unit", "")
                                name = ing.get("name", "")
                                prefix = f"{amt} {unit}".strip()
                                ing_lines.append(f"- {f'{prefix} ' if prefix else ''}{name}".strip())
                            else:
                                ing_lines.append(f"- {ing}")
                        body_sections.append("\n".join(ing_lines))
                    if ent.get("steps"):
                        step_lines = ["## Steps"]
                        for i, step in enumerate(ent["steps"], 1):
                            step_lines.append(f"{i}. {step}")
                        body_sections.append("\n".join(step_lines))
                elif kind == "place" or "address" in ent or "hours" in ent:
                    loc_lines = ["## Location Details"]
                    if ent.get("address"):
                        loc_lines.append(f"- **Address:** {ent['address']}")
                    if ent.get("hours"):
                        loc_lines.append(f"- **Hours:** {ent['hours']}")
                    if ent.get("website"):
                        loc_lines.append(f"- **Website:** {ent['website']}")
                    if ent.get("category"):
                        loc_lines.append(f"- **Category:** {ent['category']}")
                    if _col("latitude") and _col("longitude"):
                        loc_lines.append(f"- **Coordinates:** {_col('latitude')}, {_col('longitude')}")
                    body_sections.append("\n".join(loc_lines))
                else:
                    skip_detail_keys = {
                        "overview_block", "slide_urls", "slides", "key_points", "takeaways",
                        "description_line", "title_edited", "poster", "backdrop", "images",
                        "similar", "cast_crew", "actions", "where_to_watch", "ratings",
                    }
                    detail_lines = [
                        f"- **{k.replace('_', ' ').title()}:** {v}"
                        for k, v in ent.items()
                        if k not in skip_detail_keys and not isinstance(v, (dict, list)) and v not in (None, "")
                    ]
                    if detail_lines:
                        body_sections.append("\n".join(["## Details", *detail_lines]))
        except Exception:
            pass

    # Checklist
    if _col("checklist"):
        try:
            cl_raw = _col("checklist")
            cl = json.loads(cl_raw) if isinstance(cl_raw, str) else cl_raw
            if isinstance(cl, list) and cl:
                cl_lines = ["## Checklist"]
                for c in cl:
                    mark = "x" if c.get("done") else " "
                    cl_lines.append(f"- [{mark}] {c.get('text', '')}")
                body_sections.append("\n".join(cl_lines))
        except Exception:
            pass

    # Tags
    if tags_list:
        tag_str = ", ".join(f"#{t.lstrip('#')}" for t in tags_list)
        body_sections.append(f"Tags: {tag_str}")

    body_text = merge_frontmatter_preserving_body(existing_md, meta, body_sections=body_sections)
    write_atomic(dest, body_text)
    conn.execute("UPDATE library_items SET text_path = ? WHERE id = ?", (str(dest), row["id"]))
    conn.commit()
    return dest


class MigrationEngine:
    """Orchestrates persistent, resumable migration of library files to cloud storage."""

    _is_running: bool = False

    def __init__(self, gdrive_provider: StorageProvider | None = None) -> None:
        self._provider = gdrive_provider

    def _get_provider(self) -> StorageProvider:
        if self._provider is not None:
            return self._provider
        from backend.library.storage.config import StorageConfigStore
        from backend.library.storage.gdrive import GoogleDriveProvider

        cfg = StorageConfigStore().get_config()
        self._provider = GoogleDriveProvider(root_folder_id=cfg.get("gdrive_root_id"))
        return self._provider

    async def build_manifest(self) -> int:
        """Scan all local library items and enqueue manifest rows for unmigrated files."""
        conn = get_connection()
        conn.execute(
            """
            UPDATE storage_migration_manifest
            SET status = 'pending', updated_at = datetime('now')
            WHERE status = 'in_progress' AND updated_at <= datetime('now', '-2 minutes')
            """
        )
        existing = {
            (r["item_id"], r["file_type"]): dict(r)
            for r in conn.execute(
                "SELECT item_id, file_type, checksum, status, local_path FROM storage_migration_manifest"
            ).fetchall()
        }

        lib_cols = {
            c[1] for c in conn.execute("PRAGMA table_info(library_items)").fetchall()
        }
        del_filter = "WHERE deleted_at IS NULL OR deleted_at = ''" if "deleted_at" in lib_cols else ""
        rows = conn.execute(
            f"""
            SELECT id, kind, title, text_path, media_path, thumbnail_path, storage_provider, external_id
            FROM library_items
            {del_filter}
            """
        ).fetchall()

        inserted = 0
        for r in rows:
            item_id = r["id"]
            kind = r["kind"] or "article"
            target_folder = classify_target_folder(kind)

            # 1. Check/synthesize structured text_path and refresh if stale
            tp = ensure_item_markdown_file(conn, item_id)
            if tp and tp.is_file():
                size = tp.stat().st_size
                checksum = _compute_sha256(tp)
                prev = existing.get((item_id, "text"))
                if not prev:
                    cur = conn.execute(
                        """
                        INSERT OR IGNORE INTO storage_migration_manifest (
                            item_id, file_type, local_path, file_size, checksum, target_folder, status
                        ) VALUES (?, 'text', ?, ?, ?, ?, 'pending')
                        """,
                        (item_id, str(tp), size, checksum, target_folder),
                    )
                    if cur.rowcount > 0:
                        inserted += 1
                        existing[(item_id, "text")] = {"checksum": checksum, "status": "pending"}
                elif prev.get("checksum") != checksum or prev.get("local_path") != str(tp):
                    conn.execute(
                        """
                        UPDATE storage_migration_manifest
                        SET local_path = ?, file_size = ?, checksum = ?, target_folder = ?,
                            status = 'pending', error_message = NULL, updated_at = datetime('now')
                        WHERE item_id = ? AND file_type = 'text'
                        """,
                        (str(tp), size, checksum, target_folder, item_id),
                    )
                    inserted += 1

            # 2. Check media_path
            if (item_id, "media") not in existing and r["media_path"]:
                from backend.library.storage.accessor import is_valid_media_file
                mp = Path(r["media_path"]).expanduser()
                if mp.is_file() and is_valid_media_file(mp):
                    size = mp.stat().st_size
                    checksum = _compute_sha256(mp)
                    cur = conn.execute(
                        """
                        INSERT OR IGNORE INTO storage_migration_manifest (
                            item_id, file_type, local_path, file_size, checksum, target_folder, status
                        ) VALUES (?, 'media', ?, ?, ?, 'media', 'pending')
                        """,
                        (item_id, str(mp), size, checksum),
                    )
                    if cur.rowcount > 0:
                        inserted += 1
                        existing[(item_id, "media")] = {"checksum": checksum, "status": "pending"}

            # 3. Check thumbnail_path
            thp_cand = None
            if r["thumbnail_path"]:
                th_p = Path(r["thumbnail_path"]).expanduser()
                if th_p.is_file() and th_p.stat().st_size > 500:
                    thp_cand = th_p
            if not thp_cand:
                from backend.library.store import thumbnail_path
                cand = thumbnail_path(item_id)
                if cand.is_file() and cand.stat().st_size > 500:
                    thp_cand = cand

            if (item_id, "thumbnail") not in existing and thp_cand and thp_cand.is_file():
                size = thp_cand.stat().st_size
                checksum = _compute_sha256(thp_cand)
                cur = conn.execute(
                    """
                    INSERT OR IGNORE INTO storage_migration_manifest (
                        item_id, file_type, local_path, file_size, checksum, target_folder, status
                    ) VALUES (?, 'thumbnail', ?, ?, ?, 'media', 'pending')
                    """,
                    (item_id, str(thp_cand), size, checksum),
                )
                if cur.rowcount > 0:
                    inserted += 1
                    existing[(item_id, "thumbnail")] = {"checksum": checksum, "status": "pending"}

        conn.commit()
        return inserted

    async def build_manifest_for_item(self, item_id: int) -> int:
        """Scan a specific library item and enqueue manifest rows for unmigrated files."""
        conn = get_connection()
        conn.execute(
            """
            UPDATE storage_migration_manifest
            SET status = 'pending', updated_at = datetime('now')
            WHERE item_id = ? AND status = 'in_progress' AND updated_at <= datetime('now', '-2 minutes')
            """,
            (item_id,),
        )
        existing = {
            r["file_type"]
            for r in conn.execute(
                "SELECT file_type FROM storage_migration_manifest WHERE item_id = ?",
                (item_id,),
            ).fetchall()
        }

        row = conn.execute(
            """
            SELECT id, kind, title, text_path, media_path, thumbnail_path, storage_provider, external_id
            FROM library_items
            WHERE id = ?
            """,
            (item_id,),
        ).fetchone()

        if not row:
            return 0

        existing_map = {
            r["file_type"]: {"checksum": r["checksum"], "local_path": r["local_path"]}
            for r in conn.execute(
                "SELECT file_type, checksum, local_path FROM storage_migration_manifest WHERE item_id = ?",
                (item_id,),
            ).fetchall()
        }

        kind = row["kind"] or "article"
        target_folder = classify_target_folder(kind)

        inserted = 0
        # 1. Text path (always refresh structured .md and re-queue if checksum changed)
        tp = ensure_item_markdown_file(conn, item_id)
        if tp and tp.is_file():
            size = tp.stat().st_size
            checksum = _compute_sha256(tp)
            prev_text = existing_map.get("text")
            if not prev_text:
                cur = conn.execute(
                    """
                    INSERT OR IGNORE INTO storage_migration_manifest (
                        item_id, file_type, local_path, file_size, checksum, target_folder, status
                    ) VALUES (?, 'text', ?, ?, ?, ?, 'pending')
                    """,
                    (item_id, str(tp), size, checksum, target_folder),
                )
                if cur.rowcount > 0:
                    inserted += 1
            elif prev_text.get("checksum") != checksum or prev_text.get("local_path") != str(tp):
                conn.execute(
                    """
                    UPDATE storage_migration_manifest
                    SET local_path = ?, file_size = ?, checksum = ?, target_folder = ?,
                        status = 'pending', error_message = NULL, updated_at = datetime('now')
                    WHERE item_id = ? AND file_type = 'text'
                    """,
                    (str(tp), size, checksum, target_folder, item_id),
                )
                inserted += 1

        # 2. Media path
        from backend.library.storage.accessor import is_valid_media_file
        mp_cand = None
        if row["media_path"]:
            p = Path(row["media_path"]).expanduser()
            if p.is_file() and is_valid_media_file(p):
                mp_cand = p
        if not mp_cand:
            from backend.library.store import media_path
            for ext in (".mp4", ".webm", ".mov", ".mkv"):
                cand = media_path(item_id, ext)
                if cand.is_file() and cand.stat().st_size > 1000 and is_valid_media_file(cand):
                    mp_cand = cand
                    break

        if "media" not in existing and mp_cand and mp_cand.is_file():
            size = mp_cand.stat().st_size
            checksum = _compute_sha256(mp_cand)
            cur = conn.execute(
                """
                INSERT OR IGNORE INTO storage_migration_manifest (
                    item_id, file_type, local_path, file_size, checksum, target_folder, status
                ) VALUES (?, 'media', ?, ?, ?, 'media', 'pending')
                """,
                (item_id, str(mp_cand), size, checksum),
            )
            if cur.rowcount > 0:
                inserted += 1

        # 3. Thumbnail path
        thp_cand = None
        if row["thumbnail_path"]:
            p = Path(row["thumbnail_path"]).expanduser()
            if p.is_file() and p.stat().st_size > 500:
                thp_cand = p
        if not thp_cand:
            from backend.library.store import thumbnail_path
            cand = thumbnail_path(item_id)
            if cand.is_file() and cand.stat().st_size > 500:
                thp_cand = cand

        if "thumbnail" not in existing and thp_cand and thp_cand.is_file():
            size = thp_cand.stat().st_size
            checksum = _compute_sha256(thp_cand)
            cur = conn.execute(
                """
                INSERT OR IGNORE INTO storage_migration_manifest (
                    item_id, file_type, local_path, file_size, checksum, target_folder, status
                ) VALUES (?, 'thumbnail', ?, ?, ?, 'media', 'pending')
                """,
                (item_id, str(thp_cand), size, checksum),
            )
            if cur.rowcount > 0:
                inserted += 1

        conn.commit()
        return inserted

    def _recover_stale_in_progress(self, conn) -> int:
        """Reset crashed or hung 'in_progress' manifest rows older than 10 minutes."""
        cur = conn.execute(
            """
            UPDATE storage_migration_manifest
            SET status = 'pending', updated_at = datetime('now')
            WHERE status = 'in_progress'
              AND datetime(updated_at) < datetime('now', '-10 minutes')
            """
        )
        if cur.rowcount:
            conn.commit()
        return cur.rowcount

    async def _process_manifest_entry(self, conn, store, provider, bridge, entry) -> str:
        """Upload or skip a single manifest row; returns 'completed', 'skipped', or 'failed'."""
        manifest_id = entry["id"]
        item_id = entry["item_id"]
        file_type = entry["file_type"]
        path = Path(entry["local_path"])
        target_folder = entry["target_folder"]

        if not path.is_file():
            if file_type in ("thumbnail", "media"):
                conn.execute(
                    """
                    UPDATE storage_migration_manifest
                    SET status = 'skipped', error_message = 'Skipped optional binary missing on disk', updated_at = datetime('now')
                    WHERE id = ?
                    """,
                    (manifest_id,),
                )
                conn.commit()
                return "skipped"
            conn.execute(
                """
                UPDATE storage_migration_manifest
                SET status = 'failed', error_message = 'File missing on local disk', updated_at = datetime('now')
                WHERE id = ?
                """,
                (manifest_id,),
            )
            conn.commit()
            return "failed"

        remote_src = None
        if file_type != "text":
            remote_src = _resolve_remote_source_url(conn, item_id, file_type)
            if not remote_src and bridge is not None and getattr(bridge, "_action_executor", None) is None:
                conn.execute(
                    """
                    UPDATE storage_migration_manifest
                    SET status = 'skipped', error_message = 'Skipped binary upload without public source_url', updated_at = datetime('now')
                    WHERE id = ?
                    """,
                    (manifest_id,),
                )
                conn.commit()
                return "skipped"

        conn.execute(
            "UPDATE storage_migration_manifest SET status = 'in_progress', updated_at = datetime('now') WHERE id = ?",
            (manifest_id,),
        )
        conn.commit()

        mime_type, _ = mimetypes.guess_type(path.name)
        mime_type = mime_type or (
            "text/markdown" if file_type == "text" else "application/octet-stream"
        )
        content = path.read_bytes()
        actual_checksum = _compute_sha256(path)
        write_kwargs: dict[str, Any] = {
            "name": path.name,
            "data": content,
            "mime_type": mime_type,
            "parent_folder_id": target_folder,
            "expected_checksum": actual_checksum,
        }
        if file_type != "text" and remote_src and "source_url" in inspect.signature(provider.write).parameters:
            write_kwargs["source_url"] = remote_src
        obj = await provider.write(**write_kwargs)

        conn.execute(
            """
            UPDATE storage_migration_manifest
            SET status = 'completed', external_id = ?, checksum = ?, file_size = ?, error_message = NULL, updated_at = datetime('now')
            WHERE id = ?
            """,
            (obj.external_id, actual_checksum, len(content), manifest_id),
        )

        if file_type in ("text", "media") or not store.get(item_id)["external_id"]:
            store.update(
                item_id,
                storage_provider="google_drive",
                external_id=obj.external_id,
                checksum=actual_checksum,
                cached_locally=1,
                sync_state="synced",
                last_synced_at=conn.execute("SELECT datetime('now')").fetchone()[0],
            )
        conn.commit()
        return "completed"

    async def sync_item(self, item_id: int) -> dict[str, Any]:
        """Synchronize all unmigrated files for an item to Google Drive."""
        await self.build_manifest_for_item(item_id)
        provider = self._get_provider()
        bridge = getattr(provider, "bridge", None)
        if bridge and hasattr(bridge, "is_connected"):
            res = bridge.is_connected()
            if inspect.iscoroutine(res):
                res.close()
            elif not res:
                return {
                    "synced": False,
                    "error": "Google Drive is not connected or requires re-authentication.",
                }

        conn = get_connection()
        self._recover_stale_in_progress(conn)
        pending = conn.execute(
            """
            SELECT id, item_id, file_type, local_path, file_size, checksum, target_folder
            FROM storage_migration_manifest
            WHERE item_id = ? AND status IN ('pending', 'failed')
            ORDER BY id ASC
            """,
            (item_id,),
        ).fetchall()

        if not pending:
            return {"synced": True, "uploaded": 0}

        store = LibraryStore(conn)
        uploaded = 0
        for entry in pending:
            try:
                outcome = await self._process_manifest_entry(conn, store, provider, bridge, entry)
                if outcome == "completed":
                    uploaded += 1
            except Exception as exc:
                err_s = str(exc)
                if entry["file_type"] != "text" and any(k in err_s for k in ("403", "404", "Forbidden", "Access to this resource is denied", "Failed to download file from source URL")):
                    conn.execute(
                        "UPDATE storage_migration_manifest SET status = 'skipped', error_message = ?, updated_at = datetime('now') WHERE id = ?",
                        (err_s[:300], entry["id"]),
                    )
                    conn.commit()
                    continue
                log.exception("Auto-sync failed for item %s file %s: %s", item_id, entry["local_path"], exc)
                conn.execute(
                    "UPDATE storage_migration_manifest SET status = 'failed', error_message = ?, attempt_count = attempt_count + 1, updated_at = datetime('now') WHERE id = ?",
                    (str(exc), entry["id"]),
                )
                conn.commit()

        return {"synced": True, "uploaded": uploaded}

    async def step(self, batch_size: int = 5) -> dict[str, Any]:
        """Process up to batch_size pending items from the manifest."""
        provider = self._get_provider()
        bridge = getattr(provider, "bridge", None)
        if bridge and hasattr(bridge, "is_connected"):
            res = bridge.is_connected()
            if inspect.iscoroutine(res):
                res.close()
            elif not res:
                return {
                    "completed": 0,
                    "failed": 0,
                    "error": "Google Drive is not connected or requires re-authentication.",
                }

        conn = get_connection()
        self._recover_stale_in_progress(conn)
        pending = conn.execute(
            """
            SELECT id, item_id, file_type, local_path, file_size, checksum, target_folder, attempt_count
            FROM storage_migration_manifest
            WHERE status = 'pending'
            ORDER BY id ASC
            LIMIT ?
            """,
            (batch_size,),
        ).fetchall()

        completed = 0
        failed = 0
        store = LibraryStore(conn)

        for entry in pending:
            try:
                outcome = await self._process_manifest_entry(conn, store, provider, bridge, entry)
                if outcome == "completed":
                    completed += 1
                elif outcome == "failed":
                    failed += 1
            except Exception as exc:
                err_s = str(exc)
                if entry["file_type"] != "text" and any(k in err_s for k in ("403", "404", "Forbidden", "Access to this resource is denied", "Failed to download file from source URL")):
                    conn.execute(
                        "UPDATE storage_migration_manifest SET status = 'skipped', error_message = ?, updated_at = datetime('now') WHERE id = ?",
                        (err_s[:300], entry["id"]),
                    )
                    conn.commit()
                    continue
                log.exception("Migration failed for item %s file %s: %s", entry["item_id"], entry["local_path"], exc)
                conn.execute(
                    """
                    UPDATE storage_migration_manifest
                    SET status = 'failed', error_message = ?, attempt_count = attempt_count + 1, updated_at = datetime('now')
                    WHERE id = ?
                    """,
                    (str(exc), entry["id"]),
                )
                conn.commit()
                failed += 1
                if isinstance(exc, StorageUnavailableError) or "not connected" in str(exc).lower():
                    # Stop processing rest of batch when provider is disconnected
                    break

        return {"completed": completed, "failed": failed}

    def get_status(self) -> dict[str, Any]:
        """Aggregate migration status counts and failure diagnostics."""
        conn = get_connection()
        self._recover_stale_in_progress(conn)
        rows = conn.execute(
            """
            SELECT status, COUNT(*) AS cnt
            FROM storage_migration_manifest
            GROUP BY status
            """
        ).fetchall()
        counts = {r["status"]: r["cnt"] for r in rows}
        skipped = counts.get("skipped", 0)
        total = max(0, sum(counts.values()) - skipped)

        last_err_row = conn.execute(
            """
            SELECT error_message
            FROM storage_migration_manifest
            WHERE status = 'failed' AND error_message IS NOT NULL AND error_message != ''
            ORDER BY updated_at DESC, id DESC
            LIMIT 1
            """
        ).fetchone()

        last_error = last_err_row["error_message"] if last_err_row else None
        error_category = None
        if last_error:
            lowered = last_error.lower()
            if any(k in lowered for k in ("not connected", "re-authentication", "oauth", "token", "credentials", "unauthorized")):
                error_category = "connectivity"
            elif "missing on local disk" in lowered:
                error_category = "missing_file"
            else:
                error_category = "upload_failed"

        return {
            "total": total,
            "completed": counts.get("completed", 0),
            "pending": counts.get("pending", 0),
            "in_progress": counts.get("in_progress", 0),
            "failed": counts.get("failed", 0),
            "skipped": skipped,
            "last_error": last_error,
            "error_category": error_category,
            "is_running": MigrationEngine._is_running or counts.get("in_progress", 0) > 0,
        }

    def retry_failed(self) -> int:
        """Reset failed and stale in-progress items to pending state for retry."""
        conn = get_connection()
        self._recover_stale_in_progress(conn)
        cur = conn.execute(
            """
            UPDATE storage_migration_manifest
            SET status = 'pending', error_message = NULL, updated_at = datetime('now')
            WHERE status = 'failed'
            """
        )
        conn.commit()
        return cur.rowcount

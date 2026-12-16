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


def ensure_item_markdown_file(conn: Any, item_id: int) -> Path | None:
    """Ensure a local markdown file exists on disk for item_id, synthesizing if needed."""
    row = conn.execute("SELECT * FROM library_items WHERE id = ?", (item_id,)).fetchone()
    if not row:
        return None

    tp_str = row["text_path"]
    if tp_str:
        p = Path(tp_str).expanduser()
        if p.is_file() and p.stat().st_size > 0:
            return p

    # Synthesize clean markdown from item fields & metadata
    from backend.config import write_atomic
    from backend.library.store import text_path
    import json

    title = row["title"] or f"Item {row['id']}"
    kind = row["kind"] or "article"
    dest = text_path(row["id"], title)

    lines = [f"# {title}", ""]
    if row["url"]:
        lines.append(f"**URL:** {row['url']}")
        lines.append("")
    if row["author"]:
        lines.append(f"**Author:** {row['author']}")
        lines.append("")
    if row["consumed_on"]:
        lines.append(f"**Date:** {row['consumed_on']}")
        lines.append("")

    if row["summary"]:
        lines.append("## Summary")
        lines.append(str(row["summary"]).strip())
        lines.append("")

    if row["notes"]:
        lines.append("## Notes")
        lines.append(str(row["notes"]).strip())
        lines.append("")

    # Parse entity/extra_data for recipes, places, structured items
    raw_entity = row["entity"] or row["extra_data"]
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
                        lines.append(f"*{' · '.join(meta_parts)}*")
                        lines.append("")
                    if ent.get("ingredients"):
                        lines.append("## Ingredients")
                        for ing in ent["ingredients"]:
                            if isinstance(ing, dict):
                                amt = ing.get("amount", "")
                                unit = ing.get("unit", "")
                                name = ing.get("name", "")
                                prefix = f"{amt} {unit}".strip()
                                lines.append(f"- {f'{prefix} ' if prefix else ''}{name}".strip())
                            else:
                                lines.append(f"- {ing}")
                        lines.append("")
                    if ent.get("steps"):
                        lines.append("## Steps")
                        for i, step in enumerate(ent["steps"], 1):
                            lines.append(f"{i}. {step}")
                        lines.append("")
                elif kind == "place" or "address" in ent or "hours" in ent:
                    lines.append("## Location Details")
                    if ent.get("address"):
                        lines.append(f"- **Address:** {ent['address']}")
                    if ent.get("hours"):
                        lines.append(f"- **Hours:** {ent['hours']}")
                    if ent.get("website"):
                        lines.append(f"- **Website:** {ent['website']}")
                    if ent.get("category"):
                        lines.append(f"- **Category:** {ent['category']}")
                    if row["latitude"] and row["longitude"]:
                        lines.append(f"- **Coordinates:** {row['latitude']}, {row['longitude']}")
                    lines.append("")
                else:
                    lines.append("## Details")
                    for k, v in ent.items():
                        lines.append(f"- **{k.replace('_', ' ').title()}:** {v}")
                    lines.append("")
        except Exception:
            pass

    # Checklist
    if row["checklist"]:
        try:
            cl = json.loads(row["checklist"]) if isinstance(row["checklist"], str) else row["checklist"]
            if isinstance(cl, list) and cl:
                lines.append("## Checklist")
                for c in cl:
                    mark = "x" if c.get("done") else " "
                    lines.append(f"- [{mark}] {c.get('text', '')}")
                lines.append("")
        except Exception:
            pass

    # Tags
    if row["tags"]:
        try:
            t_data = json.loads(row["tags"]) if isinstance(row["tags"], str) else row["tags"]
            if isinstance(t_data, list):
                tag_str = ", ".join(f"#{t.lstrip('#')}" for t in t_data)
            else:
                tag_str = str(t_data)
            lines.append(f"Tags: {tag_str}")
            lines.append("")
        except Exception:
            pass

    body_text = "\n".join(lines).strip() + "\n"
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
        existing = {
            (r["item_id"], r["file_type"])
            for r in conn.execute("SELECT item_id, file_type FROM storage_migration_manifest").fetchall()
        }

        rows = conn.execute(
            """
            SELECT id, kind, title, text_path, media_path, thumbnail_path, storage_provider, external_id
            FROM library_items
            """
        ).fetchall()

        inserted = 0
        for r in rows:
            item_id = r["id"]
            kind = r["kind"] or "article"
            target_folder = classify_target_folder(kind)

            # 1. Check/synthesize text_path
            if (item_id, "text") not in existing:
                tp = ensure_item_markdown_file(conn, item_id)
                if tp and tp.is_file():
                    size = tp.stat().st_size
                    checksum = _compute_sha256(tp)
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
                        existing.add((item_id, "text"))

            # 2. Check media_path
            if (item_id, "media") not in existing and r["media_path"]:
                mp = Path(r["media_path"]).expanduser()
                if mp.is_file():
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
                        existing.add((item_id, "media"))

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
                    existing.add((item_id, "thumbnail"))

        conn.commit()
        return inserted

    async def build_manifest_for_item(self, item_id: int) -> int:
        """Scan a specific library item and enqueue manifest rows for unmigrated files."""
        conn = get_connection()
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

        kind = row["kind"] or "article"
        target_folder = classify_target_folder(kind)

        inserted = 0
        # 1. Text path
        if "text" not in existing:
            tp = ensure_item_markdown_file(conn, item_id)
            if tp and tp.is_file():
                size = tp.stat().st_size
                checksum = _compute_sha256(tp)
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

        # 2. Media path
        mp_cand = None
        if row["media_path"]:
            p = Path(row["media_path"]).expanduser()
            if p.is_file():
                mp_cand = p
        if not mp_cand:
            from backend.library.store import media_path
            for ext in (".mp4", ".webm", ".mov", ".mkv"):
                cand = media_path(item_id, ext)
                if cand.is_file() and cand.stat().st_size > 1000:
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

    async def sync_item(self, item_id: int) -> dict[str, Any]:
        """Synchronize all unmigrated files for an item to Google Drive."""
        await self.build_manifest_for_item(item_id)
        provider = self._get_provider()
        bridge = getattr(provider, "bridge", None)
        if bridge and hasattr(bridge, "is_connected"):
            res = bridge.is_connected()
            if not inspect.iscoroutine(res) and not res:
                return {
                    "synced": False,
                    "error": "Google Drive is not connected or requires re-authentication.",
                }

        conn = get_connection()
        pending = conn.execute(
            """
            SELECT id, item_id, file_type, local_path, file_size, checksum, target_folder
            FROM storage_migration_manifest
            WHERE item_id = ? AND status = 'pending'
            ORDER BY id ASC
            """,
            (item_id,),
        ).fetchall()

        if not pending:
            return {"synced": True, "uploaded": 0}

        store = LibraryStore(conn)
        uploaded = 0
        for entry in pending:
            manifest_id = entry["id"]
            file_type = entry["file_type"]
            path = Path(entry["local_path"])
            target_folder = entry["target_folder"]

            if not path.is_file():
                conn.execute(
                    "UPDATE storage_migration_manifest SET status = 'failed', error_message = 'File missing on local disk', updated_at = datetime('now') WHERE id = ?",
                    (manifest_id,),
                )
                conn.commit()
                continue

            conn.execute(
                "UPDATE storage_migration_manifest SET status = 'in_progress' WHERE id = ?",
                (manifest_id,),
            )
            conn.commit()

            try:
                mime_type, _ = mimetypes.guess_type(path.name)
                mime_type = mime_type or (
                    "text/markdown" if file_type == "text" else "application/octet-stream"
                )
                content = path.read_bytes()
                actual_checksum = _compute_sha256(path)
                obj = await provider.write(
                    name=path.name,
                    data=content,
                    mime_type=mime_type,
                    parent_folder_id=target_folder,
                    expected_checksum=actual_checksum,
                )

                conn.execute(
                    """
                    UPDATE storage_migration_manifest
                    SET status = 'completed', external_id = ?, checksum = ?, file_size = ?, updated_at = datetime('now')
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
                uploaded += 1
            except Exception as exc:
                log.exception("Auto-sync failed for item %s file %s: %s", item_id, path, exc)
                conn.execute(
                    "UPDATE storage_migration_manifest SET status = 'failed', error_message = ?, attempt_count = attempt_count + 1, updated_at = datetime('now') WHERE id = ?",
                    (str(exc), manifest_id),
                )
                conn.commit()

        return {"synced": True, "uploaded": uploaded}

    async def step(self, batch_size: int = 5) -> dict[str, Any]:
        """Process up to batch_size pending items from the manifest."""
        provider = self._get_provider()
        bridge = getattr(provider, "bridge", None)
        if bridge and hasattr(bridge, "is_connected"):
            res = bridge.is_connected()
            if not inspect.iscoroutine(res) and not res:
                return {
                    "completed": 0,
                    "failed": 0,
                    "error": "Google Drive is not connected or requires re-authentication.",
                }

        conn = get_connection()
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
            manifest_id = entry["id"]
            item_id = entry["item_id"]
            file_type = entry["file_type"]
            path = Path(entry["local_path"])
            target_folder = entry["target_folder"]
            expected_checksum = entry["checksum"]

            if not path.is_file():
                conn.execute(
                    """
                    UPDATE storage_migration_manifest
                    SET status = 'failed', error_message = 'File missing on local disk', updated_at = datetime('now')
                    WHERE id = ?
                    """,
                    (manifest_id,),
                )
                conn.commit()
                failed += 1
                continue

            # Mark in_progress
            conn.execute(
                "UPDATE storage_migration_manifest SET status = 'in_progress' WHERE id = ?",
                (manifest_id,),
            )
            conn.commit()

            try:
                mime_type, _ = mimetypes.guess_type(path.name)
                mime_type = mime_type or (
                    "text/markdown" if file_type == "text" else "application/octet-stream"
                )

                content = path.read_bytes()
                actual_checksum = _compute_sha256(path)
                obj = await provider.write(
                    name=path.name,
                    data=content,
                    mime_type=mime_type,
                    parent_folder_id=target_folder,
                    expected_checksum=actual_checksum,
                )

                # Update manifest
                conn.execute(
                    """
                    UPDATE storage_migration_manifest
                    SET status = 'completed', external_id = ?, checksum = ?, file_size = ?, updated_at = datetime('now')
                    WHERE id = ?
                    """,
                    (obj.external_id, actual_checksum, len(content), manifest_id),
                )

                # Update library_items row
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
                completed += 1
            except Exception as exc:
                log.exception("Migration failed for item %s file %s: %s", item_id, path, exc)
                conn.execute(
                    """
                    UPDATE storage_migration_manifest
                    SET status = 'failed', error_message = ?, attempt_count = attempt_count + 1, updated_at = datetime('now')
                    WHERE id = ?
                    """,
                    (str(exc), manifest_id),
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
        rows = conn.execute(
            """
            SELECT status, COUNT(*) AS cnt
            FROM storage_migration_manifest
            GROUP BY status
            """
        ).fetchall()
        counts = {r["status"]: r["cnt"] for r in rows}
        total = sum(counts.values())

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
            "last_error": last_error,
            "error_category": error_category,
            "is_running": MigrationEngine._is_running or counts.get("in_progress", 0) > 0,
        }

    def retry_failed(self) -> int:
        """Reset failed items to pending state for retry."""
        conn = get_connection()
        cur = conn.execute(
            """
            UPDATE storage_migration_manifest
            SET status = 'pending', error_message = NULL, updated_at = datetime('now')
            WHERE status = 'failed'
            """
        )
        conn.commit()
        return cur.rowcount

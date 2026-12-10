"""Idempotent Google Drive cleanup for deleted library items."""

from __future__ import annotations

import asyncio
import logging
import threading
from typing import Any

from backend.db.connection import get_connection

log = logging.getLogger(__name__)


async def _async_cleanup_drive_item(item_id: int, external_ids: list[str]) -> bool:
    """Delete all Drive files associated with this item ID."""
    if not external_ids:
        return True
    try:
        from backend.library.storage.gdrive_bridge import GoogleDriveBridge

        bridge = GoogleDriveBridge()
        success = True
        for fid in set(external_ids):
            if not fid:
                continue
            try:
                ok = await bridge.delete_file(fid)
                if not ok:
                    log.warning("Drive delete_file returned false for file %s (item %s)", fid, item_id)
            except Exception as exc:
                if "not found" in str(exc).lower() or getattr(exc, "status_code", None) == 404:
                    continue
                log.warning("Drive cleanup error for file %s (item %s): %s", fid, item_id, exc)
                success = False

        # Clean up manifest table
        with get_connection() as conn:
            conn.execute("DELETE FROM storage_migration_manifest WHERE item_id = ?", (item_id,))
            conn.commit()
        return success
    except Exception as exc:
        log.warning("Drive cleanup bridge error for item %s: %s", item_id, exc)
        return False


def schedule_drive_cleanup(item_id: int, extra_external_id: str | None = None) -> None:
    """Collect all external_ids for an item and trigger non-blocking cloud cleanup."""
    external_ids: list[str] = []
    if extra_external_id:
        external_ids.append(extra_external_id)

    try:
        with get_connection() as conn:
            rows = conn.execute(
                "SELECT external_id FROM storage_migration_manifest WHERE item_id = ? AND external_id IS NOT NULL",
                (item_id,),
            ).fetchall()
            for r in rows:
                if r["external_id"]:
                    external_ids.append(r["external_id"])
    except Exception as exc:
        log.warning("Failed querying migration manifest for item %s: %s", item_id, exc)

    if not external_ids:
        return

    coro = _async_cleanup_drive_item(item_id, external_ids)
    try:
        loop = asyncio.get_running_loop()
        loop.create_task(coro)
    except RuntimeError:
        threading.Thread(target=lambda: asyncio.run(coro), daemon=True).start()


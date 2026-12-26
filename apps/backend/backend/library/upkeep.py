"""Library maintenance and upkeep: retention purge, disk cleanup, and file garbage collection."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import logging
from pathlib import Path
from typing import Any

from backend.library.store import LibraryStore

log = logging.getLogger(__name__)


def _delete_file(path_str: str | None) -> bool:
    """Safely delete a file from disk if it exists."""
    if not path_str:
        return False
    try:
        p = Path(path_str).resolve()
        if p.is_file():
            p.unlink(missing_ok=True)
            return True
    except Exception as exc:
        log.warning("could not delete file %s during upkeep: %s", path_str, exc)
    return False


def hard_delete_item(item_id: int, store: LibraryStore | None = None) -> bool:
    """Permanently delete an item and remove all associated markdown and media files from disk."""
    st = store or LibraryStore()
    row = st.get(item_id)
    if row is None:
        return False

    # 1. Clean up disk files
    try:
        _delete_file(row["text_path"])
    except Exception:
        pass
    try:
        _delete_file(row["thumbnail_path"])
    except Exception:
        pass
    try:
        _delete_file(row["media_path"])
    except Exception:
        pass

    # Also clean up any extra slide or cache files if stored under item id
    try:
        from backend.library.store import media_path, text_path, thumb_path
        _delete_file(str(media_path(item_id, ".mp4")))
        _delete_file(str(media_path(item_id, ".audio")))
        _delete_file(str(text_path(item_id)))
        _delete_file(str(thumb_path(item_id)))
    except Exception:
        pass

    try:
        from backend.library.storage.drive_cleanup import schedule_drive_cleanup

        schedule_drive_cleanup(item_id, row["external_id"])
    except Exception:
        pass

    # 2. Hard delete row from database
    return st.hard_delete(item_id)


def purge_soft_deleted(days: int = 30, store: LibraryStore | None = None) -> dict[str, int]:
    """Purge soft-deleted items older than `days` (default 30) along with their files."""
    st = store or LibraryStore()
    cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()

    conn = st.conn
    cursor = conn.cursor()

    # Query items deleted before cutoff
    rows = cursor.execute(
        """
        SELECT id, text_path, thumbnail_path, media_path
        FROM library_items
        WHERE deleted_at IS NOT NULL AND deleted_at < ?
        """,
        (cutoff,),
    ).fetchall()

    purged_items = 0
    purged_files = 0

    for r in rows:
        item_id = r["id"]
        # Delete files
        for col in ("text_path", "thumbnail_path", "media_path"):
            if _delete_file(r[col]):
                purged_files += 1

        # Delete relations and row from database
        try:
            cursor.execute("DELETE FROM library_list_members WHERE item_id = ?", (item_id,))
        except Exception:
            pass
        try:
            cursor.execute("DELETE FROM library_extracted_links WHERE item_id = ?", (item_id,))
        except Exception:
            pass
        cursor.execute("DELETE FROM library_items WHERE id = ?", (item_id,))
        purged_items += 1

    conn.commit()
    log.info("purged %d soft-deleted library items and %d files older than %d days", purged_items, purged_files, days)
    return {
        "purged_items": purged_items,
        "purged_files": purged_files,
    }

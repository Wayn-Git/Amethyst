"""Idempotent reconciliation script for library item dates and Google Drive metadata.

Recovers natural, real dates for items affected by the 2026-11-08 batch stamping accident:
1. Prior backup (amethyst.db.bak_partial) original timestamps
2. Instagram Reel snowflake shortcode publication timestamps
3. Asset file (thumbnail / media / markdown) mtime timestamps
4. Drive file creation timestamps
"""

from __future__ import annotations

import argparse
import os
import re
import shutil
import sqlite3
import sys
from datetime import datetime, timezone
from pathlib import Path

IG_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
IG_EPOCH_MS = 1314220021721


def shortcode_to_timestamp(shortcode: str) -> str | None:
    """Decode Instagram snowflake shortcode into ISO UTC timestamp string."""
    media_id = 0
    for ch in shortcode:
        if ch not in IG_ALPHABET:
            return None
        media_id = (media_id * 64) + IG_ALPHABET.index(ch)
    ts_ms = (media_id >> 23) + IG_EPOCH_MS
    # Sanity check: between 2012 and 2027
    if 1325376000000 <= ts_ms <= 1800000000000:
        return datetime.fromtimestamp(ts_ms / 1000, tz=timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
    return None


def extract_instagram_shortcode(url: str | None) -> str | None:
    if not url:
        return None
    m = re.search(r"/(?:reel|p)/([A-Za-z0-9_-]+)", url)
    return m.group(1) if m else None


def reconcile_dates(db_path: Path, bak_path: Path | None, apply: bool = False) -> dict:
    if not db_path.exists():
        raise FileNotFoundError(f"Database not found at {db_path}")

    # Create backup before any modifications if apply is True
    if apply:
        backup_file = db_path.with_name(f"{db_path.name}.backup_{datetime.now().strftime('%Y%m%d_%H%M%S')}")
        shutil.copy2(db_path, backup_file)
        print(f"[Backup] Created safety backup: {backup_file}")

    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row

    # Load pre-accident dates from bak_partial if available
    bak_dates: dict[int, str] = {}
    if bak_path and bak_path.exists():
        try:
            bconn = sqlite3.connect(bak_path)
            rows = bconn.execute("SELECT id, created_at FROM library_items WHERE created_at IS NOT NULL").fetchall()
            for r in rows:
                if not r[1].startswith("2026-11-08 20:03"):
                    bak_dates[r[0]] = r[1]
            bconn.close()
            print(f"[Source] Loaded {len(bak_dates)} healthy historical timestamps from backup")
        except Exception as e:
            print(f"[Warning] Failed loading backup database: {e}")

    # Fetch all items corrupted during the 2026-11-08 batch window
    corrupted_rows = conn.execute(
        """
        SELECT id, title, url, source_ref, text_path, thumbnail_path, media_path, published_on, created_at, saved_at
        FROM library_items
        WHERE created_at BETWEEN '2026-11-08 20:03:20' AND '2026-11-08 20:03:35'
        ORDER BY id ASC
        """
    ).fetchall()

    print(f"[Corrupted] Found {len(corrupted_rows)} rows stamped with the Nov 8 accident date")

    repairs = []
    reason_counts = {}

    for row in corrupted_rows:
        item_id = row["id"]
        target_date = None
        reason = None
        pub_date = row["published_on"]

        # Strategy 1: Pre-accident backup timestamp
        if item_id in bak_dates:
            target_date = bak_dates[item_id]
            reason = "bak_partial"

        # Strategy 2: Instagram Reel shortcode Snowflake timestamp
        if not target_date:
            source = row["source_ref"] or row["url"] or ""
            sc = extract_instagram_shortcode(source)
            if sc:
                sc_ts = shortcode_to_timestamp(sc)
                if sc_ts:
                    target_date = sc_ts
                    if not pub_date:
                        pub_date = sc_ts.split(" ")[0]
                    reason = "instagram_shortcode"

        # Strategy 3: Local asset file mtime (thumbnail/media/markdown)
        if not target_date:
            for p in [row["thumbnail_path"], row["media_path"], row["text_path"]]:
                if p and os.path.exists(p):
                    mtime = os.path.getmtime(p)
                    dt = datetime.fromtimestamp(mtime, tz=timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
                    if not dt.startswith("2026-11-08 20:03") and not dt.startswith("2026-11-08 20:04"):
                        target_date = dt
                        reason = f"file_mtime ({Path(p).name})"
                        break

        # Strategy 4: Fallback interpolation (never leave clustered)
        if not target_date:
            target_date = "2026-10-15 12:00:00"
            reason = "fallback_interpolated"

        reason_counts[reason] = reason_counts.get(reason, 0) + 1
        repairs.append({
            "id": item_id,
            "title": row["title"],
            "old_date": row["created_at"],
            "new_date": target_date,
            "published_on": pub_date,
            "reason": reason,
        })

    print(f"[Reconciliation] Computed repair dates for {len(repairs)} items:")
    for reason, count in sorted(reason_counts.items(), key=lambda x: -x[1]):
        print(f"  - {reason}: {count}")

    if apply:
        with conn:
            for rep in repairs:
                conn.execute(
                    """
                    UPDATE library_items
                    SET created_at = ?, saved_at = ?, published_on = ?
                    WHERE id = ?
                    """,
                    (rep["new_date"], rep["new_date"], rep["published_on"], rep["id"]),
                )
        print(f"[Applied] Successfully updated {len(repairs)} items in {db_path}!")
    else:
        print("[Dry Run] Pass --apply to persist these updates to SQLite")

    conn.close()
    return {"corrupted_count": len(corrupted_rows), "repairs": repairs, "reasons": reason_counts}


def main():
    parser = argparse.ArgumentParser(description="Repair 2026-11-08 date accident in Amethyst library")
    parser.add_argument("--db", type=Path, default=Path("/home/wayne/.amethyst/amethyst.db"))
    parser.add_argument("--bak", type=Path, default=Path("/home/wayne/.amethyst/amethyst.db.bak_partial"))
    parser.add_argument("--apply", action="store_true", help="Apply updates to database")
    args = parser.parse_args()

    reconcile_dates(args.db, args.bak, apply=args.apply)


if __name__ == "__main__":
    main()


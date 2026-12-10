#!/usr/bin/env bash
# refresh-dev-db.sh - Safely refresh dev database copy from live database
set -euo pipefail

SOURCE="${1:-${AMETHYST_LIVE_DB:-$HOME/.amethyst/amethyst.db}}"
DEST="${2:-${AMETHYST_DEV_DB:-$HOME/.amethyst/dev_amethyst.db}}"

echo "Refreshing dev database..."
echo "Source: $SOURCE"
echo "Destination: $DEST"

mkdir -p "$(dirname "$DEST")"

python3 - <<EOF
import os
import sqlite3
import sys

source_path = os.path.expanduser("$SOURCE")
dest_path = os.path.expanduser("$DEST")

if not os.path.exists(source_path):
    print(f"Source database {source_path} does not exist. Creating empty dev database at {dest_path}.")
    conn = sqlite3.connect(dest_path)
    conn.execute("PRAGMA journal_mode=WAL")
    conn.close()
    sys.exit(0)

# Connect to source in read-only URI mode to prevent any writes to live DB
src = sqlite3.connect(f"file:{source_path}?mode=ro", uri=True)

# Remove old dev database and sidecars if they exist
for ext in ("", "-wal", "-shm"):
    p = dest_path + ext
    if os.path.exists(p):
        try:
            os.remove(p)
        except OSError:
            pass

dst = sqlite3.connect(dest_path)
# Perform online backup
src.backup(dst, pages=100)

# Verify table counts in destination
cur = dst.cursor()
tables = [r[0] for r in cur.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").fetchall()]
print(f"Backup complete. Copied {len(tables)} tables to {dest_path}.")

for table in ("library_items", "library_lists", "tasks", "conversations"):
    if table in tables:
        count = cur.execute(f"SELECT count(*) FROM {table}").fetchone()[0]
        print(f"  - {table}: {count} rows")

dst.close()
src.close()
EOF

echo "Dev database refresh complete: $DEST"


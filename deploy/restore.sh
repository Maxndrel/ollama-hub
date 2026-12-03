#!/usr/bin/env bash
# Restore the hub database from a backup file. Stop the gateway first.
set -euo pipefail

if [ "$#" -ne 1 ]; then
  echo "Usage: deploy/restore.sh BACKUP_FILE" >&2
  exit 2
fi

SRC="$1"
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DB="${DB_PATH:-$REPO/data/hub.db}"

[ -f "$SRC" ] || { echo "Backup not found: $SRC" >&2; exit 1; }

RESULT="$(sqlite3 "$SRC" "PRAGMA integrity_check;")"
[ "$RESULT" = "ok" ] || { echo "Backup is damaged: $RESULT" >&2; exit 1; }

if [ -z "${FORCE:-}" ] && pgrep -f "dist/server.js|src/server.ts" >/dev/null; then
  echo "The gateway looks like it is running. Stop it first." >&2
  exit 1
fi

if [ -f "$DB" ]; then
  ASIDE="$DB.before-restore-$(date +%Y%m%d-%H%M%S)"
  mv "$DB" "$ASIDE"
  echo "Kept the old database as: $ASIDE"
fi
rm -f "$DB-wal" "$DB-shm"

cp "$SRC" "$DB"
chmod 600 "$DB"
echo "Restored $DB from $SRC"

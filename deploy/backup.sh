#!/usr/bin/env bash
# Consistent backup of the hub database. Safe while the gateway is running.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DB="${DB_PATH:-$REPO/data/hub.db}"
DEST_DIR="${BACKUP_DIR:-$HOME/ollama-hub-backups}"
KEEP="${KEEP:-14}"

command -v sqlite3 >/dev/null || { echo "sqlite3 is not installed" >&2; exit 1; }
[ -f "$DB" ] || { echo "Database not found: $DB" >&2; exit 1; }

mkdir -p "$DEST_DIR"
chmod 700 "$DEST_DIR"

OUT="$DEST_DIR/hub-$(date +%Y%m%d-%H%M%S).db"
TMP="$OUT.partial"

sqlite3 "$DB" ".timeout 10000" ".backup '$TMP'"

RESULT="$(sqlite3 "$TMP" "PRAGMA integrity_check;")"
if [ "$RESULT" != "ok" ]; then
  rm -f "$TMP" "$TMP-wal" "$TMP-shm"
  echo "Backup failed its integrity check: $RESULT" >&2
  exit 1
fi

mv "$TMP" "$OUT"
chmod 600 "$OUT"

# Keep the newest $KEEP backups, delete the rest.
ls -1t "$DEST_DIR"/hub-*.db 2>/dev/null | tail -n +"$((KEEP + 1))" | xargs -r rm --

echo "Backup written: $OUT ($(du -h "$OUT" | cut -f1))"

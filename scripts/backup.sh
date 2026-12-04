#!/usr/bin/env bash
set -euo pipefail

# Backs up the shared MongoDB database to a dated, gzip-compressed archive
# under BACKUP_DIR, then prunes anything older than BACKUP_RETENTION_DAYS.
# Reads MONGODB_URI from the shared .env. Never echoes the connection
# string, even on failure — mongodump/mongorestore's own error output can
# include it, so this script always captures and discards that output
# rather than letting it reach the terminal/log.
#
# Usage: scripts/backup.sh

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
# shellcheck source=lib/db-name.sh
source "$SCRIPT_DIR/lib/db-name.sh"

# Only fall back to .env if the caller hasn't already exported
# MONGODB_URI — an explicit override (e.g. pointing at a scratch database
# for a backup/restore drill) must win, not get silently clobbered.
if [ -z "${MONGODB_URI:-}" ] && [ -f "$REPO_ROOT/.env" ]; then
  set -a
  # shellcheck source=/dev/null
  source "$REPO_ROOT/.env"
  set +a
fi

: "${MONGODB_URI:?MONGODB_URI is not set (check .env)}"
BACKUP_DIR="${BACKUP_DIR:-$REPO_ROOT/backups}"
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"

mkdir -p "$BACKUP_DIR"

DB_NAME="$(resolve_db_name "$MONGODB_URI")"
TIMESTAMP="$(date +%Y%m%d-%H%M%S)"
OUT_FILE="$BACKUP_DIR/${DB_NAME}-${TIMESTAMP}.archive.gz"

echo "Backing up database \"$DB_NAME\" to $OUT_FILE ..."
if ! mongodump --uri="$MONGODB_URI" --archive="$OUT_FILE" --gzip >/dev/null 2>&1; then
  echo "mongodump failed. (Its output is suppressed by this script, since it may contain connection details.)" >&2
  rm -f "$OUT_FILE"
  exit 1
fi
echo "Backup complete: $OUT_FILE ($(du -h "$OUT_FILE" | cut -f1))"

echo "Pruning backups older than $BACKUP_RETENTION_DAYS days in $BACKUP_DIR ..."
find "$BACKUP_DIR" -maxdepth 1 -name '*.archive.gz' -mtime "+$BACKUP_RETENTION_DAYS" -print -delete

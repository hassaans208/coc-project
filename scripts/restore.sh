#!/usr/bin/env bash
set -euo pipefail

# Restores a backup.sh archive into an explicitly-named database — never
# the live one by default, since there is no default: both arguments are
# required, and the target name must differ from the live database name
# (resolved from MONGODB_URI) or this refuses to run. Asks for a typed
# confirmation (the target name, not just y/n) before touching anything.
# Same "never echo the connection string" rule as backup.sh.
#
# Usage: scripts/restore.sh <archive-file> <target-db-name>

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

usage() {
  echo "Usage: $0 <archive-file> <target-db-name>" >&2
  echo "  Restores into <target-db-name> — this is required, there is no" >&2
  echo "  default, and it can never be the live database name." >&2
  exit 1
}

ARCHIVE_FILE="${1:-}"
TARGET_DB="${2:-}"
[ -z "$ARCHIVE_FILE" ] && usage
[ -z "$TARGET_DB" ] && usage
[ -f "$ARCHIVE_FILE" ] || { echo "Archive file not found: $ARCHIVE_FILE" >&2; exit 1; }

SOURCE_DB="$(resolve_db_name "$MONGODB_URI")"

if [ "$TARGET_DB" = "$SOURCE_DB" ]; then
  echo "Refusing: \"$TARGET_DB\" is the live database name (resolved from MONGODB_URI)." >&2
  echo "Restore into a different database name, then promote it manually if that's really what you want." >&2
  exit 1
fi

echo "This will restore $ARCHIVE_FILE into database \"$TARGET_DB\" (remapped from \"$SOURCE_DB\"),"
echo "on the same server MONGODB_URI points to, dropping any existing collections there first."
echo -n "Type the target database name to confirm: "
read -r CONFIRM
if [ "$CONFIRM" != "$TARGET_DB" ]; then
  echo "Confirmation did not match. Aborting." >&2
  exit 1
fi

if ! mongorestore --uri="$MONGODB_URI" --archive="$ARCHIVE_FILE" --gzip --nsFrom="${SOURCE_DB}.*" --nsTo="${TARGET_DB}.*" --drop >/dev/null 2>&1; then
  echo "mongorestore failed. (Its output is suppressed by this script, since it may contain connection details.)" >&2
  exit 1
fi
echo "Restore complete into database \"$TARGET_DB\"."

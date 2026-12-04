#!/usr/bin/env bash
# Shared by backup.sh and restore.sh.

# Extracts the database name from a MongoDB connection string, defaulting
# to "test" when the path segment is empty — the same default the MongoDB
# driver itself falls back to, which is what this app's db.ts actually
# relies on today (MONGODB_URI here has no path segment, so the live
# database really is named "test").
resolve_db_name() {
  local uri="$1"
  local path_segment
  path_segment="$(echo "$uri" | sed -E 's#^[A-Za-z0-9+]+://[^/]+/?##; s#\?.*##')"
  if [ -z "$path_segment" ]; then
    echo "test"
  else
    echo "$path_segment"
  fi
}

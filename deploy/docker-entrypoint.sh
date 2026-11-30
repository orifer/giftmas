#!/bin/sh
# Run Giftmas as PUID:PGID (default 1000:1000) and make sure it owns the data folder.
# If the container is already started as a non-root user (e.g. --user 99:100), just run the app.
set -e

if [ "$(id -u)" = "0" ]; then
  PUID="${PUID:-1000}"
  PGID="${PGID:-1000}"
  mkdir -p "$DATA_DIR"
  # Only fix ownership when needed, so restarts stay fast with many photos.
  if [ "$(stat -c '%u:%g' "$DATA_DIR")" != "$PUID:$PGID" ]; then
    chown -R "$PUID:$PGID" "$DATA_DIR"
  fi
  exec su-exec "$PUID:$PGID" "$@"
fi

exec "$@"

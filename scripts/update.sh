#!/bin/bash
# Pull the newest Giftmas image and restart the container only if it changed.
# Run it every few minutes from Unraid's "User Scripts" plugin (custom schedule: */10 * * * *).
set -euo pipefail

APP_DIR="${APP_DIR:-/mnt/user/appdata/giftmas-src}"
cd "$APP_DIR"

# Keep docker-compose.yml and this script up to date too (quiet if nothing changed).
git pull --ff-only -q || echo "git pull failed, continuing with the current files"

before=$(docker inspect --format '{{.Image}}' giftmas 2>/dev/null || echo none)
docker compose pull -q
docker compose up -d --remove-orphans
after=$(docker inspect --format '{{.Image}}' giftmas 2>/dev/null || echo none)

if [ "$before" != "$after" ]; then
  echo "$(date '+%F %T') Giftmas updated: ${before:7:12} -> ${after:7:12}"
  docker image prune -f >/dev/null
fi

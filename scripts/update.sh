#!/bin/bash
# For docker compose installs: pull the newest Giftmas image and restart only if it changed.
# Schedule it with cron, e.g. every 10 minutes:  */10 * * * * /path/to/giftmas/scripts/update.sh
set -euo pipefail

APP_DIR="${APP_DIR:-$(cd "$(dirname "$0")/.." && pwd)}"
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

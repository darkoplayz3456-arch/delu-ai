#!/bin/bash
# Swap prisma schema provider between postgres (committed default) and sqlite
# (local dev). Keeps generated client + local db file out of the repo.
#   scripts/swap-db.sh sqlite   -> local sqlite mode
#   scripts/swap-db.sh postgres -> back to the committed postgres schema
set -euo pipefail
cd "$(dirname "$0")/.."

MODE="${1:-postgres}"
SCHEMA=prisma/schema.prisma
BACKUP=prisma/schema.postgres.bak

if [ "$MODE" = "sqlite" ]; then
  if [ ! -f "$BACKUP" ]; then
    cp "$SCHEMA" "$BACKUP"
  fi
  # provider -> sqlite, strip @schema/@@schema attributes and the schemas property
  sed -e 's/provider = "postgresql"/provider = "sqlite"/' \
      -e '/schemas *= *\["delu"\]/d' \
      -e '/@@schema("delu")/d' \
      -e '/@schema("delu")/d' \
      "$BACKUP" > "$SCHEMA"
  echo "schema -> sqlite (postgres copy saved at $BACKUP)"
else
  if [ -f "$BACKUP" ]; then
    cp "$BACKUP" "$SCHEMA"
    echo "schema -> postgres (restored from backup)"
  else
    echo "already postgres (no backup found)"
  fi
fi

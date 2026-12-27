#!/usr/bin/env bash
# ============================================================================
# migrate-to-postgres.sh — ONE-COMMAND swap of the whole platform onto the
# Vercel-account Postgres store (Neon-backed, "thundercloud-db").
#
# The store's Neon project hit its free-tier quota (C53000) and is blocked
# until the quota resets (1st of the month). This script:
#   1. Verifies the Neon endpoint is actually SERVING queries (SELECT 1).
#   2. Switches prisma/schema.prisma to provider postgresql (auto-derived,
#      kept in sync with the sqlite schema — no drift possible).
#   3. Pushes the schema and migrates every row from the SQLite file.
#   4. Rewrites local .env to the (bridged) Postgres URL.
#   5. Prints the final step: redeploy the platform so Vercel serverless uses
#      DATABASE_URL (already wired on the project for all targets).
#
# Usage:  bash scripts/migrate-to-postgres.sh [--redeploy]
# ============================================================================
set -euo pipefail
cd "$(dirname "$0")/.."

BOLD='\033[1m'; GREEN='\033[32m'; YELLOW='\033[33m'; RED='\033[31m'; NC='\033[0m'
say() { echo -e "${GREEN}[pg-swap]${NC} $1"; }
warn() { echo -e "${YELLOW}[pg-swap]${NC} $1"; }
die() { echo -e "${RED}[pg-swap]${NC} $1"; exit 1; }

[ -f .env.neon ] || die ".env.neon missing — run: bun --preload ./scripts/bun-preload.ts scripts/save-neon-env.ts"
source .env.neon

LOCAL_PG="postgresql://$(python3 - <<'PY'
import re, urllib.parse
raw = open('.env.neon').read()
m = re.search(r'NEON_POOLED_URL="postgresql://([^:]+):([^@"]+)@', raw)
user, pwd = m.group(1), urllib.parse.quote(m.group(2), safe='')
print(f"{user}:{pwd}")
PY
)@127.0.0.1:5432/neondb?sslmode=disable"

# --- 1. ensure the local IPv4 bridge is running -----------------------------
if ! ss -tlnp 2>/dev/null | grep -q ":5432 "; then
  say "starting neon-proxy bridge (127.0.0.1:5432 -> $NEON_HOST via 44.218.206.133)"
  ( cd mini-services/neon-proxy \
    && NEON_HOST="$NEON_HOST" NEON_IP=44.218.206.133 nohup bun index.ts > neon-proxy.log 2>&1 & )
  sleep 2
fi

# --- 2. quota gate: the endpoint must SERVE queries -------------------------
say "checking Neon quota gate (SELECT 1 through bridge)..."
set +e
CHECK=$(timeout 30 bun -e "
const { Client } = require('pg');
const c = new Client({ connectionString: process.env.PG_URL, ssl: false, connectionTimeoutMillis: 12000, query_timeout: 8000 });
try { await c.query('SELECT 1'); console.log('SERVING'); await c.end(); }
catch (e) { console.log('BLOCKED: ' + (e.message||'').slice(0,120)); process.exitCode = 3; }
" PG_URL="$LOCAL_PG" 2>/dev/null || echo "BLOCKED: connection failed/timed out")
set -e
if [[ "$CHECK" != "SERVING" ]]; then
  die "Neon is still quota-blocked: $CHECK
      The quota resets on the 1st of the month UTC. Re-run this script then."
fi
say "Neon is SERVING queries — proceeding with the swap."

# --- 3. flip the Prisma provider --------------------------------------------
cp -n prisma/schema.prisma prisma/schema.sqlite.bak 2>/dev/null || true
if ! grep -q 'provider  = "postgresql"' prisma/schema.prisma; then
  say "switching schema provider sqlite -> postgresql"
  bun -e "
const fs=require('fs');
let s=fs.readFileSync('prisma/schema.prisma','utf8');
s=s.replace(/provider = \"sqlite\"/, 'provider  = \"postgresql\"\n  directUrl = env(\"DIRECT_URL\")');
fs.writeFileSync('prisma/schema.prisma', s);
"
fi

# --- 4. push schema + migrate data ------------------------------------------
export DATABASE_URL="$LOCAL_PG"
export DIRECT_URL="$LOCAL_PG"
say "generating postgres client + pushing schema..."
bun run db:generate >/dev/null
bun run db:push --accept-data-loss 2>&1 | tail -3

say "migrating data (SQLite -> Postgres)..."
PG_URL="$LOCAL_PG" bun scripts/migrate-sqlite-to-pg.ts

# --- 5. local .env -> postgres ------------------------------------------------
say "writing local .env (bridged postgres URL)"
printf 'DATABASE_URL=%s\nDIRECT_URL=%s\n' "$LOCAL_PG" "$LOCAL_PG" > .env

say "DONE. The platform now runs on Postgres locally."
echo
echo -e "${BOLD}Final step — ship it:${NC}"
echo "  1. bun run lint && restart the dev server (bun run dev)"
echo "  2. Redeploy the platform so Vercel uses DATABASE_URL:"
echo "     bunx vercel deploy --prod --yes   (project: android-agent)"
echo "     Vercel serverless connects to Neon directly — no bridge needed there."
if [[ "${1:-}" == "--redeploy" ]]; then
  say "redeploying platform to Vercel..."
  bunx vercel deploy --prod --yes --token="$VERCEL_TOKEN" || warn "redeploy failed — run it manually"
fi

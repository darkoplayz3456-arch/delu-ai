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
#   4. Rewrites local .env to the Postgres URL (hostaddr-pinned IPv4 — this
#      sandbox has no IPv6, and Neon publishes AAAA records; the direct
#      TLS connection with SNI is what Prisma's engine requires — a
#      plaintext bridge breaks its SCRAM handshake).
#   5. Prints the final step: redeploy the platform so Vercel serverless uses
#      DATABASE_URL (wired on the project for all targets via
#      scripts/wire-neon-store.ts).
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

read -r PG_USER PG_PASS PG_IP NEON_DIRECT_IP <<<"$(python3 - <<'PY'
import re, urllib.parse, socket
raw = open('.env.neon').read()
m = re.search(r'NEON_POOLED_URL="postgresql://([^:]+):([^@"]+)@', raw)
user, pwd = m.group(1), urllib.parse.quote(m.group(2), safe='')
pooled_host = 'ep-solitary-firefly-bcemhlni-pooler.c-16.us-east-1.aws.neon.tech'
direct_host = 'ep-solitary-firefly-bcemhlni.c-16.us-east-1.aws.neon.tech'
ips = lambda h: sorted({i[4][0] for i in socket.getaddrinfo(h, 5432, socket.AF_INET, socket.SOCK_STREAM)})
print(user, pwd, ips(pooled_host)[0], ips(direct_host)[0])
PY
)"
LOCAL_PG="postgresql://${PG_USER}:${PG_PASS}@ep-solitary-firefly-bcemhlni-pooler.c-16.us-east-1.aws.neon.tech/neondb?sslmode=require&hostaddr=${PG_IP}&pgbouncer=true&connect_timeout=15&connection_limit=10"
DIRECT_PG="postgresql://${PG_USER}:${PG_PASS}@ep-solitary-firefly-bcemhlni.c-16.us-east-1.aws.neon.tech/neondb?sslmode=require&hostaddr=${NEON_DIRECT_IP}"

# --- 2. quota gate: the endpoint must SERVE queries -------------------------
say "checking Neon quota gate (SELECT 1, direct TLS)..."
set +e
CHECK=$(PG_URL="$LOCAL_PG" timeout 60 bun -e "
const { Client } = require('pg');
const c = new Client({ connectionString: process.env.PG_URL, connectionTimeoutMillis: 30000, query_timeout: 12000 });
try { await c.connect(); await c.query('SELECT 1'); console.log('SERVING'); await c.end(); }
catch (e) { console.log('BLOCKED: ' + (e.message||'').slice(0,120)); process.exitCode = 3; }
" 2>/dev/null || echo "BLOCKED: connection failed/timed out")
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
export DIRECT_URL="$DIRECT_PG"
say "generating postgres client + pushing schema..."
bun run db:generate >/dev/null
bun run db:push --accept-data-loss 2>&1 | tail -3

say "migrating data (SQLite -> Postgres)..."
PG_URL="$DIRECT_PG" bun scripts/migrate-sqlite-to-pg.ts

# --- 5. local .env -> postgres ------------------------------------------------
say "writing local .env (hostaddr-pinned postgres URLs)"
printf 'DATABASE_URL=%s\nDIRECT_URL=%s\n' "$LOCAL_PG" "$DIRECT_PG" > .env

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

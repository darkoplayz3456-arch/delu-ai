/**
 * prepare-pg-schema.mjs — build-time Prisma provider switch.
 *
 * The datasource now AUTO-DERIVES from the runtime DATABASE_URL so the same
 * schema file serves both worlds (no drift possible):
 *   - DATABASE_URL is postgresql://  → postgresql provider (+ directUrl for
 *     the unpooled Neon endpoint when the platform injects it). This is the
 *     ACTIVE state since the 2027-01-01 quota-reset swap (thundercloud-db).
 *   - anything else (file: / unset)  → sqlite provider (local dev fallback).
 *
 * Run before `prisma generate` / `prisma db push` in the build.
 */
import { readFileSync, writeFileSync } from 'node:fs';

function readEnvFileUrl() {
  try {
    for (const line of readFileSync('.env', 'utf8').split('\n')) {
      if (line.startsWith('DATABASE_URL=')) {
        return line.slice('DATABASE_URL='.length).trim().replace(/^"|"$/g, '');
      }
    }
  } catch { /* no .env */ }
  return '';
}

// Runtime URL wins; fall back to .env (local dev where a stale shell
// DATABASE_URL=file:... may shadow the real Postgres URL).
const rawUrl = (process.env.DATABASE_URL ?? '').trim();
const envFileUrl = readEnvFileUrl();
const url = (rawUrl.startsWith('postgres://') || rawUrl.startsWith('postgresql://') ? rawUrl : envFileUrl).trim();
const isPg = url.startsWith('postgres://') || url.startsWith('postgresql://');

const PG_DATASOURCE = `datasource db {
  provider  = "postgresql"
  directUrl = env("DIRECT_URL")
  url       = env("DATABASE_URL")
}`;

const SQLITE_DATASOURCE = `datasource db {
  provider = "sqlite"
  url      = env("DATABASE_URL")
}`;

let schema = readFileSync('prisma/schema.prisma', 'utf8');

if (isPg) {
  if (/provider\s*=\s*"postgresql"/.test(schema)) {
    console.log('[prepare-pg-schema] postgresql datasource already set');
    process.exit(0);
  }
  schema = schema.replace(/datasource db \{[\s\S]*?\n\}/, PG_DATASOURCE);
  writeFileSync('prisma/schema.prisma', schema);
  console.log('[prepare-pg-schema] switched datasource to postgresql (DATABASE_URL is postgres)');
  process.exit(0);
}

// Non-postgres runtime (local dev / legacy serverless) → sqlite.
if (/provider\s*=\s*"postgresql"/.test(schema)) {
  schema = schema.replace(/datasource db \{[\s\S]*?\n\}/, SQLITE_DATASOURCE);
  writeFileSync('prisma/schema.prisma', schema);
  console.log('[prepare-pg-schema] restored sqlite datasource (DATABASE_URL is not postgres)');
} else {
  console.log('[prepare-pg-schema] sqlite datasource active');
}

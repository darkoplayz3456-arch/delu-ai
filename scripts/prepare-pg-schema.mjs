/**
 * prepare-pg-schema.mjs — build-time Prisma provider switch.
 *
 * Local dev keeps the SQLite schema. When the build runs on Vercel (where
 * DATABASE_URL points at the account's Vercel Postgres store), this swaps
 * prisma/schema.prisma to the postgresql provider (+ directUrl for the
 * unpooled Neon endpoint) BEFORE `prisma generate` / `prisma db push` run.
 * No schema copy exists, so drift between the two providers is impossible.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const url = (process.env.DATABASE_URL ?? '').trim();
const isPg = url.startsWith('postgres://') || url.startsWith('postgresql://');

let schema = readFileSync('prisma/schema.prisma', 'utf8');

// SQLite + dbsync (GitHub snapshot) is the ACTIVE runtime provider. The
// Postgres switch is gated behind PREPARE_PG=1 — the Neon free quota is
// exhausted, and a dead DB must never become the build datasource again.
if (!process.env.PREPARE_PG) {
  if (/provider\s*=\s*"postgresql"/.test(schema)) {
    schema = schema.replace(/datasource db {[\s\S]*?\n}/, `datasource db {
  provider = "sqlite"
  url      = env("DATABASE_URL")
}`);
    writeFileSync('prisma/schema.prisma', schema);
    console.log('[prepare-pg-schema] forced sqlite datasource (PREPARE_PG not set)');
  } else {
    console.log('[prepare-pg-schema] sqlite datasource active (PREPARE_PG not set)');
  }
  process.exit(0);
}

if (!isPg) {
  // Restore the sqlite schema if a previous build left postgres behind
  // (only matters when building locally after a postgres build).
  if (/provider\s*=\s*"postgresql"/.test(schema)) {
    schema = schema.replace(/datasource db \{[\s\S]*?\n\}/, `datasource db {
  provider = "sqlite"
  url      = env("DATABASE_URL")
}`);
    writeFileSync('prisma/schema.prisma', schema);
    console.log('[prepare-pg-schema] restored sqlite datasource');
  }
  process.exit(0);
}

if (/provider\s*=\s*"postgresql"/.test(schema)) {
  console.log('[prepare-pg-schema] postgresql datasource already set');
  process.exit(0);
}

schema = schema.replace(
  /provider\s*=\s*"sqlite"/,
  'provider  = "postgresql"',
);
if (!/directUrl/.test(schema)) {
  // Prisma schema env() does not support ?? chaining — only pin the direct
  // (unpooled) endpoint when the build actually has it (store-injected).
  if (process.env.POSTGRES_URL_NON_POOLING) {
    schema = schema.replace(
      /url\s*=\s*env\("DATABASE_URL"\)/,
      `url       = env("DATABASE_URL")
  directUrl = env("POSTGRES_URL_NON_POOLING")`,
    );
  }
}
writeFileSync('prisma/schema.prisma', schema);
console.log('[prepare-pg-schema] switched datasource to postgresql (directUrl wired)');

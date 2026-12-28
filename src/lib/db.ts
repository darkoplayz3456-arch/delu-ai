import { PrismaClient } from '@prisma/client'
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'fs'
import path from 'path'
import { downloadDbTo, isServerless, startDbSync, maybeRefresh, flushDbNow as flushDbRaw, forceRefreshDb as forceRefreshRaw, patchSchemaAtBoot } from './dbsync'

/**
 * Database + shared writable data root.
 *
 * Production: a REAL Postgres database (the account's Vercel Postgres store,
 * injected as DATABASE_URL). The schema is pushed at build time and the
 * one-time data seed runs in scripts/pg-bootstrap.mjs during the build —
 * no snapshot hacks, no /tmp, no sync loops.
 *
 * Local dev / sandbox: everything lives under <project>/db — DATABASE_URL is a
 * plain sqlite file (db/custom.db). No external service, no manual setup:
 * `bun run db:push` and go.
 *
 * Legacy serverless (no postgres injected): the only writable dir is /tmp, so
 * on cold start we seed the bundled repo snapshot db/custom.db into
 * DELU_DATA_DIR (=/tmp/delu-data) if it is not already there, then pull the
 * LATEST durable snapshot (encrypted) before the first query, and start the
 * write-behind sync loop that flushes changes back.
 */
export const DATA_ROOT = process.env.DELU_DATA_DIR || path.join(process.cwd(), 'db')

function readEnvFileUrl(): string | undefined {
  try {
    const raw = readFileSync(path.join(process.cwd(), '.env'), 'utf8')
    for (const line of raw.split('\n')) {
      if (line.startsWith('DATABASE_URL=')) {
        return line.slice('DATABASE_URL='.length).trim().replace(/^"|"$/g, '')
      }
    }
  } catch {
    /* no .env — fine */
  }
  return undefined
}

/**
 * On serverless, seed the bundled sqlite snapshot into the writable data dir
 * and return its file: URL. Returns undefined when not applicable (local dev
 * resolves DATABASE_URL from .env like always).
 */
function resolveServerlessSqlite(): string | undefined {
  if (!isServerless()) return undefined

  const dataDir = DATA_ROOT
  const target = path.join(dataDir, 'custom.db')
  try {
    mkdirSync(dataDir, { recursive: true })
    if (!existsSync(target)) {
      // Bundled snapshot travels inside the serverless bundle (see
      // outputFileTracingIncludes in next.config). Try the traced path first,
      // then cwd-relative fallbacks.
      const candidates = [
        path.join(process.cwd(), 'db', 'custom.db'),
        path.join(process.cwd(), '..', 'db', 'custom.db'),
        path.join(process.cwd(), '..', '..', 'db', 'custom.db'),
      ]
      const bundled = candidates.find((c) => existsSync(c))
      if (bundled) copyFileSync(bundled, target)
    }
    return `file:${target}`
  } catch {
    return undefined
  }
}

function resolveDatabaseUrl(): string {
  // Real Postgres (the account's Vercel Postgres store) wins over EVERYTHING:
  // no snapshot seeding, no blob/github sync — this IS the durable database.
  const envUrl = (process.env.DATABASE_URL ?? '').trim();
  if (envUrl.startsWith('postgres://') || envUrl.startsWith('postgresql://')) {
    return envUrl;
  }

  // Serverless without postgres: writable seeded sqlite copy wins (never touches Neon).
  const serverless = resolveServerlessSqlite();
  if (serverless) return serverless;

  // Local: prefer the sqlite file URL from .env (db/custom.db).
  const fromFile = readEnvFileUrl();
  if (fromFile && fromFile.startsWith('file:')) return fromFile;

  // Shell env last (explicit override).
  return process.env.DATABASE_URL ?? '';
}

const rawClient = new PrismaClient({
  datasourceUrl: resolveDatabaseUrl(),
  log: process.env.DELU_QUIET_DB ? ['error'] : ['query'],
})

// SQLite lock safety: parallel request handlers on one instance share this
// single connection — give contending writes a real busy timeout instead of
// failing instantly with SQLITE_BUSY (that race left assistant messages empty).
rawClient.$queryRawUnsafe('PRAGMA busy_timeout = 8000').catch(() => {})

// ---------------------------------------------------------------------------
// Serverless boot: pull the latest durable snapshot BEFORE the first query,
// then start the write-behind flush loop. The `db` export is a thin proxy so
// every method/model call awaits boot transparently — call sites keep using
// `db.user.findUnique(...)` with zero refactor.
// ---------------------------------------------------------------------------
let bootPromise: Promise<void> | null = null
let syncedLocalPath = ''

function boot(): Promise<void> {
  if (!bootPromise) {
    bootPromise = (async () => {
      if (isServerless()) {
        const url = resolveDatabaseUrl() ?? ''
        const localPath = url.startsWith('file:') ? url.slice(5) : ''
        if (localPath) {
          syncedLocalPath = localPath
          const r = await downloadDbTo(localPath).catch(() => 'error' as const)
          if (process.env.DELU_DEBUG_DB) console.log('[dbsync] boot download:', r)
          // SELF-HEALING SCHEMA: the downloaded snapshot may predate the last
          // `prisma db push`. Apply additive migrations BEFORE the first query
          // so a schema release can never brick writes on any instance.
          const patched = await patchSchemaAtBoot(rawClient).catch(() => false)
          if (patched) {
            // Persist the migrated schema immediately so sibling instances and
            // the next boot download the NEW schema, not the stale one.
            await flushDbRaw(rawClient, localPath).catch(() => {})
          }
          startDbSync(rawClient, localPath, r === 'empty')
        }
      }
    })()
  }
  return bootPromise
}

/** Boot + opportunistic convergence with the durable snapshot (debounced). */
function touch(): Promise<void> {
  void boot()
  if (syncedLocalPath) maybeRefresh(rawClient, syncedLocalPath)
  return bootPromise ?? Promise.resolve()
}

/**
 * Flushes the local DB to the durable blob store immediately (serverless only;
 * no-op on local dev where the file IS the database). Call right after
 * creating rows other instances may query within seconds (new conversations).
 */
export async function flushDbNow(): Promise<void> {
  if (syncedLocalPath) await flushDbRaw(rawClient, syncedLocalPath).catch(() => {})
}

/**
 * Force-merges the latest remote snapshot into this instance's DB NOW,
 * bypassing the debounce (serverless only; no-op locally).
 */
export async function forceRefreshDb(): Promise<void> {
  if (syncedLocalPath) await forceRefreshRaw(rawClient, syncedLocalPath)
}

function wrapAwaitingBoot<T>(value: T): unknown {
  if (typeof value === 'function') {
    const fn = value as unknown as (...args: unknown[]) => unknown
    return (...args: unknown[]) => touch().then(() => fn.apply(rawClient, args))
  }
  if (value !== null && typeof value === 'object') {
    return new Proxy(value as object, {
      get(obj, prop) {
        const inner = Reflect.get(obj, prop) as unknown
        if (typeof inner === 'function') {
          const fn = inner as unknown as (...args: unknown[]) => unknown
          return (...args: unknown[]) => touch().then(() => fn.apply(obj, args))
        }
        return inner === undefined ? undefined : wrapAwaitingBoot(inner)
      },
    })
  }
  return value
}

export const db: PrismaClient = new Proxy(rawClient, {
  get(_target, prop) {
    if (prop === 'then') return undefined // never a thenable
    const value = Reflect.get(rawClient as object, prop) as unknown
    if (value === undefined) return undefined
    return wrapAwaitingBoot(value)
  },
}) as PrismaClient

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db

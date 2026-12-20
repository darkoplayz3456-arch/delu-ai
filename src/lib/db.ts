import { PrismaClient } from '@prisma/client'
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'fs'
import path from 'path'

/**
 * Database + shared writable data root.
 *
 * Local dev / sandbox: everything lives under <project>/db — DATABASE_URL is a
 * plain sqlite file (db/custom.db). No Neon, no external service, no manual
 * setup: `bun run db:push` and go.
 *
 * Serverless (Vercel): the only writable dir is /tmp, so on cold start we seed
 * the bundled repo snapshot db/custom.db into DELU_DATA_DIR (=/tmp/delu-data)
 * if it is not already there, and point Prisma at that writable copy. Warm
 * instances keep their data; the repo-committed snapshot is the durable
 * baseline that every deployment starts from.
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
  if (!process.env.DELU_DATA_DIR && !process.env.VERCEL) return undefined;

  const dataDir = DATA_ROOT;
  const target = path.join(dataDir, 'custom.db');
  try {
    mkdirSync(dataDir, { recursive: true });
    if (!existsSync(target)) {
      // Bundled snapshot travels inside the serverless bundle (see
      // outputFileTracingIncludes in next.config). Try the traced path first,
      // then cwd-relative fallbacks.
      const candidates = [
        path.join(process.cwd(), 'db', 'custom.db'),
        path.join(process.cwd(), '..', 'db', 'custom.db'),
        path.join(process.cwd(), '..', '..', 'db', 'custom.db'),
      ];
      const bundled = candidates.find((c) => existsSync(c));
      if (bundled) copyFileSync(bundled, target);
    }
    return `file:${target}`;
  } catch {
    return undefined;
  }
}

function resolveDatabaseUrl(): string {
  // Serverless: writable seeded sqlite copy wins (never touches Neon).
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

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

export const db: PrismaClient = globalForPrisma.prisma ?? rawClient

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db

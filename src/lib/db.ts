import { PrismaClient } from '@prisma/client'
import { readFileSync } from 'fs'
import path from 'path'

/**
 * Shared writable data root for FILES (uploads, sandbox workspace, dev servers).
 * - Sandbox/dev: <project>/db
 * - Serverless (Vercel): DELU_DATA_DIR=/tmp/delu-data — the only writable dir.
 *
 * The DATABASE itself lives in Neon Postgres so every deployment shares the
 * same data. The sandbox environment injects a legacy sqlite DATABASE_URL
 * (file:...) into every process — because the Prisma client is generated for
 * postgres, we resolve a postgres:// URL with priority: shell env first, then
 * the project .env file. This keeps both the Vercel deployment and the local
 * sandbox preview pointed at the same shared database.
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

function resolveDatabaseUrl(): string {
  const shell = process.env.DATABASE_URL ?? ''
  if (shell.startsWith('postgres://') || shell.startsWith('postgresql://')) return shell
  const fromFile = readEnvFileUrl()
  if (fromFile && (fromFile.startsWith('postgres://') || fromFile.startsWith('postgresql://'))) {
    return fromFile
  }
  // last resort — let Prisma resolve from env (will raise a clear error)
  return shell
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

import { PrismaClient } from '@prisma/client'
import path from 'path'

/**
 * Shared writable data root for FILES (uploads, sandbox workspace, dev servers).
 * - Sandbox/dev: <project>/db
 * - Serverless (Vercel): DELU_DATA_DIR=/tmp/delu-data — the only writable dir.
 *
 * The DATABASE itself lives in Neon Postgres (DATABASE_URL) so every
 * serverless instance shares the same data. The legacy SQLite bootstrap was
 * removed when the app moved to Postgres.
 */
export const DATA_ROOT = process.env.DELU_DATA_DIR || path.join(process.cwd(), 'db')

const rawClient = new PrismaClient({
  log: process.env.DELU_QUIET_DB ? ['error'] : ['query'],
})

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

export const db: PrismaClient = globalForPrisma.prisma ?? rawClient

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db

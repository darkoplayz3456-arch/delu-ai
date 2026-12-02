import { PrismaClient } from '@prisma/client'
import { copyFile, mkdir, stat } from 'fs/promises'
import path from 'path'

/**
 * Shared writable data root.
 * - Sandbox/dev: <project>/db (as always).
 * - Serverless (Vercel): the filesystem is read-only except /tmp, so all
 *   mutable state (SQLite DB, uploads, sandbox workspace) lives under
 *   DELU_DATA_DIR (set to /tmp/delu-data in the deployment env).
 */
export const DATA_ROOT = process.env.DELU_DATA_DIR || path.join(process.cwd(), 'db')

/** Template DB shipped with the bundle — copied to the data root on cold start. */
const TEMPLATE_DB = path.join(process.cwd(), 'db', 'custom.db')

const serverless = Boolean(process.env.DELU_DATA_DIR)
const datasourceUrl = serverless ? `file:${path.join(DATA_ROOT, 'custom.db')}` : undefined

async function bootstrapDataDir(): Promise<void> {
  await mkdir(DATA_ROOT, { recursive: true })
  if (!serverless) return
  const target = path.join(DATA_ROOT, 'custom.db')
  try {
    const st = await stat(target)
    if (st.size > 0) return
  } catch {
    /* not there yet — copy template */
  }
  try {
    await copyFile(TEMPLATE_DB, target)
  } catch {
    /* no template — Prisma creates a fresh file; schema comes from the engine */
  }
}

const rawClient = new PrismaClient({
  log: serverless ? ['error'] : ['query'],
  ...(datasourceUrl ? { datasources: { db: { url: datasourceUrl } } } : {}),
})

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
  deluBoot: Promise<void> | undefined
}

const boot: Promise<void> = (async () => {
  try {
    await bootstrapDataDir()
    await rawClient.$queryRaw`SELECT 1`
  } catch {
    /* DB is still usable for non-serverless; serverless errors surface per-query */
  }
})()

/** Gates every call until the data dir + template DB are ready (no-op locally). */
function gateDelegate<T extends object>(delegate: T): T {
  return new Proxy(delegate, {
    get(t, prop, recv) {
      const val = Reflect.get(t, prop, recv)
      if (typeof val !== 'function') return val
      return (...args: unknown[]) => boot.then(() => (val as (...a: unknown[]) => unknown).apply(t, args))
    },
  })
}

function wrapClient(client: PrismaClient): PrismaClient {
  if (!serverless) return client
  return new Proxy(client, {
    get(t, prop, recv) {
      if (prop === 'then') return undefined // keep the proxy non-thenable
      const val = Reflect.get(t, prop, recv)
      if (typeof val === 'function') {
        return (...args: unknown[]) => boot.then(() => (val as (...a: unknown[]) => unknown).apply(t, args))
      }
      if (val && typeof val === 'object') return gateDelegate(val as object)
      return val
    },
  }) as PrismaClient
}

export const db: PrismaClient = globalForPrisma.prisma ?? wrapClient(rawClient)

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db

/** Await before touching the DB directly (used by boot-sensitive flows). */
export function dbReady(): Promise<void> {
  return boot
}

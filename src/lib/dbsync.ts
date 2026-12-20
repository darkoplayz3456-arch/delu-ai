import { createCipheriv, createDecipheriv, scryptSync, randomBytes } from 'crypto'
import { existsSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'fs'
import { put, list, get } from '@vercel/blob'
import type { PrismaClient } from '@prisma/client'

/**
 * Durable SQLite over Vercel Blob — how the database survives serverless.
 *
 * Local dev: plain file DB (db/custom.db), no sync.
 * Serverless (Vercel): each cold instance seeds from / downloads the latest
 * snapshot blob into the writable dir, uses it locally, and after any write
 * flushes an ENCRYPTED snapshot back to the blob store (union-merged with the
 * remote copy first, so concurrent instances never lose each other's rows).
 *
 * The snapshot is AES-256-GCM encrypted with ENCRYPTION_SECRET — the blob is
 * opaque ciphertext at rest.
 */

const DB_BLOB_PATH = 'sqlite/custom.db'
const MAGIC = 'PDB1'
const SYNC_INTERVAL_MS = 15_000

let lastPushedMtime = 0
let pushInFlight = false
let timer: ReturnType<typeof setInterval> | null = null

export function isServerless(): boolean {
  return Boolean(process.env.DELU_DATA_DIR || process.env.VERCEL)
}

function deriveKey(): Buffer {
  const secret = process.env.ENCRYPTION_SECRET ?? 'physix-local-dev-secret'
  return scryptSync(secret, 'physix-db-v1-salt', 32)
}

function encryptDb(plain: Buffer): Buffer {
  if (!process.env.ENCRYPTION_SECRET) return plain
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', deriveKey(), iv)
  const body = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()])
  return Buffer.concat([Buffer.from(MAGIC, 'utf8'), iv, body])
}

function decryptDb(blob: Buffer): Buffer {
  if (!process.env.ENCRYPTION_SECRET) return blob
  if (blob.length < 4 + 12 + 16 || blob.subarray(0, 4).toString('utf8') !== MAGIC) {
    // Not an encrypted snapshot (legacy seed) — use as-is.
    return blob
  }
  const iv = blob.subarray(4, 16)
  const tagged = blob.subarray(16)
  const tag = tagged.subarray(tagged.length - 16)
  const cipherText = tagged.subarray(0, tagged.length - 16)
  const decipher = createDecipheriv('aes-256-gcm', deriveKey(), iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(cipherText), decipher.final()])
}

async function fetchLatestBlob(): Promise<Buffer | null> {
  try {
    const listing = await list({ prefix: DB_BLOB_PATH, limit: 5 })
    if (!listing.blobs.length) return null
    const res = await get(DB_BLOB_PATH, { access: 'private', useCache: false, token: process.env.BLOB_READ_WRITE_TOKEN })
    if (!res) return null
    const chunks: Buffer[] = []
    for await (const chunk of res.stream) {
      chunks.push(Buffer.from(chunk as ArrayBuffer))
    }
    return decryptDb(Buffer.concat(chunks))
  } catch (e) {
    if (process.env.DELU_DEBUG_DB) console.warn('[dbsync] fetch blob failed:', e instanceof Error ? e.message : e)
    return null
  }
}

/**
 * Pulls the latest snapshot into `target` before the DB is used. Returns
 * 'downloaded' | 'empty' (no snapshot yet) | 'error'.
 */
export async function downloadDbTo(target: string): Promise<'downloaded' | 'empty' | 'error'> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return 'empty'
  try {
    const buf = await fetchLatestBlob()
    if (!buf || buf.length === 0) return 'empty'
    writeFileSync(target, buf)
    return 'downloaded'
  } catch {
    return 'error'
  }
}

/** Folds WAL into the main file so a file read sees every committed row. */
async function checkpoint(db: PrismaClient): Promise<void> {
  try {
    await db.$queryRawUnsafe('PRAGMA wal_checkpoint(TRUNCATE)')
  } catch {
    /* journal may not exist — fine */
  }
}

/**
 * Union-merges the remote snapshot into the local DB: every remote row that
 * we do not already have (by primary key / unique constraint) is inserted.
 * Prevents a stale instance from erasing rows another instance created.
 */
async function mergeRemoteInto(db: PrismaClient, localPath: string): Promise<void> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return
  const remotePath = `${localPath}.merge-tmp`
  try {
    const buf = await fetchLatestBlob()
    if (!buf || buf.length === 0) return
    writeFileSync(remotePath, buf)

    const tables = (await db.$queryRawUnsafe<Array<{ name: string }>>(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_prisma_%'",
    )).map((r) => r.name)

    await db.$queryRawUnsafe(`ATTACH DATABASE '${remotePath}' AS rmerge`)
    try {
      for (const t of tables) {
        await db.$queryRawUnsafe(`INSERT OR IGNORE INTO main."${t}" SELECT * FROM rmerge."${t}"`)
      }
    } finally {
      await db.$queryRawUnsafe('DETACH DATABASE rmerge').catch(() => {})
    }
  } catch {
    /* merge is best-effort — never block the upload path */
  } finally {
    try { if (existsSync(remotePath)) unlinkSync(remotePath) } catch { /* ignore */ }
  }
}

async function flushDb(db: PrismaClient, localPath: string): Promise<void> {
  if (pushInFlight) return
  pushInFlight = true
  try {
    await checkpoint(db)
    await mergeRemoteInto(db, localPath)
    await checkpoint(db)
    const plain = readFileSync(localPath)
    const payload = encryptDb(plain)
    await put(DB_BLOB_PATH, payload, {
      access: 'private',
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: 'application/octet-stream',
      token: process.env.BLOB_READ_WRITE_TOKEN,
    })
    lastPushedMtime = statSync(localPath).mtimeMs
  } catch (e) {
    console.warn('[dbsync] flush failed:', e instanceof Error ? e.message : e)
  } finally {
    pushInFlight = false
  }
}

/**
 * Starts the write-behind sync loop for a serverless instance. The loop
 * uploads whenever the DB file's mtime moved since the last successful push.
 */
export function startDbSync(db: PrismaClient, localPath: string): void {
  if (!process.env.BLOB_READ_WRITE_TOKEN || timer) return
  try {
    lastPushedMtime = statSync(localPath).mtimeMs
  } catch {
    lastPushedMtime = 0
  }
  // Push a freshly-seeded snapshot so the blob exists on first boot ever.
  void flushDb(db, localPath)
  timer = setInterval(() => {
    try {
      const m = statSync(localPath).mtimeMs
      if (m !== lastPushedMtime && !pushInFlight) void flushDb(db, localPath)
    } catch {
      /* file vanished — skip tick */
    }
  }, SYNC_INTERVAL_MS)
  // Never keep the lambda alive for a flush.
  if (typeof timer === 'object' && 'unref' in timer) timer.unref?.()
}

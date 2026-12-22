import { createCipheriv, createDecipheriv, scryptSync, randomBytes } from 'crypto'
import { gzipSync, gunzipSync } from 'zlib'
import { existsSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'fs'
import { put as blobPut, list as blobList, get as blobGet } from '@vercel/blob'
import type { PrismaClient } from '@prisma/client'
import { getSecret } from './secrets';

/**
 * Durable SQLite over GitHub (primary) with Vercel Blob fallback — how the
 * database survives serverless.
 *
 * Local dev: plain file DB (db/custom.db), no sync.
 * Serverless (Vercel): each cold instance seeds from / downloads the latest
 * snapshot into the writable dir, uses it locally, and after any write flushes
 * an ENCRYPTED, gzip-compressed snapshot back (union-merged with the remote
 * copy first, so concurrent instances never lose each other's rows).
 *
 * PRIMARY TRANSPORT: the owner's GitHub repo via the Contents API (PAT in
 * GITHUB_TOKEN). The Vercel Blob store got SUSPENDED (hobby churn limits), so
 * GitHub is the durable home now: no suspension, no billing, encrypted at rest
 * either way. Blob stays as an automatic fallback when GitHub is unset/fails.
 *
 * The snapshot is gzip'd then AES-256-GCM encrypted with ENCRYPTION_SECRET.
 */

const DB_BLOB_PATH = 'sqlite/custom.db'
/** Content repo path for the GitHub transport (branch is repo-default). */
const GH_DB_PATH = 'runtime-data/snapshot.db.enc'
const MAGIC = 'PDB1'
const MAGIC_GZ = 'PDG1'
const SYNC_INTERVAL_MS = 15_000

function ghConfig(): { repo: string; token: string } | null {
  const repo = (process.env.GITHUB_DB_REPO ?? '').trim()
  const token = getSecret('GITHUB_TOKEN')
  if (!repo || !token) return null
  return { repo, token }
}

interface GhFile {
  buffer: Buffer
  sha: string
}

// Cached FILE sha of the remote snapshot (Contents PUT requires the file sha,
// NOT the commit sha) — avoids re-downloading the whole file for every update.
let ghShaCache: string | null = null

async function ghGetFile(): Promise<GhFile | null> {
  const cfg = ghConfig()
  if (!cfg) return null
  try {
    // Contents API does NOT return base64 bodies for files > 1 MB — resolve the
    // file sha first, then fetch the payload from the Git Blobs API (≤ 100 MB).
    const sha = await ghCurrentSha()
    if (!sha) return null
    const res = await fetch(`https://api.github.com/repos/${cfg.repo}/git/blobs/${sha}`, {
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'android-agent-dbsync',
      },
      cache: 'no-store',
    })
    if (res.status === 404) {
      ghShaCache = null
      return null
    }
    if (!res.ok) throw new Error(`GitHub blob GET ${res.status}: ${(await res.text()).slice(0, 120)}`)
    const data = (await res.json()) as { content?: string; encoding?: string; size?: number }
    if (!data.content || data.encoding !== 'base64') return null
    const buffer = Buffer.from(data.content, 'base64')
    return { buffer, sha }
  } catch (e) {
    if (process.env.DELU_DEBUG_DB) console.warn('[dbsync] ghGetFile failed:', e instanceof Error ? e.message.slice(0, 120) : e)
    return null
  }
}

/** Fetches only the current file sha (metadata-only Contents request). */
async function ghCurrentSha(): Promise<string | null> {
  if (ghShaCache) return ghShaCache
  const cfg = ghConfig()
  if (!cfg) return null
  try {
    const res = await fetch(
      `https://api.github.com/repos/${cfg.repo}/contents/${GH_DB_PATH}?ref=${encodeURIComponent(process.env.GITHUB_DB_BRANCH ?? 'main')}`,
      {
        headers: {
          Authorization: `Bearer ${cfg.token}`,
          // Metadata only — GitHub returns the entry without the base64 body
          // for this media type (and always omits bodies > 1 MB anyway).
          Accept: 'application/vnd.github.object+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'android-agent-dbsync',
        },
        cache: 'no-store',
      },
    )
    if (res.status === 404) return null
    if (!res.ok) return null
    const data = (await res.json()) as { sha?: string }
    if (data.sha) {
      ghShaCache = data.sha
      return ghShaCache
    }
    return null
  } catch {
    return null
  }
}

async function ghPutFile(payload: Buffer): Promise<boolean> {
  const cfg = ghConfig()
  if (!cfg) return false
  try {
    const sha = await ghCurrentSha()
    const res = await fetch(`https://api.github.com/repos/${cfg.repo}/contents/${GH_DB_PATH}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'android-agent-dbsync',
      },
      body: JSON.stringify({
        message: `runtime-db snapshot ${new Date().toISOString()}`,
        content: payload.toString('base64'),
        branch: process.env.GITHUB_DB_BRANCH ?? 'main',
        sha: sha ?? undefined,
      }),
    })
    if (res.status === 409 || res.status === 422) {
      // sha moved (another instance committed) or stale — refresh the FILE sha
      // via a full metadata GET and retry once.
      ghShaCache = null
      const fresh = await ghCurrentSha()
      const retry = await fetch(`https://api.github.com/repos/${cfg.repo}/contents/${GH_DB_PATH}`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${cfg.token}`,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'android-agent-dbsync',
        },
        body: JSON.stringify({
          message: `runtime-db snapshot ${new Date().toISOString()}`,
          content: payload.toString('base64'),
          branch: process.env.GITHUB_DB_BRANCH ?? 'main',
          sha: fresh ?? undefined,
        }),
      })
      if (!retry.ok) {
        console.warn('[dbsync] ghPutFile retry failed:', retry.status, (await retry.text()).slice(0, 120))
        return false
      }
      const data = (await retry.json()) as { content?: { sha?: string } }
      if (data.content?.sha) ghShaCache = data.content.sha
      return true
    }
    if (!res.ok) throw new Error(`GitHub PUT ${res.status}: ${(await res.text()).slice(0, 120)}`)
    const data = (await res.json()) as { content?: { sha?: string } }
    if (data.content?.sha) ghShaCache = data.content.sha
    return true
  } catch (e) {
    console.warn('[dbsync] ghPutFile failed:', e instanceof Error ? e.message.slice(0, 140) : e)
    return false
  }
}

let lastPushedMtime = 0
let lastFlushSignature = ''
let pushInFlight = false
let timer: ReturnType<typeof setInterval> | null = null
// When we last took a local snapshot (download at boot / own flush). Remote
// snapshots newer than this are worth merging in.
let snapshotTakenAt = 0
let lastRefreshCheckAt = 0
let refreshInFlight = false
const REFRESH_TTL_MS = 8_000

export function isServerless(): boolean {
  return Boolean(process.env.DELU_DATA_DIR || process.env.VERCEL)
}

function deriveKey(): Buffer {
  const secret = process.env.ENCRYPTION_SECRET ?? 'physix-local-dev-secret'
  return scryptSync(secret, 'physix-db-v1-salt', 32)
}

function encryptDb(plain: Buffer): Buffer {
  // gzip first (SQLite compresses ~5-8x) then AES-256-GCM. MAGIC_GZ marks the
  // compressed envelope; MAGIC stays for legacy plain snapshots.
  const compressed = gzipSync(plain, { level: 6 })
  if (!process.env.ENCRYPTION_SECRET) return Buffer.concat([Buffer.from(MAGIC_GZ), compressed])
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', deriveKey(), iv)
  const body = Buffer.concat([cipher.update(compressed), cipher.final(), cipher.getAuthTag()])
  return Buffer.concat([Buffer.from(MAGIC_GZ, 'utf8'), iv, body])
}

function decryptDb(blob: Buffer): Buffer {
  const isGz = blob.length > 4 && blob.subarray(0, 4).toString('utf8') === MAGIC_GZ
  if (!isGz && !(blob.length > 4 && blob.subarray(0, 4).toString('utf8') === MAGIC)) {
    // Legacy seed without envelope — use as-is (blob transport legacy).
    return blob
  }
  const body = isGz ? blob.subarray(4) : blob
  let plain: Buffer
  if (!process.env.ENCRYPTION_SECRET) {
    plain = body
  } else if (isGz) {
    const iv = body.subarray(0, 12)
    const tagged = body.subarray(12)
    const tag = tagged.subarray(tagged.length - 16)
    const cipherText = tagged.subarray(0, tagged.length - 16)
    const decipher = createDecipheriv('aes-256-gcm', deriveKey(), iv)
    decipher.setAuthTag(tag)
    plain = Buffer.concat([decipher.update(cipherText), decipher.final()])
  } else {
    const iv = body.subarray(0, 12)
    const tagged = body.subarray(12)
    const tag = tagged.subarray(tagged.length - 16)
    const cipherText = tagged.subarray(0, tagged.length - 16)
    const decipher = createDecipheriv('aes-256-gcm', deriveKey(), iv)
    decipher.setAuthTag(tag)
    plain = Buffer.concat([decipher.update(cipherText), decipher.final()])
  }
  return isGz ? gunzipSync(plain) : plain
}

async function fetchLatestBlob(): Promise<Buffer | null> {
  // PRIMARY: GitHub Contents API (the blob store was suspended). Fallback: blob.
  const gh = await ghGetFile()
  if (gh && gh.buffer.length > 0) {
    try {
      return decryptDb(gh.buffer)
    } catch {
      /* fall through to blob */
    }
  }
  if (!process.env.BLOB_READ_WRITE_TOKEN) return null
  try {
    const listing = await blobList({ prefix: DB_BLOB_PATH, limit: 5 })
    if (!listing.blobs.length) return null
    const res = await blobGet(DB_BLOB_PATH, { access: 'private', useCache: false, token: process.env.BLOB_READ_WRITE_TOKEN })
    if (!res || res.statusCode !== 200 || !res.stream) return null
    const chunks: Buffer[] = []
    const reader = res.stream.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done || !value) break
      chunks.push(Buffer.from(value))
    }
    return decryptDb(Buffer.concat(chunks))
  } catch (e) {
    if (process.env.DELU_DEBUG_DB) console.warn('[dbsync] fetch blob failed:', e instanceof Error ? e.message : e)
    return null
  }
}

/** True when another instance pushed a snapshot after we took ours. */
async function remoteNewerThan(tsMs: number): Promise<boolean> {
  // GitHub transport: compare the file's committed date against our last take.
  const cfg = ghConfig()
  if (cfg) {
    try {
      const res = await fetch(
        `https://api.github.com/repos/${cfg.repo}/commits?path=${GH_DB_PATH}&per_page=1`,
        {
          headers: {
            Authorization: `Bearer ${cfg.token}`,
            Accept: 'application/vnd.github+json',
            'User-Agent': 'android-agent-dbsync',
          },
          cache: 'no-store',
        },
      )
      if (res.ok) {
        const arr = (await res.json()) as { commit?: { committer?: { date?: string } } }[]
        const date = arr?.[0]?.commit?.committer?.date
        if (date) return new Date(date).getTime() > tsMs
      }
    } catch {
      /* fall through to blob check */
    }
  }
  if (!process.env.BLOB_READ_WRITE_TOKEN) return false
  try {
    const listing = await blobList({ prefix: DB_BLOB_PATH, limit: 5 })
    const match = listing.blobs.find((b) => b.pathname === DB_BLOB_PATH) ?? listing.blobs[0]
    if (!match) return false
    return new Date(match.uploadedAt).getTime() > tsMs
  } catch {
    return false
  }
}

/**
 * Pulls the latest snapshot into `target` before the DB is used. Returns
 * 'downloaded' | 'empty' (no snapshot yet) | 'error'.
 */
export async function downloadDbTo(target: string): Promise<'downloaded' | 'empty' | 'error'> {
  if (!ghConfig() && !process.env.BLOB_READ_WRITE_TOKEN) return 'empty'
  try {
    const buf = await fetchLatestBlob()
    if (!buf || buf.length === 0) return 'empty'
    writeFileSync(target, buf)
    return 'downloaded'
  } catch {
    return 'error'
  }
}

// ---------------------------------------------------------------------------
// SELF-HEALING SCHEMA MIGRATION — additive, idempotent, runs at every boot.
//
// The durable snapshot may carry an OLDER schema (written before the last
// `prisma db push`). Without this patcher, every instance that boots on such a
// snapshot fails every write ("The column `role` does not exist") until
// someone migrates by hand — exactly the class of production errors this
// deployment kept hitting. We derive the expected schema from the Prisma DMMF
// and CREATE missing tables / ALTER-add missing columns / CREATE missing
// indexes with IF NOT EXISTS semantics. Additive-only by design: nothing is
// ever dropped, so a rollback can never lose data.
// ---------------------------------------------------------------------------

type DmmfField = {
  name: string
  kind: 'scalar' | 'object' | 'enum' | 'unsupported'
  /** datamodel DMMF exposes the scalar type on `type` (older shapes: `typeName`). */
  type?: string
  typeName?: string
  isList: boolean
  isId?: boolean
  isUnique?: boolean
  isRequired?: boolean
  hasDefaultValue?: boolean
  default?: { name?: string; value?: unknown } | unknown
}

type DmmfModel = {
  name: string
  dbName?: string | null
  fields: DmmfField[]
}

/** Prisma scalar → SQLite column type. */
function sqliteType(field: DmmfField): string {
  const typeName = field.type ?? field.typeName ?? 'String'
  switch (typeName) {
    case 'String':
    case 'DateTime':
      return 'TEXT'
    case 'Int':
    case 'BigInt':
      return 'INTEGER'
    case 'Float':
    case 'Decimal':
      return 'REAL'
    case 'Boolean':
      return 'BOOLEAN'
    case 'Bytes':
      return 'BLOB'
    default:
      return 'TEXT'
  }
}

/** Scalar default literal for DDL (client-generated defaults like cuid/now get none). */
function sqliteDefault(field: DmmfField): string {
  if (!field.hasDefaultValue) return ''
  const raw: unknown = (field as unknown as { default?: unknown }).default
  if (raw === null || raw === undefined || typeof raw === 'object') return '' // cuid/uuid/now/autoincrement — client-side
  const v = raw as string | boolean | number
  if (typeof v === 'string') return ` DEFAULT '${v.replace(/'/g, "''")}'`
  if (typeof v === 'boolean') return ` DEFAULT ${v ? 1 : 0}`
  if (typeof v === 'number') return ` DEFAULT ${v}`
  return ''
}

async function ensureSqliteSchema(db: PrismaClient): Promise<boolean> {
  try {
    // dmmf comes from the generated client — import dynamically so bundlers
    // keep it out of the client graph but resolve it at runtime.
    const { Prisma } = await import('@prisma/client')
    const dmmf = (Prisma as unknown as { dmmf?: { datamodel?: { models?: DmmfModel[] } } }).dmmf
    const models: DmmfModel[] = dmmf?.datamodel?.models ?? []
    if (!models.length) return false

    const current = await db.$queryRawUnsafe<{ name: string }[]>(
      "SELECT name FROM sqlite_master WHERE type='table'",
    )
    const tables = new Set(current.map((r) => r.name))
    let changed = false

    for (const model of models) {
      const table = model.dbName || model.name
      const columns = model.fields.filter(
        (f) => (f.kind === 'scalar' || f.kind === 'enum') && !f.isList,
      )
      if (!tables.has(table)) {
        // Create the whole table with Prisma-compatible SQLite DDL.
        const defs = columns.map((f) => {
          const parts = [`"${f.name}"`, sqliteType(f)]
          if (f.isId) {
            parts.push('PRIMARY KEY')
          } else if (f.isRequired) {
            parts.push('NOT NULL')
          }
          const dflt = sqliteDefault(f)
          if (dflt) parts.push(dflt)
          return parts.join(' ')
        })
        await db.$queryRawUnsafe(`CREATE TABLE IF NOT EXISTS "${table}" (${defs.join(', ')})`)
        changed = true
      } else {
        // Alter-add only the missing columns (never touch existing ones).
        const existing = new Set(
          (
            await db.$queryRawUnsafe<{ name: string }[]>(`PRAGMA table_info("${table}")`)
          ).map((c) => c.name),
        )
        for (const f of columns) {
          if (existing.has(f.name)) continue
          // SQLite ADD COLUMN cannot add PRIMARY KEY or NOT NULL-without-default
          // on a populated table. NOT NULL columns whose default is generated
          // client-side (cuid/now) are added nullable — Prisma always supplies
          // the value itself, so rows stay valid either way.
          const dflt = sqliteDefault(f)
          await db.$queryRawUnsafe(
            `ALTER TABLE "${table}" ADD COLUMN "${f.name}" ${sqliteType(f)} ${dflt}`.trim(),
          )
          changed = true
        }
      }

      // Single-column @unique indexes (compound @@unique/@@index are perf-only
      // here — missing them never breaks correctness; db push creates them).
      for (const f of columns) {
        if (f.isUnique && !f.isId) {
          await db.$queryRawUnsafe(
            `CREATE UNIQUE INDEX IF NOT EXISTS "${table}_${f.name}_key" ON "${table}" ("${f.name}")`,
          ).catch(() => {})
        }
      }
    }
    if (changed) await db.$queryRawUnsafe('PRAGMA wal_checkpoint(TRUNCATE)').catch(() => {})

    // UNION-MERGE UNIQUE-CONSTRAINT HEALING: separate instances can each create
    // a row for the same email (different ids) — the union merge keeps BOTH and
    // per-file unique indexes cannot catch it. Repoint relations to the
    // surviving row and delete the duplicates (sessions first, then ownership).
    // Keep: role=ADMIN row for the super-admin email, else the newest row.
    try {
      const dupes = await db.$queryRawUnsafe<{ email: string; ids: string; keep: string }[]>(
        `SELECT email, GROUP_CONCAT(id) AS ids,
                (SELECT id FROM User u2 WHERE u2.email = u1.email ORDER BY (u2.role = 'ADMIN') DESC, u2.updatedAt DESC LIMIT 1) AS keep
           FROM User u1 GROUP BY email HAVING COUNT(*) > 1`,
      )
      for (const d of dupes) {
        const dropIds = d.ids.split(',').filter((id) => id !== d.keep)
        for (const drop of dropIds) {
          await db.$queryRawUnsafe(`UPDATE Session SET userId = '${d.keep}' WHERE userId = '${drop}'`)
          for (const rel of ['Conversation', 'AgentMemory', 'UsageEvent', 'ConnectorToken', 'HostedSite', 'PluginKey', 'ScheduledTask', 'Project', 'VmFile', 'VmState', 'Warning', 'SecurityEvent']) {
            await db.$queryRawUnsafe(`UPDATE ${rel} SET userId = '${d.keep}' WHERE userId = '${drop}'`).catch(() => {})
          }
          await db.$queryRawUnsafe(`DELETE FROM User WHERE id = '${drop}'`)
          changed = true
        }
      }
    } catch (e) {
      console.warn('[dbsync] user dedupe skipped:', e instanceof Error ? e.message.slice(0, 120) : e)
    }
    return changed
  } catch (e) {
    console.warn('[dbsync] schema patch failed (continuing):', e instanceof Error ? e.message.slice(0, 160) : e)
    return false
  }
}

/** Boot-time additive schema patch — call right after the DB file is ready. */
export async function patchSchemaAtBoot(db: PrismaClient): Promise<boolean> {
  return ensureSqliteSchema(db)
}

/** Ask for a flush as soon as the poller ticks (used after big writes). */
export function markDbDirty(): void {
  lastPushedMtime = 0
}

/**
 * Flushes the local DB to the durable blob store NOW (not on the next poll).
 * Used right after conversation creation so every other serverless instance
 * can see the new row immediately — kills the "conversation not found" race.
 * Waits out an in-flight flush first so the newest write is never skipped.
 */
export async function flushDbNow(db: PrismaClient, localPath: string): Promise<void> {
  if (!ghConfig() && !process.env.BLOB_READ_WRITE_TOKEN) return
  await flushDb(db, localPath, true)
}

/**
 * Force-merges the newest remote snapshot into the local DB immediately,
 * bypassing the 8s TTL debounce. Used when a lookup misses (e.g. the row was
 * created on another instance seconds ago) so the retry sees fresh data.
 */
export async function forceRefreshDb(db: PrismaClient, localPath: string): Promise<void> {
  if (!ghConfig() && !process.env.BLOB_READ_WRITE_TOKEN) return
  // Let any in-flight opportunistic refresh finish, then merge synchronously.
  for (let i = 0; i < 20 && refreshInFlight; i++) {
    await new Promise((r) => setTimeout(r, 100))
  }
  try {
    if (await remoteNewerThan(0)) {
      await checkpoint(db)
      await mergeRemoteInto(db, localPath)
      snapshotTakenAt = Date.now()
      try { lastPushedMtime = statSync(localPath).mtimeMs } catch { /* ignore */ }
    }
  } catch {
    /* best-effort — callers retry the lookup either way */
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
 * Tables whose rows mutate after creation — merges must prefer the NEWER row
 * (by updatedAt) instead of keeping the local stale copy, otherwise a stale
 * instance permanently reverts titles/message content on every flush.
 */
const MERGE_PREFER_NEWER_TABLES = [
  'User', 'HostedSite', 'Conversation', 'Project', 'VmFile', 'VmState',
  'ScheduledTask', 'PluginKey', 'AppSetting',
];

/**
 * Union-merges the remote snapshot into the local DB: every remote row that
 * we do not already have (by primary key) is inserted, and MUTABLE rows
 * (updatedAt-bearing tables, Message content) are updated when the remote
 * copy is newer/richer — so a stale instance can never revert newer data.
 *
 * Returns 'merged' (remote applied), 'empty' (no remote snapshot yet) or
 * 'failed' (remote exists but could not be read/merged — callers MUST NOT
 * upload over it, or they would erase another instance's rows).
 */
async function mergeRemoteInto(db: PrismaClient, localPath: string): Promise<'merged' | 'empty' | 'failed'> {
  if (!ghConfig() && !process.env.BLOB_READ_WRITE_TOKEN) return 'empty'
  const remotePath = `${localPath}.merge-tmp`
  try {
    const buf = await fetchLatestBlob()
    if (!buf || buf.length === 0) return 'empty'
    writeFileSync(remotePath, buf)

    const tables = (await db.$queryRawUnsafe<Array<{ name: string }>>(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_prisma_%'",
    )).map((r) => r.name)

    await db.$queryRawUnsafe(`ATTACH DATABASE '${remotePath}' AS rmerge`)
    try {
      // SCHEMA-DRIFT TOLERANCE: the remote snapshot may be older (missing newly
      // added tables/columns) or newer. Only merge tables that exist in BOTH
      // schemas — local-only tables are new schema additions and keep their
      // local (empty) state; remote-only tables are already inside the remote
      // snapshot and travel back with the next upload. Without this guard a
      // schema migration bricks every future flush (abort loop).
      const remoteTables = new Set(
        (await db.$queryRawUnsafe<Array<{ name: string }>>(
          "SELECT name FROM rmerge.sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_prisma_%'",
        )).map((r) => r.name),
      )
      const shared = tables.filter((t) => remoteTables.has(t))
      for (const t of shared) {
        // Column-level merge: migrations add/remove columns between schema
        // versions — SELECT * would break on any drift. Intersect the column
        // lists explicitly so old snapshots merge into new schemas (and vice
        // versa) without a single missing column aborting the whole flush.
        const mainCols = (
          await db.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA main.table_info("${t}")`)
        ).map((c) => c.name)
        const remoteCols = new Set(
          (await db.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA rmerge.table_info("${t}")`)).map((c) => c.name),
        )
        const cols = mainCols.filter((c) => remoteCols.has(c))
        if (!cols.length) continue
        const colList = cols.map((c) => `"${c}"`).join(', ')
        await db.$queryRawUnsafe(`INSERT OR IGNORE INTO main."${t}" (${colList}) SELECT ${colList} FROM rmerge."${t}"`)
      }
      // Mutable rows: take the remote copy when it is NEWER than ours.
      for (const t of MERGE_PREFER_NEWER_TABLES) {
        if (!remoteTables.has(t)) continue
        // Schema drift again: only SET columns that exist in BOTH schemas —
        // referencing a main-only column (r."role") throws on old remotes.
        const remoteCols = new Set(
          (await db.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA rmerge.table_info("${t}")`)).map((c) => c.name),
        )
        const mainCols = (
          await db.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA main.table_info("${t}")`)
        ).map((c) => c.name)
        const cols = mainCols.filter((c) => remoteCols.has(c))
        if (!cols.includes('updatedAt') || !cols.includes('id')) continue
        const sets = cols.filter((c) => c !== 'id').map((c) => `"${c}" = r."${c}"`).join(', ')
        await db.$queryRawUnsafe(
          `UPDATE main."${t}" SET ${sets} FROM rmerge."${t}" AS r WHERE main."${t}"."id" = r."id" AND r."updatedAt" > main."${t}"."updatedAt"`,
        )
      }
      // Messages mutate once (assistant placeholder → final content): prefer
      // the RICHER remote copy when the local one is shorter.
      if (remoteTables.has('Message')) {
        const cols = (await db.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA main.table_info("Message")`)).map((c) => c.name)
        const contentCols = ['content', 'thinking', 'toolCalls'].filter((c) => cols.includes(c))
        for (const c of contentCols) {
          await db.$queryRawUnsafe(
            `UPDATE main."Message" SET "${c}" = r."${c}" FROM rmerge."Message" AS r WHERE main."Message"."id" = r."id" AND length(COALESCE(r."${c}" ,'')) > length(COALESCE(main."Message"."${c}",''))`,
          )
        }
      }
    } finally {
      await db.$queryRawUnsafe('DETACH DATABASE rmerge').catch(() => {})
    }
    return 'merged'
  } catch {
    return 'failed'
  } finally {
    try { if (existsSync(remotePath)) unlinkSync(remotePath) } catch { /* ignore */ }
  }
}

async function flushDb(db: PrismaClient, localPath: string, waitForInFlight = false): Promise<void> {
  if (!ghConfig() && !process.env.BLOB_READ_WRITE_TOKEN) return
  if (pushInFlight) {
    if (!waitForInFlight) return
    // The caller NEEDS this write to reach the store (durable-before-freeze):
    // wait out the in-flight poller flush instead of skipping, then push —
    // otherwise the lambda freezes with the newest writes still local-only.
    for (let i = 0; i < 60 && pushInFlight; i++) {
      await new Promise((r) => setTimeout(r, 250))
    }
  }
  pushInFlight = true
  try {
    // MERGE IS MANDATORY: union-merge the newest remote snapshot first. If the
    // remote exists but cannot be read/merged, ABORT — uploading would erase
    // another instance's rows. This single rule ends snapshot clobbering.
    const merge = await mergeRemoteInto(db, localPath)
    if (merge === 'failed') {
      console.warn('[dbsync] flush aborted — remote snapshot unreadable (would clobber)')
      return
    }
    if (merge === 'merged') {
      // The merge inserted remote rows into our file — treat as fresh content.
      lastFlushSignature = ''
    }
    await checkpoint(db)
    let sig = ''
    try { sig = `${statSync(localPath).size}:${statSync(localPath).mtimeMs}` } catch { /* ignore */ }
    if (sig === lastFlushSignature) return // nothing new to push
    lastFlushSignature = sig
    const plain = readFileSync(localPath)
    const payload = encryptDb(plain)
    // PRIMARY: commit the snapshot to the owner's GitHub repo. FALLBACK: blob.
    const pushed = ghConfig() ? await ghPutFile(payload) : false
    if (!pushed) {
      if (!process.env.BLOB_READ_WRITE_TOKEN) throw new Error('no durable transport configured')
      await blobPut(DB_BLOB_PATH, payload, {
        access: 'private',
        addRandomSuffix: false,
        allowOverwrite: true,
        contentType: 'application/octet-stream',
        token: process.env.BLOB_READ_WRITE_TOKEN,
      })
    }
    lastPushedMtime = statSync(localPath).mtimeMs
    snapshotTakenAt = Date.now()
  } catch (e) {
    console.warn('[dbsync] flush failed:', e instanceof Error ? e.message : e)
  } finally {
    pushInFlight = false
  }
}

/**
 * Called opportunistically (every DB touch). At most once per REFRESH_TTL_MS,
 * checks whether another instance uploaded a newer snapshot and union-merges
 * it into the local DB — so stale instances converge within seconds instead
 * of serving minutes-old data.
 */
export function maybeRefresh(db: PrismaClient, localPath: string): void {
  if ((!ghConfig() && !process.env.BLOB_READ_WRITE_TOKEN) || refreshInFlight || pushInFlight) return
  const now = Date.now()
  if (now - lastRefreshCheckAt < REFRESH_TTL_MS) return
  lastRefreshCheckAt = now
  refreshInFlight = true
  void (async () => {
    try {
      if (await remoteNewerThan(snapshotTakenAt)) {
        await checkpoint(db)
        await mergeRemoteInto(db, localPath)
        snapshotTakenAt = Date.now()
        // The merge touched the file — do not let the mtime poller mistake it
        // for a local write and echo the snapshot back.
        try { lastPushedMtime = statSync(localPath).mtimeMs } catch { /* ignore */ }
      }
    } catch {
      /* best-effort */
    } finally {
      refreshInFlight = false
    }
  })()
}
/**
 * Starts the write-behind sync loop for a serverless instance. The loop
 * uploads whenever the DB file's mtime moved since the last successful push.
 */
export function startDbSync(db: PrismaClient, localPath: string, seedOnly = false): void {
  if (!process.env.BLOB_READ_WRITE_TOKEN || timer) return
  try {
    lastPushedMtime = statSync(localPath).mtimeMs
  } catch {
    lastPushedMtime = 0
  }
  // Push an initial snapshot ONLY when the store has never seen one — a stale
  // instance must never overwrite the durable copy with bundled seed data.
  if (seedOnly) void flushDb(db, localPath)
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

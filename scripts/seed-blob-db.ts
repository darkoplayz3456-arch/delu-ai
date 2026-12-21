/**
 * One-shot: push the current local db/custom.db to the durable Blob store
 * (encrypted) so production cold starts inherit this snapshot.
 * Run: DELU_QUIET_DB=1 bun scripts/seed-blob-db.ts
 */
import { readFileSync } from 'fs'
import { createCipheriv, randomBytes, scryptSync } from 'crypto'
import { put, list } from '@vercel/blob'

function loadEnvFile(f: string) {
  try {
    for (const line of readFileSync(f, 'utf8').split('\n')) {
      const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim()
    }
  } catch { /* missing file fine */ }
}

loadEnvFile('.env')
loadEnvFile('.env.local')

const BLOB_PATH = 'sqlite/custom.db'

function encryptDb(plain: Buffer): Buffer {
  if (!process.env.ENCRYPTION_SECRET) return plain
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', scryptSync(process.env.ENCRYPTION_SECRET, 'physix-db-v1-salt', 32), iv)
  const body = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()])
  return Buffer.concat([Buffer.from('PDB1', 'utf8'), iv, body])
}

async function main() {
  if (!process.env.BLOB_READ_WRITE_TOKEN) throw new Error('BLOB_READ_WRITE_TOKEN missing (.env.local)')
  const listing = await list({ prefix: BLOB_PATH, limit: 5 }).catch(() => ({ blobs: [] as { pathname: string }[] }))
  const existing = listing.blobs.find((b) => b.pathname === BLOB_PATH)
  console.log('existing blob:', existing ? existing.pathname : 'none')

  const plain = readFileSync('db/custom.db')
  const payload = encryptDb(plain)
  const res = await put(BLOB_PATH, payload, {
    access: 'private',
    addRandomSuffix: false,
    contentType: 'application/octet-stream',
    token: process.env.BLOB_READ_WRITE_TOKEN,
  })
  console.log('uploaded snapshot:', res.url, `(${payload.length} bytes, plain ${plain.length})`)
}

main().catch((e) => { console.error('seed failed:', e); process.exit(1) })

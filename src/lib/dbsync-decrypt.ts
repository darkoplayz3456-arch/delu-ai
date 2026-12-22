// TEMP shared decrypt helper (mirrors dbsync.ts decryptDb without side effects).
import { createDecipheriv, scryptSync } from 'crypto'
import { getSecret } from './secrets';

function deriveKey(): Buffer {
  const secret = getSecret('ENCRYPTION_SECRET') || 'physix-local-dev-secret'
  return scryptSync(secret, 'physix-db-v1-salt', 32)
}

const MAGIC = 'PDB1'

export function decryptDb(blob: Buffer): Buffer {
  if (blob.length < 4 + 12 + 16 || blob.subarray(0, 4).toString('utf8') !== MAGIC) {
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

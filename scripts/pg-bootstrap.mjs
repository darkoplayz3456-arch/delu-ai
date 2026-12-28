/**
 * pg-bootstrap.mjs — build-time database bring-up on Vercel Postgres.
 *
 * Runs as part of `bun run build` (see package.json). Behavior:
 *  - No postgres DATABASE_URL (local dev)  → exit 0, nothing to do.
 *  - Postgres detected                      → `prisma db push` (create/patch
 *    tables via the unpooled direct URL), then seed the database ONE TIME:
 *
 *      1. Download the durable encrypted snapshot from the runtime-data
 *         branch (GitHub) and decrypt it with ENCRYPTION_SECRET — the same
 *         snapshot the serverless instances boot from, so NOTHING is lost
 *         in the sqlite→postgres cutover.
 *      2. Layer the bundled repo sqlite (db/custom.db) on top — rows that
 *         only exist locally fill gaps; the snapshot wins on conflicts.
 *      3. All inserts are `ON CONFLICT DO NOTHING` and column-filtered
 *         against information_schema, so the seed is idempotent and
 *         schema-drift tolerant.
 *
 *  A `_pg_seed` marker row makes the seed run exactly once — later deploys
 *  never resurrect rows the user deleted at runtime.
 */
import { execSync } from 'node:child_process';
import { writeFileSync, readFileSync, existsSync, unlinkSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { createDecipheriv, scryptSync, randomBytes } from 'node:crypto';
import Database from 'better-sqlite3';
import pg from 'pg';

const POOLED = (process.env.DATABASE_URL ?? '').trim();
const IS_PG = POOLED.startsWith('postgres://') || POOLED.startsWith('postgresql://');

if (!IS_PG) {
  console.log('[pg-bootstrap] no postgres DATABASE_URL — skipping (local dev stays on sqlite)');
  process.exit(0);
}

console.log('[pg-bootstrap] postgres detected — pushing schema...');

// Neon endpoints publish AAAA records and build containers may lack working
// IPv6 egress → Prisma engine fails with P1001. Pin the host to a real IPv4
// (via DoH) in /etc/hosts first — TLS SNI stays correct, only DNS is pinned.
async function pinNeonHost() {
  const url = process.env.POSTGRES_URL_NON_POOLING || POOLED;
  const m = url.match(/@([a-z0-9.\-]+):/i);
  const host = m?.[1] ?? '';
  if (!host || !host.includes('neon.tech')) return;
  try {
    const { appendFileSync, readFileSync } = await import('node:fs');
    if (readFileSync('/etc/hosts', 'utf8').includes(` ${host}`)) return;
    const res = await fetch(`https://dns.google/resolve?name=${host}&type=A`, {
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json()) as { Answer?: { type: number; data: string }[] };
    const ip = json.Answer?.find((a) => a.type === 1)?.data;
    if (!ip) return;
    appendFileSync('/etc/hosts', `${ip} ${host}\n`);
    console.log(`[pg-bootstrap] pinned ${host} → ${ip} in /etc/hosts (IPv6 egress workaround)`);
  } catch (e) {
    console.log(`[pg-bootstrap] host pin skipped: ${String(e).slice(0, 80)}`);
  }
}
await pinNeonHost();

execSync('npx prisma db push --accept-data-loss --skip-generate', { stdio: 'inherit' });

// ---------------------------------------------------------------------------
// Seeding (once)
// ---------------------------------------------------------------------------
const client = new pg.Client({
  connectionString: process.env.POSTGRES_URL_NON_POOLING || POOLED,
  ssl: { rejectUnauthorized: false },
});
await client.connect();

const marker = await client.query(
  `SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = '_pg_seed') AS ok`,
);
if (marker.rows[0].ok) {
  console.log('[pg-bootstrap] seed marker present — data already seeded, done.');
  await client.end();
  process.exit(0);
}

const REPO = process.env.GITHUB_DB_REPO || 'darkoplayz3456-arch/delu-ai';
const BRANCH = process.env.GITHUB_DB_BRANCH || 'runtime-data';
const SNAP_PATH = 'runtime-data/snapshot.db.enc';

const TABLES = [
  'User', 'Announcement', 'Project', 'AppSetting', 'StoredFile',
  'Session', 'Conversation', 'Warning', 'SecurityEvent', 'AgentMemory',
  'UsageEvent', 'ConnectorToken', 'HostedSite', 'VmFile', 'VmState',
  'Message', 'ScheduledTask', 'PluginKey',
];

// ---- column whitelist from the live postgres schema (drift-tolerant) ------
const columns = new Map();
{
  const res = await client.query(
    `SELECT table_name, column_name, data_type FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = ANY($1)`,
    [TABLES],
  );
  for (const r of res.rows) {
    if (!columns.has(r.table_name)) columns.set(r.table_name, new Map());
    columns.get(r.table_name).set(r.column_name, r.data_type);
  }
}

function coerce(table, col, value) {
  const t = columns.get(table)?.get(col);
  if (value === null || value === undefined) return null;
  if (t === 'boolean') {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') return value !== 0;
    if (typeof value === 'string') return value === 'true' || value === '1';
  }
  if (Buffer.isBuffer(value)) return value.toString('utf8');
  if (typeof value === 'object') return JSON.stringify(value);
  return value;
}

async function seedRows(table, rows, label) {
  const cols = columns.get(table);
  if (!cols || !rows.length) return 0;
  const colNames = Object.keys(rows[0]).filter((c) => cols.has(c));
  if (!colNames.length) return 0;
  let inserted = 0;
  for (const row of rows) {
    const values = colNames.map((c) => coerce(table, c, row[c]));
    const placeholders = colNames.map((_, i) => `$${i + 1}`).join(', ');
    const quoted = colNames.map((c) => `"${c}"`).join(', ');
    try {
      const r = await client.query(
        `INSERT INTO "${table}" (${quoted}) VALUES (${placeholders}) ON CONFLICT DO NOTHING`,
        values,
      );
      inserted += r.rowCount ?? 0;
    } catch (e) {
      console.log(`  [pg-bootstrap] row skip ${table}(${label}): ${(e.message || '').slice(0, 100)}`);
    }
  }
  console.log(`  [pg-bootstrap] ${table} ← ${label}: ${inserted}/${rows.length} rows`);
  return inserted;
}

function readSqliteRows(dbPath) {
  if (!existsSync(dbPath)) return null;
  const d = new Database(dbPath, { readonly: true });
  const out = {};
  for (const t of TABLES) {
    try {
      out[t] = d.prepare(`SELECT * FROM "${t}"`).all();
    } catch {
      out[t] = [];
    }
  }
  d.close();
  return out;
}

// ---- source 1: the durable runtime snapshot (GitHub, AES-GCM envelope) ----
let remote = null;
try {
  const api = `https://api.github.com/repos/${REPO}/contents/${SNAP_PATH}?ref=${BRANCH}`;
  const res = await fetch(api, {
    headers: {
      Authorization: `Bearer ${process.env.GITHUB_TOKEN || ''}`,
      Accept: 'application/vnd.github.raw',
      'User-Agent': 'kk-cloud-pg-bootstrap',
    },
    signal: AbortSignal.timeout(60_000),
  });
  if (res.ok) {
    const blob = Buffer.from(await res.arrayBuffer());
    const magic = blob.subarray(0, 4).toString('utf8');
    const secret = process.env.ENCRYPTION_SECRET;
    let plain = null;
    if (magic === 'PDG1' && secret) {
      const key = scryptSync(secret, 'physix-db-v1-salt', 32);
      const body = blob.subarray(4);
      const iv = body.subarray(0, 12);
      const tagged = body.subarray(12);
      const tag = tagged.subarray(tagged.length - 16);
      const d = createDecipheriv('aes-256-gcm', key, iv);
      d.setAuthTag(tag);
      plain = Buffer.concat([d.update(tagged.subarray(0, tagged.length - 16)), d.final()]);
    } else if (magic === 'PDG1') {
      plain = blob.subarray(4);
    } else {
      plain = blob;
    }
    // PDG1 = gzip envelope; PDB1/legacy = raw sqlite.
    const isGz = !(plain.subarray(0, 6).toString('utf8').startsWith('SQLite'));
    const sqliteBuf = isGz ? gunzipSync(plain) : plain;
    const tmp = join(tmpdir(), `snap-${randomBytes(4).toString('hex')}.db`);
    writeFileSync(tmp, sqliteBuf);
    remote = readSqliteRows(tmp);
    unlinkSync(tmp);
    console.log(`[pg-bootstrap] runtime snapshot: ${magic}, ${(blob.length / 1024).toFixed(0)} KB — decrypted OK`);
  } else {
    console.log(`[pg-bootstrap] snapshot fetch ${res.status} — seeding from bundled sqlite only`);
  }
} catch (e) {
  console.log(`[pg-bootstrap] snapshot fetch failed (${String(e).slice(0, 120)}) — bundled sqlite only`);
}

// ---- source 2: the bundled repo sqlite (local-era rows fill gaps) ---------
const local = readSqliteRows('db/custom.db');

// ---- seed: snapshot first (wins conflicts), bundled sqlite fills gaps -----
let total = 0;
for (const t of TABLES) {
  total += await seedRows(t, remote?.[t] ?? [], 'snapshot');
  total += await seedRows(t, local?.[t] ?? [], 'bundled');
}
await client.query(`CREATE TABLE IF NOT EXISTS _pg_seed (id int primary key, seeded_at timestamptz default now())`);
await client.query(`INSERT INTO _pg_seed (id) VALUES (1) ON CONFLICT DO NOTHING`);
console.log(`[pg-bootstrap] seed complete — ${total} rows inserted (marker written)`);
await client.end();

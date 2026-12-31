/**
 * pg-bootstrap.mjs — build-time database bring-up on Vercel Postgres.
 *
 * Runs as part of `bun run build` (see package.json). Behavior:
 *  - No postgres DATABASE_URL (local dev) → exit 0, nothing to do.
 *  - Postgres detected:
 *      1. Pin the Neon host to a real IPv4 in /etc/hosts (build containers
 *         can lack IPv6 egress; Prisma's engine fails P1001 on AAAA-only
 *         paths — pure-JS node doesn't).
 *      2. Create/patch the schema by executing scripts/pg-schema.sql
 *         (generated offline from schema.prisma via `prisma migrate diff`,
 *         IF NOT EXISTS-normalized) through the pure-JS `pg` client —
 *         NO prisma engine, NO db push on the build runner.
 *      3. Seed the database ONE TIME:
 *           a. The durable encrypted snapshot from the runtime-data branch
 *              (GitHub, ENCRYPTION_SECRET) — nothing lost in the cutover.
 *           b. The bundled repo sqlite (db/custom.db) fills gaps.
 *         All inserts are ON CONFLICT DO NOTHING and column-filtered against
 *         information_schema. A `_pg_seed` marker row makes the seed run
 *         exactly once — later deploys never resurrect deleted rows.
 */
import { appendFileSync, existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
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

console.log('[pg-bootstrap] postgres detected — bring-up starts');

// ---------------------------------------------------------------------------
// 1. IPv4 pin for the Neon endpoint (SNI stays correct; only DNS is pinned)
// ---------------------------------------------------------------------------
const DIRECT = (process.env.POSTGRES_URL_NON_POOLING || POOLED).trim();
function hostOf(url) {
  const m = url.match(/@([a-z0-9.\-]+):/i);
  return m?.[1] ?? '';
}
const pgHost = hostOf(DIRECT);
if (pgHost && pgHost.includes('neon.tech')) {
  try {
    const hostsNow = readFileSync('/etc/hosts', 'utf8');
    if (hostsNow.includes(` ${pgHost}`)) {
      console.log(`[pg-bootstrap] ${pgHost} already pinned in /etc/hosts`);
    } else {
      const ips = [];
      for (const resolver of ['https://dns.google/resolve', 'https://cloudflare-dns.com/dns-query']) {
        try {
          const res = await fetch(`${resolver}?name=${pgHost}&type=A`, {
            headers: { accept: 'application/dns-json' },
            signal: AbortSignal.timeout(15_000),
          });
          const json = await res.json();
          for (const a of json.Answer ?? []) if (a.type === 1) ips.push(a.data);
          if (ips.length) break;
        } catch (e) {
          console.log(`[pg-bootstrap] resolver failed (${resolver}): ${String(e).slice(0, 60)}`);
        }
      }
      if (ips.length) {
        appendFileSync('/etc/hosts', `${ips[0]} ${pgHost}\n`);
        console.log(`[pg-bootstrap] pinned ${pgHost} -> ${ips[0]} (IPv6 egress workaround)`);
      } else {
        console.log('[pg-bootstrap] no A record found — continuing unpinned');
      }
    }
  } catch (e) {
    console.log(`[pg-bootstrap] host pin skipped: ${String(e).slice(0, 80)}`);
  }
}

// ---------------------------------------------------------------------------
// 2. Connect + schema DDL (pure JS, no Prisma engine)
// ---------------------------------------------------------------------------

// ---- resilient bring-up: a quota-limited or unreachable Postgres must never
// break the Vercel build (runtime uses SQLite + dbsync; PG is future state).
try {
const client = new pg.Client({
  connectionString: process.env.POSTGRES_URL_NON_POOLING || POOLED,
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 30_000,
});
await client.connect();
console.log('[pg-bootstrap] connected to Postgres');

const IGNORE_CODES = new Set(['42P07', '42710', '42701', '42P06', '42P16']);
{
  const ddl = readFileSync('scripts/pg-schema.sql', 'utf8');
  const statements = ddl
    .split('\n')
    .filter((l) => !l.trim().startsWith('--'))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  let applied = 0;
  for (const stmt of statements) {
    try {
      await client.query(stmt);
      applied++;
    } catch (e) {
      if (!IGNORE_CODES.has(e.code)) {
        console.log(`[pg-bootstrap] ddl issue (${e.code}): ${String(e.message).slice(0, 110)}`);
      }
    }
  }
  console.log(`[pg-bootstrap] schema DDL applied (${applied}/${statements.length} statements)`);
}

// ---------------------------------------------------------------------------
// 3. Seeding (once)
// ---------------------------------------------------------------------------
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
  console.log(`  [pg-bootstrap] ${table} <- ${label}: ${inserted}/${rows.length} rows`);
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
    // PDG1 = gzip envelope; legacy = raw sqlite.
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

} catch (e) {
  console.log(`[pg-bootstrap] skipped — Postgres not usable during build (${String(e && e.message ? e.message : e).slice(0, 160)}). Runtime stays on SQLite + dbsync.`);
  process.exit(0);
}

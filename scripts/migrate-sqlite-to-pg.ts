/**
 * One-shot data migration: SQLite (db/custom.db) -> Postgres (Neon store).
 *
 * Reads every table from the SQLite file with bun:sqlite and writes rows into
 * the Postgres database via `pg` using Prisma's exact column names (Prisma
 * keeps camelCase identifiers, so both schemas share column names).
 * Booleans are cast, datetimes are passed as ISO strings (Postgres parses).
 * Idempotent: every insert is ON CONFLICT DO UPDATE.
 *
 * Run INSIDE scripts/migrate-to-postgres.sh (after `prisma db push` created
 * the Postgres tables):
 *   bun scripts/migrate-sqlite-to-pg.ts
 */
import { Database as DatabaseSync } from 'bun:sqlite';
import { Client } from 'pg';

const SQLITE_PATH = process.env.SQLITE_PATH || '/home/z/my-project/db/custom.db';

/** Tables in FK-safe insertion order. */
const TABLES = [
  'User',
  'ConnectedAccount',
  'Announcement',
  'Warning',
  'SecurityEvent',
  'AgentMemory',
  'UsageEvent',
  'ConnectorToken',
  'HostedSite',
  'Session',
  'Project',
  'Conversation',
  'Message',
  'VmFile',
  'VmState',
  'StoredFile',
  'ScheduledTask',
  'PluginKey',
  'AppSetting',
  'McPlan',
  'McNode',
  'McServer',
  'McEvent',
] as const;

/** Columns that are BOOLEAN in Postgres but INTEGER (0/1) in SQLite. */
const BOOL_COLS = new Set([
  'suspended', 'altFlagged', 'isDir', 'binary', 'seen', 'revoked',
  'enabled', 'active', 'onlineMode', 'autoRenew', 'adminLocked',
]);

/** Primary key columns per table (for ON CONFLICT). */
const PKS: Record<string, string[]> = {
  User: ['id'],
  Announcement: ['id'],
  Warning: ['id'],
  SecurityEvent: ['id'],
  AgentMemory: ['id'],
  UsageEvent: ['id'],
  ConnectorToken: ['id'],
  HostedSite: ['id'],
  Session: ['id'],
  Project: ['id'],
  Conversation: ['id'],
  Message: ['id'],
  VmFile: ['id'],
  VmState: ['userId'],
  StoredFile: ['id'],
  ScheduledTask: ['id'],
  PluginKey: ['id'],
  AppSetting: ['key'],
  ConnectedAccount: ['id'],
  McPlan: ['id'],
  McNode: ['id'],
  McServer: ['id'],
  McEvent: ['id'],
};

/** Columns that are DateTime in Postgres; SQLite stores them as epoch-ms. */
const DATETIME_COLS = new Set([
  'createdAt', 'updatedAt', 'expiresAt', 'lastRenewedAt', 'lastRunAt',
  'lastSeenAt', 'lastUsedAt', 'netlifyDeployedAt', 'nextRunAt',
  'planExpiresAt', 'provisionAt', 'runAt', 'vercelDeployedAt',
]);

/** epoch-ms (number or 13-digit numeric string) -> ISO 8601 string. */
function toPgDate(v: unknown): unknown {
  if (typeof v === 'number') return new Date(v).toISOString();
  if (typeof v === 'string' && /^\d{12,15}$/.test(v)) return new Date(Number(v)).toISOString();
  return v;
}

async function main() {
  const url = process.env.PG_URL;
  if (!url) throw new Error('PG_URL env required (postgres connection string)');

  const lite = new DatabaseSync(SQLITE_PATH, { readonly: true });
  const pg = new Client({ connectionString: url });
  await pg.connect();

  let totalRows = 0;
  for (const table of TABLES) {
    // Column list from the SQLite table itself (Prisma keeps identical
    // camelCase names in Postgres).
    const cols = lite.prepare(`PRAGMA table_info("${table}")`).all() as { name: string; type: string }[];
    if (!cols.length) {
      console.log(`- ${table}: no sqlite table, skipped`);
      continue;
    }
    const colNames = cols.map((c) => c.name);
    const rows = lite.prepare(`SELECT * FROM "${table}"`).all() as Record<string, unknown>[];
    if (!rows.length) {
      console.log(`- ${table}: 0 rows`);
      continue;
    }

    const convert = (row: Record<string, unknown>) =>
      colNames.map((c) => {
        const v = row[c];
        if (BOOL_COLS.has(c)) return v === 1 || v === true;
        if (DATETIME_COLS.has(c) && v != null) return toPgDate(v);
        if (v instanceof Uint8Array) return Buffer.from(v);
        return v === undefined ? null : v;
      });

    const pk = PKS[table] ?? ['id'];
    const pkQuoted = pk.map((c) => `"${c}"`).join(', ');
    const updateSet = colNames
      .filter((c) => !pk.includes(c))
      .map((c) => `"${c}" = EXCLUDED."${c}"`)
      .join(', ');
    const quoted = colNames.map((c) => `"${c}"`).join(', ');

    // Chunked multi-row inserts (Postgres caps statements at 65535 params).
    const CHUNK = Math.max(1, Math.floor(60000 / colNames.length));
    let inserted = 0;
    for (let off = 0; off < rows.length; off += CHUNK) {
      const slice = rows.slice(off, off + CHUNK);
      const tuples = slice
        .map((_, r) => `(${colNames.map((_, i) => `$${r * colNames.length + i + 1}`).join(', ')})`)
        .join(', ');
      const sql = `INSERT INTO "${table}" (${quoted}) VALUES ${tuples}
        ON CONFLICT (${pkQuoted}) DO UPDATE SET ${updateSet}`;
      await pg.query(sql, slice.flatMap(convert));
      inserted += slice.length;
    }
    totalRows += inserted;
    console.log(`- ${table}: ${inserted} rows migrated`);
  }

  await pg.end();
  lite.close();
  console.log(`DONE — ${totalRows} rows migrated to Postgres`);
}

main();

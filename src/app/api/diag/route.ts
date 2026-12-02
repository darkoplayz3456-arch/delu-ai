import { NextResponse } from 'next/server';
import { stat } from 'fs/promises';
import { DATA_ROOT, db as prisma } from '@/lib/db';
import path from 'path';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * Lightweight production diagnostics for the SQLite data layer.
 * GET /api/diag — read-only, no PII beyond table/column names.
 */
export async function GET() {
  const dbFile = path.join(DATA_ROOT, 'custom.db');
  const info: Record<string, unknown> = {
    serverless: Boolean(process.env.DELU_DATA_DIR),
    dataRoot: DATA_ROOT,
    databaseUrl: (process.env.DATABASE_URL ?? '').replace(/:[^:@]*@/, ':***@').slice(0, 80),
    deluDataDir: process.env.DELU_DATA_DIR ?? null,
  };
  try {
    const st = await stat(dbFile);
    info.dbFile = { exists: true, size: st.size };
  } catch {
    info.dbFile = { exists: false };
  }
  try {
    const tables = await prisma.$queryRawUnsafe<{ name: string }[]>(
      "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name",
    );
    info.tables = tables.map((t) => t.name);
    try {
      const cols = await prisma.$queryRawUnsafe<{ name: string }[]>(
        "PRAGMA table_info('User')",
      );
      info.userColumns = cols.map((c) => c.name);
    } catch (e) {
      info.userColumns = `err: ${e instanceof Error ? e.message : String(e)}`;
    }
    info.queryProbe = 'ok';
  } catch (e) {
    info.queryProbe = `err: ${e instanceof Error ? e.message : String(e)}`;
  }
  return NextResponse.json(info);
}

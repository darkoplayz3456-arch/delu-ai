import { NextResponse } from 'next/server';
import { stat, copyFile, mkdir } from 'fs/promises';
import { DATA_ROOT, db as prisma } from '@/lib/db';
import path from 'path';

export const runtime = 'nodejs';
export const maxDuration = 60;

const err = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e));

/**
 * Lightweight production diagnostics for the SQLite data layer.
 * GET /api/diag — read-only probes plus a rollback write probe, no PII.
 */
export async function GET() {
  const dbFile = path.join(DATA_ROOT, 'custom.db');
  const templateDb = path.join(process.cwd(), 'db', 'custom.db');
  const info: Record<string, unknown> = {
    serverless: Boolean(process.env.DELU_DATA_DIR),
    dataRoot: DATA_ROOT,
    cwd: process.cwd(),
    databaseUrl: (process.env.DATABASE_URL ?? '').slice(0, 80),
    deluDataDir: process.env.DELU_DATA_DIR ?? null,
  };

  for (const [k, p] of [['dbFile', dbFile], ['templateDb', templateDb]] as const) {
    try {
      const st = await stat(p);
      info[k] = { exists: true, size: st.size };
    } catch {
      info[k] = { exists: false };
    }
  }

  // what is actually inside the data dir right now?
  try {
    const { readdir } = await import('fs/promises');
    info.dataDirListing = (await readdir(DATA_ROOT)).slice(0, 20);
  } catch (e) {
    info.dataDirListing = `err: ${err(e)}`;
  }

  // engine reachability probe — is internal-api.z.ai connectable from HERE?
  try {
    const started = Date.now();
    const res = await fetch('https://internal-api.z.ai/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer Z.ai' },
      body: JSON.stringify({ model: 'glm-4.6', messages: [{ role: 'user', content: 'ping' }], stream: false }),
      signal: AbortSignal.timeout(8000),
    });
    info.engineProbe = {
      ok: true,
      status: res.status,
      ms: Date.now() - started,
      relayBase: process.env.ZAI_RELAY_BASE_URL ?? null,
    };
  } catch (e) {
    info.engineProbe = {
      ok: false,
      error: err(e),
      relayBase: process.env.ZAI_RELAY_BASE_URL ?? null,
    };
  }

  try {
    const tables = await prisma.$queryRawUnsafe<{ name: string }[]>(
      "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name",
    );
    info.tables = tables.map((t) => t.name);
    info.queryProbe = 'ok';
  } catch (e) {
    info.queryProbe = `err: ${err(e)}`;
  }

  // exact probe: the same findUnique the login route performs
  try {
    const u = await prisma.user.findUnique({ where: { email: 'nosuchuser77@gmail.com' }, select: { id: true } });
    info.userProbe = u === null ? 'ok-null' : 'ok-found';
  } catch (e) {
    info.userProbe = `err: ${err(e)}`;
  }

  // full-model findUnique (no select) — mirrors the login route exactly
  try {
    const u = await prisma.user.findUnique({ where: { email: 'nosuchuser77@gmail.com' } });
    info.userFullProbe = u === null ? 'ok-null' : 'ok-found';
  } catch (e) {
    info.userFullProbe = `err: ${err(e)}`;
  }

  // real user full-model findUnique
  try {
    const u = await prisma.user.findUnique({ where: { email: 'delutester2026@gmail.com' }, select: { id: true, plan: true } });
    info.realUserProbe = u ?? 'null';
  } catch (e) {
    info.realUserProbe = `err: ${err(e)}`;
  }

  // write probe on a scratch table row (Session insert + immediate delete)
  try {
    const s = await prisma.session.create({
      data: { token: `diag-${Date.now()}`, userId: 'diag-nonexistent', expiresAt: new Date(Date.now() + 60_000) },
      select: { id: true },
    });
    await prisma.session.delete({ where: { id: s.id } });
    info.writeProbe = 'ok';
  } catch (e) {
    info.writeProbe = `err: ${err(e)}`;
  }

  // template copy probe (writes to DATA_ROOT only)
  try {
    await mkdir(DATA_ROOT, { recursive: true });
    await copyFile(templateDb, path.join(DATA_ROOT, 'diag-copy-probe.db'));
    const st = await stat(path.join(DATA_ROOT, 'diag-copy-probe.db'));
    info.copyProbe = { ok: true, size: st.size };
  } catch (e) {
    info.copyProbe = `err: ${err(e)}`;
  }

  return NextResponse.json(info);
}

import { NextRequest, NextResponse } from 'next/server';
import { db, forceRefreshDb, flushDbNow } from '@/lib/db';
import { get } from '@vercel/blob';
import { getSessionUser } from '@/lib/auth';
import { writeFileSync } from 'fs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Decrypt helper (mirrors dbsync). */
async function readBlobDb(): Promise<Buffer | null> {
  try {
    const res = await get('sqlite/custom.db', { access: 'private', useCache: false, token: process.env.BLOB_READ_WRITE_TOKEN });
    if (!res || res.statusCode !== 200 || !res.stream) return null;
    const chunks: Buffer[] = [];
    const reader = res.stream.getReader();
    for (;;) { const { done, value } = await reader.read(); if (done || !value) break; chunks.push(Buffer.from(value)); }
    const raw = Buffer.concat(chunks);
    const { decryptDb } = await import('@/lib/dbsync-decrypt');
    return decryptDb(raw);
  } catch {
    return null;
  }
}

async function inspectBlob(): Promise<Record<string, unknown>> {
  const { list } = await import('@vercel/blob');
  const l = await list({ prefix: 'sqlite/', limit: 5 });
  const b = l.blobs[0];
  const buf = await readBlobDb();
  if (!buf) return { listed: l.blobs.length, latest: b ? { uploadedAt: b.uploadedAt, size: b.size } : undefined, error: 'download/decrypt failed' };
  const p = '/tmp/blob-inspect.db';
  writeFileSync(p, buf);
  try { await db.$queryRawUnsafe(`DETACH DATABASE blobinsp`); } catch { /* not attached */ }
  await db.$queryRawUnsafe(`ATTACH DATABASE '${p}' AS blobinsp`);
  const rows = await db.$queryRawUnsafe<Array<{ tbl: string; c: number }>>(
    `SELECT 'Conversation' AS tbl, COUNT(*) AS c FROM blobinsp."Conversation"
     UNION ALL SELECT 'Message', COUNT(*) FROM blobinsp."Message"`,
  );
  const convs = await db.$queryRawUnsafe<Array<{ id: string; title: string; updatedAt: string }>>(
    'SELECT id, title, updatedAt FROM blobinsp."Conversation" ORDER BY updatedAt DESC LIMIT 4',
  );
  const marker = await db.$queryRawUnsafe<Array<{ value: string }>>(
    `SELECT value FROM blobinsp."AppSetting" WHERE key = 'db_write_probe'`,
  ).catch(() => []);
  return {
    listed: l.blobs.length,
    latest: b ? { uploadedAt: b.uploadedAt, size: b.size } : undefined,
    rows: rows.map((r) => ({ tbl: r.tbl, c: String(r.c) })),
    convs: convs.map((c) => ({ title: c.title.slice(0, 40), updatedAt: String(c.updatedAt) })),
    writeProbe: marker.length ? marker[0].value : '(absent)',
  };
}

/** GET — inspect blob + local counts (+ optional force merge detail). */
export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  let blob: Record<string, unknown> = {};
  try { blob = await inspectBlob(); } catch (e) { blob = { error: e instanceof Error ? e.message : String(e) }; }
  const counts = {
    conversations: await db.conversation.count({ where: { userId: user.id } }),
    messages: await db.message.count({ where: { conversation: { userId: user.id } } }),
  };
  return NextResponse.json({ blob, localCounts: counts });
}

/** POST — write-probe: insert marker row, flush NOW, re-download blob, verify. */
export async function POST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const stamp = new Date().toISOString();
  await db.appSetting.upsert({
    where: { key: 'db_write_probe' },
    create: { key: 'db_write_probe', value: stamp },
    update: { value: stamp },
  });
  const t0 = Date.now();
  await flushDbNow();
  const flushMs = Date.now() - t0;
  let probe: Record<string, unknown> = {};
  try { probe = await inspectBlob(); } catch (e) { probe = { error: e instanceof Error ? e.message : String(e) }; }
  return NextResponse.json({ stamp, flushMs, blob: probe });
}

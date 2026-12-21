import { NextRequest, NextResponse } from 'next/server';
import { db, forceRefreshDb } from '@/lib/db';
import { isServerless } from '@/lib/dbsync';
import { list, get } from '@vercel/blob';
import { getSessionUser } from '@/lib/auth';
import { writeFileSync } from 'fs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * TEMP diagnostics: what the durable store holds vs this instance's local DB.
 */
export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  let blob: Record<string, unknown> = {};
  try {
    const l = await list({ prefix: 'sqlite/', limit: 5 });
    const b = l.blobs[0];
    blob = { listed: l.blobs.length, latest: b ? { pathname: b.pathname, uploadedAt: b.uploadedAt, size: b.size } : undefined };
    // Inspect blob CONTENT: download, decrypt, attach, count.
    if (b) {
      const res = await get('sqlite/custom.db', { access: 'private', useCache: false, token: process.env.BLOB_READ_WRITE_TOKEN });
      if (res?.stream) {
        const chunks: Buffer[] = [];
        const reader = res.stream.getReader();
        for (;;) { const { done, value } = await reader.read(); if (done || !value) break; chunks.push(Buffer.from(value)); }
        const raw = Buffer.concat(chunks);
        // decrypt (mirror dbsync)
        const { decryptDb } = await import('@/lib/dbsync-decrypt');
        const plain = decryptDb(raw);
        const path0 = '/tmp/blob-inspect.db';
        writeFileSync(path0, plain);
        const rows = await db.$queryRawUnsafe<Array<{ tbl: string; c: number }>>(
          `SELECT 'Conversation' AS tbl, COUNT(*) AS c FROM blobinsp."Conversation"
           UNION ALL SELECT 'Message', COUNT(*) FROM blobinsp."Message"`,
        ).catch(async () => {
          await db.$queryRawUnsafe(`ATTACH DATABASE '${path0}' AS blobinsp`);
          return db.$queryRawUnsafe<Array<{ tbl: string; c: number }>>(
            `SELECT 'Conversation' AS tbl, COUNT(*) AS c FROM blobinsp."Conversation"
             UNION ALL SELECT 'Message', COUNT(*) FROM blobinsp."Message"`,
          );
        });
        const convs = await db.$queryRawUnsafe<Array<{ id: string; title: string; updatedAt: string }>>(
          'SELECT id, title, updatedAt FROM blobinsp."Conversation" ORDER BY updatedAt DESC LIMIT 4',
        ).catch(() => []);
        blob = { ...blob, magic: plain.subarray(0, 4).toString('utf8'), sizePlain: plain.length, rows: rows.map((r) => ({ tbl: r.tbl, c: String(r.c) })), convs: (convs as Array<{ id: string; title: string; updatedAt: string }>).map((c) => ({ id: c.id, title: c.title, updatedAt: String(c.updatedAt) })) };
      }
    }
  } catch (e) {
    blob = { ...blob, error: e instanceof Error ? e.message : String(e) };
  }

  const counts = {
    conversations: await db.conversation.count({ where: { userId: user.id } }),
    messages: await db.message.count({ where: { conversation: { userId: user.id } } }),
  };

  let detail: unknown = undefined;
  const id = req.nextUrl.searchParams.get('id');
  if (id) {
    await forceRefreshDb();
    const c = await db.conversation.findFirst({
      where: { id, userId: user.id },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
    });
    detail = c
      ? { found: true, title: c.title, updatedAt: c.updatedAt, messages: c.messages.map((m) => ({ role: m.role, head: m.content.slice(0, 50) })) }
      : { found: false };
  }

  return NextResponse.json({
    serverless: isServerless(),
    blobToken: process.env.BLOB_READ_WRITE_TOKEN ? 'set' : 'MISSING',
    blob,
    localCounts: counts,
    detail,
  });
}

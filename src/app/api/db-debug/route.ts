import { NextRequest, NextResponse } from 'next/server';
import { db, forceRefreshDb } from '@/lib/db';
import { isServerless } from '@/lib/dbsync';
import { list } from '@vercel/blob';
import { getSessionUser } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * TEMP diagnostics: what the durable store holds vs this instance's local DB.
 * GET /api/db-debug            — local row counts + blob listing
 * GET /api/db-debug?id=<cid>   — local rows of one conversation (after merge)
 */
export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  let blob: { listed: number; latest?: { pathname: string; uploadedAt: string; size: number } } | { error: string } = { error: 'not checked' };
  try {
    const l = await list({ prefix: 'sqlite/', limit: 5 });
    const b = l.blobs[0];
    blob = { listed: l.blobs.length, latest: b ? { pathname: b.pathname, uploadedAt: b.uploadedAt, size: b.size } : undefined };
  } catch (e) {
    blob = { error: e instanceof Error ? e.message : String(e) };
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
      ? {
          found: true,
          title: c.title,
          updatedAt: c.updatedAt,
          messages: c.messages.map((m) => ({ role: m.role, head: m.content.slice(0, 50) })),
        }
      : { found: false };
  }

  return NextResponse.json({
    serverless: isServerless(),
    dataDir: process.env.DELU_DATA_DIR ? 'set' : 'unset',
    blobToken: process.env.BLOB_READ_WRITE_TOKEN ? 'set' : 'MISSING',
    encryption: process.env.ENCRYPTION_SECRET ? 'set' : 'MISSING',
    blob,
    localCounts: counts,
    detail,
  });
}

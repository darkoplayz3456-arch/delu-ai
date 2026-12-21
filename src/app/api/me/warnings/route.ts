import { NextRequest, NextResponse } from 'next/server';
import { flushDbNow } from '@/lib/db';
import { dbx } from '@/lib/security';
import { getSessionUser } from '@/lib/auth';

export const runtime = 'nodejs';

/* GET /api/me/warnings — unseen warnings for the signed-in user. */
export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const warnings = await dbx.warning
    .findMany({
      where: { userId: user.id, seen: false },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { id: true, message: true, createdAt: true },
    })
    .catch(() => []);

  return NextResponse.json({
    warnings: warnings.map((w) => ({
      id: w.id,
      message: w.message,
      createdAt: w.createdAt.toISOString(),
    })),
  });
}

/* POST /api/me/warnings { ids: string[] } — mark the given warnings seen. */
export async function POST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  let body: { ids?: unknown };
  try {
    body = (await req.json()) as { ids?: unknown };
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const ids = Array.isArray(body.ids)
    ? body.ids
        .filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 64)
        .slice(0, 50)
    : [];
  if (ids.length === 0) {
    return NextResponse.json({ error: 'ids must be a non-empty array' }, { status: 400 });
  }

  const result = await dbx.warning
    .updateMany({ where: { id: { in: ids }, userId: user.id }, data: { seen: true } })
    .catch(() => null);
  if (!result) {
    return NextResponse.json({ error: 'Could not update warnings' }, { status: 500 });
  }

  await flushDbNow();
  return NextResponse.json({ ok: true, updated: result.count });
}

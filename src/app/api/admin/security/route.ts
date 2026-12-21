import { NextRequest, NextResponse } from 'next/server';
import { dbx } from '@/lib/security';
import { adminForbidden, requireAdmin } from '@/lib/admin';

export const runtime = 'nodejs';

const KINDS = ['jailbreak', 'rate_limit', 'auth_fail', 'abuse', 'admin_action'];

/* GET /api/admin/security?kind=&limit= — security event feed, newest first
 * (limit capped at 200, default 50). */
export async function GET(req: NextRequest) {
  const admin = await requireAdmin(req);
  if (!admin) return adminForbidden();

  const kindParam = req.nextUrl.searchParams.get('kind');
  const kind = kindParam && KINDS.includes(kindParam) ? kindParam : null;
  const limitParam = Number.parseInt(req.nextUrl.searchParams.get('limit') ?? '', 10);
  const limit = Number.isFinite(limitParam)
    ? Math.min(Math.max(limitParam, 1), 200)
    : 50;

  const events = await dbx.securityEvent
    .findMany({
      where: kind ? { kind } : undefined,
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: { user: { select: { email: true } } },
    })
    .catch(() => []);

  return NextResponse.json({
    events: events.map((e) => ({
      id: e.id,
      kind: e.kind,
      detail: e.detail,
      excerpt: e.excerpt,
      ipHash: e.ipHash,
      createdAt: e.createdAt.toISOString(),
      userEmail: e.user?.email ?? null,
    })),
  });
}

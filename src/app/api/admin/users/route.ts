import { NextRequest, NextResponse } from 'next/server';
import { flushDbNow } from '@/lib/db';
import { dbx } from '@/lib/security';
import { adminForbidden, requireAdmin } from '@/lib/admin';
import { assertSafeString, clientIpHash, recordSecurityEvent } from '@/lib/security';

export const runtime = 'nodejs';

const PLANS = ['FREE', 'PRO', 'MAX'];

function serializeUser(u: {
  id: string;
  email: string;
  name: string | null;
  plan: string;
  role: string;
  suspended: boolean;
  suspendedReason: string | null;
  warnedCount: number;
  createdAt: Date;
  lastSeenAt: Date | null;
}) {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    plan: u.plan,
    role: u.role,
    suspended: u.suspended,
    suspendedReason: u.suspendedReason,
    warnedCount: u.warnedCount,
    createdAt: u.createdAt.toISOString(),
    lastSeenAt: u.lastSeenAt ? u.lastSeenAt.toISOString() : null,
  };
}

/* GET /api/admin/users?q= — search users by email/name contains, limit 50. */
export async function GET(req: NextRequest) {
  const admin = await requireAdmin(req);
  if (!admin) return adminForbidden();

  const q = (req.nextUrl.searchParams.get('q') ?? '').trim().toLowerCase().slice(0, 100);
  const where = q
    ? { OR: [{ email: { contains: q } }, { name: { contains: q } }] }
    : undefined;

  const users = await dbx.user
    .findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: {
        id: true,
        email: true,
        name: true,
        plan: true,
        role: true,
        suspended: true,
        suspendedReason: true,
        warnedCount: true,
        createdAt: true,
        lastSeenAt: true,
      },
    })
    .catch(() => []);

  return NextResponse.json({ users: users.map(serializeUser) });
}

/* POST /api/admin/users { userId, plan } — set plan FREE|PRO|MAX. */
export async function POST(req: NextRequest) {
  const admin = await requireAdmin(req);
  if (!admin) return adminForbidden();

  let body: { userId?: unknown; plan?: unknown };
  try {
    body = (await req.json()) as { userId?: unknown; plan?: unknown };
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const userId = assertSafeString(body.userId, 64);
  const plan = typeof body.plan === 'string' ? body.plan.trim().toUpperCase() : '';
  if (!userId) return NextResponse.json({ error: 'userId is required' }, { status: 400 });
  if (!PLANS.includes(plan)) {
    return NextResponse.json({ error: 'plan must be FREE, PRO or MAX' }, { status: 400 });
  }

  const target = await dbx.user.findUnique({ where: { id: userId } }).catch(() => null);
  if (!target) return NextResponse.json({ error: 'User not found' }, { status: 404 });

  const updated = await dbx.user
    .update({ where: { id: userId }, data: { plan } })
    .catch(() => null);
  if (!updated) {
    return NextResponse.json({ error: 'Could not update the user' }, { status: 500 });
  }

  await recordSecurityEvent({
    userId: admin.id,
    ipHash: clientIpHash(req),
    kind: 'admin_action',
    detail: `${admin.email} set plan=${plan} for ${target.email}`,
  });
  await flushDbNow();

  return NextResponse.json({
    user: {
      id: updated.id,
      email: updated.email,
      plan: updated.plan,
      role: updated.role,
      suspended: updated.suspended,
    },
  });
}

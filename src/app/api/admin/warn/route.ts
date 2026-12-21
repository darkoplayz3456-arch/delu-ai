import { NextRequest, NextResponse } from 'next/server';
import { flushDbNow } from '@/lib/db';
import { dbx } from '@/lib/security';
import { adminForbidden, requireAdmin } from '@/lib/admin';
import { assertSafeString, clientIpHash, recordSecurityEvent } from '@/lib/security';

export const runtime = 'nodejs';

/* POST /api/admin/warn { userId, message } — issue a warning to a user,
 * bump warnedCount, log the admin action. */
export async function POST(req: NextRequest) {
  const admin = await requireAdmin(req);
  if (!admin) return adminForbidden();

  let body: { userId?: unknown; message?: unknown };
  try {
    body = (await req.json()) as { userId?: unknown; message?: unknown };
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const userId = assertSafeString(body.userId, 64);
  const message = assertSafeString(body.message, 1000);
  if (!userId || !message) {
    return NextResponse.json(
      { error: 'userId and message are required (message max 1000 chars)' },
      { status: 400 },
    );
  }

  const target = await dbx.user
    .findUnique({ where: { id: userId }, select: { id: true, email: true } })
    .catch(() => null);
  if (!target) return NextResponse.json({ error: 'User not found' }, { status: 404 });

  const warning = await dbx.warning
    .create({ data: { userId, message, issuedById: admin.id } })
    .catch(() => null);
  if (!warning) {
    return NextResponse.json({ error: 'Could not create the warning' }, { status: 500 });
  }

  await dbx.user
    .update({ where: { id: userId }, data: { warnedCount: { increment: 1 } } })
    .catch(() => {});

  await recordSecurityEvent({
    userId: admin.id,
    ipHash: clientIpHash(req),
    kind: 'admin_action',
    detail: `${admin.email} warned ${target.email}: ${message.slice(0, 200)}`,
  });
  await flushDbNow();

  return NextResponse.json({
    warning: {
      id: warning.id,
      userId: warning.userId,
      message: warning.message,
      seen: warning.seen,
      createdAt: warning.createdAt.toISOString(),
    },
  });
}

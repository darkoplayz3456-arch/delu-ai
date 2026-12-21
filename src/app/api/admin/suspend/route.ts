import { NextRequest, NextResponse } from 'next/server';
import { flushDbNow } from '@/lib/db';
import { dbx } from '@/lib/security';
import { adminForbidden, requireAdmin } from '@/lib/admin';
import { assertSafeString, clientIpHash, recordSecurityEvent, sanitizeUserText } from '@/lib/security';

export const runtime = 'nodejs';

/* POST /api/admin/suspend { userId, suspended: boolean, reason? } — suspend or
 * unsuspend a user. ADMIN accounts can never be suspended. */
export async function POST(req: NextRequest) {
  const admin = await requireAdmin(req);
  if (!admin) return adminForbidden();

  let body: { userId?: unknown; suspended?: unknown; reason?: unknown };
  try {
    body = (await req.json()) as { userId?: unknown; suspended?: unknown; reason?: unknown };
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const userId = assertSafeString(body.userId, 64);
  if (!userId) return NextResponse.json({ error: 'userId is required' }, { status: 400 });
  if (typeof body.suspended !== 'boolean') {
    return NextResponse.json({ error: 'suspended must be true or false' }, { status: 400 });
  }
  const suspended = body.suspended as boolean;
  const reason =
    typeof body.reason === 'string' ? sanitizeUserText(body.reason, 300).trim() || null : null;

  const target = await dbx.user
    .findUnique({ where: { id: userId }, select: { id: true, email: true, role: true } })
    .catch(() => null);
  if (!target) return NextResponse.json({ error: 'User not found' }, { status: 404 });
  if (target.role === 'ADMIN') {
    return NextResponse.json({ error: 'Admin accounts cannot be suspended' }, { status: 403 });
  }

  const updated = await dbx.user
    .update({
      where: { id: userId },
      data: { suspended, suspendedReason: suspended ? reason : null },
    })
    .catch(() => null);
  if (!updated) {
    return NextResponse.json({ error: 'Could not update the user' }, { status: 500 });
  }

  await recordSecurityEvent({
    userId: admin.id,
    ipHash: clientIpHash(req),
    kind: 'admin_action',
    detail: `suspended=${suspended} ${target.email}${reason ? ` reason=${reason}` : ''}`,
  });
  await flushDbNow();

  return NextResponse.json({
    user: {
      id: updated.id,
      email: updated.email,
      suspended: updated.suspended,
      suspendedReason: updated.suspendedReason,
    },
  });
}

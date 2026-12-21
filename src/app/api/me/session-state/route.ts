import { NextRequest, NextResponse } from 'next/server';
import { dbx } from '@/lib/security';
import { getSessionUser } from '@/lib/auth';

export const runtime = 'nodejs';

/* GET /api/me/session-state — the UI's source of truth for suspension
 * screens, plan gating and warning toasts. */
export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const row = await dbx.user
    .findUnique({
      where: { id: user.id },
      select: { suspended: true, suspendedReason: true, plan: true, role: true },
    })
    .catch(() => null);
  if (!row) return NextResponse.json({ error: 'Account not found' }, { status: 404 });

  const unseenWarnings = await dbx.warning
    .count({ where: { userId: user.id, seen: false } })
    .catch(() => 0);

  return NextResponse.json({
    suspended: row.suspended,
    suspendedReason: row.suspendedReason,
    plan: row.plan,
    role: row.role,
    unseenWarnings,
  });
}

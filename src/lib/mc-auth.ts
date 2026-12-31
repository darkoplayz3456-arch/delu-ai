import { NextResponse } from 'next/server';
import { getSessionUser } from './auth';
import { db } from './db';
import { ensureSuperAdmin } from './admin';
import { isSuperAdminEmail } from './mc';

export interface McActor {
  id: string;
  email: string;
  name: string | null;
  role: string;
  suspended: boolean;
}

/**
 * Resolves the signed-in actor for MC routes (bearer token or cookie) and
 * enriches it with the authoritative DB role/suspension state.
 */
export async function requireMcUser(req: Request): Promise<{ actor: McActor; res: null } | { actor: null; res: NextResponse }> {
  const session = await getSessionUser(req);
  if (!session) {
    return { actor: null, res: NextResponse.json({ error: 'Sign in to use Minecraft hosting' }, { status: 401 }) };
  }
  const row = await db.user
    .findUnique({ where: { email: session.email.toLowerCase() }, select: { id: true, email: true, name: true, role: true, suspended: true } })
    .catch(() => null);
  if (!row) {
    return { actor: null, res: NextResponse.json({ error: 'Account not found' }, { status: 401 }) };
  }
  if (row.suspended) {
    return { actor: null, res: NextResponse.json({ error: 'Your account is suspended' }, { status: 403 }) };
  }
  return {
    actor: { id: row.id, email: row.email, name: row.name, role: row.role ?? 'USER', suspended: false },
    res: null,
  };
}

export async function requireMcAdmin(req: Request): Promise<{ actor: McActor; res: null } | { actor: null; res: NextResponse }> {
  await ensureSuperAdmin();
  const r = await requireMcUser(req);
  if (!r.actor) return r;
  if (r.actor.role !== 'ADMIN' && !isSuperAdminEmail(r.actor.email)) {
    return { actor: null, res: NextResponse.json({ error: 'Super admin only' }, { status: 403 }) };
  }
  return r;
}

import { NextResponse } from 'next/server';
import { flushDbNow } from './db';
import { dbx } from './security';
import { derivePreferredUserId, getSessionUser, hashPassword } from './auth';

/* ============================================================================
 * Super-admin bootstrap + authorization gate.
 *
 * The owner's account is auto-seeded (role ADMIN, plan MAX) the first time
 * anything calls ensureSuperAdmin() — fire-and-forget from GET /api/auth/me
 * and awaited from GET /api/admin so the first admin panel load guarantees
 * the account exists. Passwords are NEVER overwritten here: the hash is set
 * only when creating the row or when the stored hash is empty.
 * ========================================================================== */

export const SUPER_ADMIN_EMAIL = 'darkoplayz3456@gmail.com';
const SUPER_ADMIN_PASSWORD = 'DRCAT';
const WELCOME_TITLE = 'Welcome to Android Agent';
const WELCOME_BODY =
  'Welcome aboard. This banner is where platform-wide notices from the owner appear — info updates, warnings and critical alerts.';

export interface AdminUser {
  id: string;
  email: string;
  name: string | null;
  plan: string;
  role: string;
  suspended: boolean;
}

/**
 * Guarantees the super-admin account exists (role ADMIN, plan MAX) and seeds
 * the welcome announcement once. Idempotent and never throws — safe to call
 * fire-and-forget on hot paths.
 */
export async function ensureSuperAdmin(): Promise<void> {
  try {
    const existing = await dbx.user.findUnique({ where: { email: SUPER_ADMIN_EMAIL } });
    if (!existing) {
      await dbx.user.create({
        data: {
          id: derivePreferredUserId(SUPER_ADMIN_EMAIL),
          email: SUPER_ADMIN_EMAIL,
          name: 'Owner',
          passwordHash: hashPassword(SUPER_ADMIN_PASSWORD),
          role: 'ADMIN',
          plan: 'MAX',
        },
      });
    } else {
      const patch: { role?: string; plan?: string; passwordHash?: string } = {};
      if (existing.role !== 'ADMIN') patch.role = 'ADMIN';
      if ((existing.plan ?? 'FREE') !== 'MAX') patch.plan = 'MAX';
      // Only hash when there is nothing stored — never overwrite a password.
      if (!existing.passwordHash) patch.passwordHash = hashPassword(SUPER_ADMIN_PASSWORD);
      if (Object.keys(patch).length > 0) {
        await dbx.user.update({ where: { id: existing.id }, data: patch });
      }
    }

    const announcementCount = await dbx.announcement.count();
    if (announcementCount === 0) {
      const admin = await dbx.user
        .findUnique({ where: { email: SUPER_ADMIN_EMAIL }, select: { id: true } })
        .catch(() => null);
      await dbx.announcement.create({
        data: {
          title: WELCOME_TITLE,
          body: WELCOME_BODY,
          level: 'info',
          createdById: admin?.id ?? null,
        },
      });
    }

    await flushDbNow();
  } catch {
    /* seeding is best-effort — never break the caller */
  }
}

/**
 * Resolves the signed-in caller and returns the row ONLY for active ADMIN
 * accounts (suspended admins are rejected too). Returns null otherwise.
 */
export async function requireAdmin(req: Request): Promise<AdminUser | null> {
  try {
    const session = await getSessionUser(req);
    if (!session) return null;
    const row = await dbx.user.findUnique({
      where: { id: session.id },
      select: { id: true, email: true, name: true, plan: true, role: true, suspended: true },
    });
    if (!row || row.role !== 'ADMIN' || row.suspended) return null;
    return row;
  } catch {
    return null;
  }
}

/** Shared 403 for every admin route when the caller is not super admin. */
export function adminForbidden(): NextResponse {
  return NextResponse.json({ error: 'Super admin only' }, { status: 403 });
}

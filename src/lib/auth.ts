import { randomBytes, scryptSync, timingSafeEqual } from 'crypto';
import { cookies } from 'next/headers';
import { db } from './db';

export const SESSION_COOKIE = 'frek_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export interface SessionUser {
  id: string;
  email: string;
  name: string | null;
  credits: number;
  plan: string;
  planExpiresAt: string | null;
  referralCode: string;
}

// ---------------- passwords ----------------

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const candidate = scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  if (candidate.length !== expected.length) return false;
  return timingSafeEqual(candidate, expected);
}

// ---------------- sessions ----------------

export async function createSession(userId: string): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await db.session.create({ data: { token, userId, expiresAt } });
  return { token, expiresAt };
}

export async function destroySession(token: string): Promise<void> {
  await db.session.deleteMany({ where: { token } });
}

/**
 * Base cookie attributes. SameSite=None + Secure so the session also works
 * when the app is embedded in a cross-site preview iframe. (localhost and
 * https previews are both treated as secure contexts by modern browsers.)
 */
function baseCookieAttributes() {
  return {
    httpOnly: true,
    sameSite: 'none' as const,
    secure: true,
    path: '/',
  };
}

export function sessionCookieOptions(expiresAt: Date) {
  return { ...baseCookieAttributes(), expires: expiresAt };
}

export function clearedCookieOptions() {
  return { ...baseCookieAttributes(), maxAge: 0 };
}

/**
 * Resolves the signed-in user. Two credential channels:
 *  1. `Authorization: Bearer <token>` header (works everywhere, incl.
 *     cross-site iframes where browsers block cookies)
 *  2. the `frek_session` cookie
 */
export async function getSessionUser(req?: Request): Promise<SessionUser | null> {
  let token: string | undefined;

  const authHeader = req?.headers.get('authorization');
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    token = authHeader.slice(7).trim();
  }

  if (!token) {
    try {
      const cookieStore = await cookies();
      token = cookieStore.get(SESSION_COOKIE)?.value;
    } catch {
      return null;
    }
  }

  if (!token) return null;

  const session = await db.session.findUnique({
    where: { token },
    include: { user: true },
  });
  if (!session) return null;
  if (session.expiresAt.getTime() < Date.now()) {
    await destroySession(token).catch(() => {});
    return null;
  }
  return {
    id: session.user.id,
    email: session.user.email,
    name: session.user.name,
    credits: session.user.credits,
    plan: session.user.plan,
    planExpiresAt: session.user.planExpiresAt?.toISOString() ?? null,
    referralCode: session.user.referralCode,
  };
}

// ---------------- validation ----------------

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 200;
}

export function validateCredentials(email: string, password: string): string | null {
  if (!isValidEmail(email)) return 'Enter a valid email address';
  if (password.length < 6) return 'Password must be at least 6 characters';
  if (password.length > 200) return 'Password is too long';
  return null;
}

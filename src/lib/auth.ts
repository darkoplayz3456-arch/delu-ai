import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'crypto';
import { cookies } from 'next/headers';
import { db } from './db';
import { mintSessionToken, verifySessionToken } from './session-token';
import { getSecret } from './secrets';

export const SESSION_COOKIE = 'frek_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days (informational)

export interface SessionUser {
  id: string;
  email: string;
  name: string | null;
  plan: string;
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

// ---------------- stateless sessions ----------------

/**
 * Sessions are SELF-CONTAINED signed tokens (see session-token.ts) — verified
 * with an HMAC, never a DB lookup. This is what kills the intermittent
 * "sign-in error" / "failed to start new chat": sibling lambda instances no
 * longer depend on a freshly-synced session row to accept a token.
 */

export interface MintedSession {
  token: string;
  expiresAt: Date;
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

/** Issues a signed token for a user (replaces the old DB session row). */
export function createSession(user: { id: string; email: string; name: string | null; plan?: string }): MintedSession {
  return mintSessionToken(user);
}

export async function destroySession(_token?: string): Promise<void> {
  // Tokens are stateless — logout is enforced client-side by clearing the
  // cookie/token; the signed token simply expires on its own.
}

/**
 * Resolves the signed-in user from:
 *  1. `Authorization: Bearer <token>` header (works everywhere, incl.
 *     cross-site iframes where browsers block cookies)
 *  2. the `frek_session` cookie
 * Zero database reads — every instance accepts the token instantly.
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

  const payload = verifySessionToken(token);
  if (!payload) return null;
  return {
    id: payload.uid,
    email: payload.email,
    name: payload.name,
    plan: payload.plan ?? 'FREE',
  };
}

// ---------------- user resolution (multi-instance safe) ----------------

/**
 * Deterministic preferred id for a NEW user — two instances creating the same
 * identity concurrently produce the SAME id, so snapshots converge cleanly.
 * Existing (legacy) rows keep their original cuid — the upsert below is by
 * EMAIL, so it adopts whatever id the user already has.
 */
export function derivePreferredUserId(email: string): string {
  const pepper = getSecret('ENCRYPTION_SECRET') || 'physix-local-dev-secret';
  const h = createHash('sha256').update(`${pepper}:${email}`).digest('hex');
  return `u${h.slice(0, 24)}`;
}

/**
 * Guarantees the User row exists on THIS instance before anything references
 * it (conversations, usage, VM files...). Idempotent and multi-instance safe:
 * upsert by the unique email, preserving the legacy id when the row already
 * exists anywhere in the fleet.
 */
export async function ensureUserRow(input: {
  email: string;
  name?: string | null;
  passwordHash?: string;
}): Promise<{ id: string; email: string; name: string | null; plan: string; role: string }> {
  const email = input.email.trim().toLowerCase();
  const user = await db.user.upsert({
    where: { email },
    create: {
      id: derivePreferredUserId(email),
      email,
      name: input.name ?? null,
      passwordHash: input.passwordHash ?? '',
    },
    update: {},
    select: { id: true, email: true, name: true, plan: true, role: true },
  });
  return { id: user.id, email: user.email, name: user.name, plan: user.plan ?? 'FREE', role: user.role ?? 'USER' };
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

/** Kept for compatibility with imports elsewhere. */
export const SESSION_TTL = SESSION_TTL_MS;

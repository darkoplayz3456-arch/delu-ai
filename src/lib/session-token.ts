import { createHmac, timingSafeEqual } from 'crypto';
import { getSecret } from './secrets';

/**
 * Stateless session tokens — the fix for the "sometimes sign-in error /
 * failed to start new chat" flakiness on serverless.
 *
 * The database is a SQLite snapshot synced across lambda instances (union-
 * merge every few seconds), so a session ROW created on instance A is not
 * yet visible to sibling instance B for the first seconds — B rejected
 * perfectly valid sessions with 401 during sign-in bursts.
 *
 * Session tokens now carry their own signed identity (userId, email, name,
 * plan, expiry) and are verified with HMAC-SHA256 — NO database read, so
 * every instance accepts them instantly and consistently.
 */

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export interface SessionPayload {
  uid: string;
  email: string;
  name: string | null;
  plan: string;
  /** issued at (ms) */
  iat: number;
  /** expiry (ms) */
  exp: number;
}

function secretKey(): string {
  return getSecret('ENCRYPTION_SECRET') || 'physix-local-dev-secret';
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function sign(data: string): string {
  return createHmac('sha256', secretKey()).update(data).digest('base64url');
}

/** Mints a signed, self-contained session token for a user. */
export function mintSessionToken(user: { id: string; email: string; name: string | null; plan?: string }): {
  token: string;
  expiresAt: Date;
} {
  const iat = Date.now();
  const exp = iat + SESSION_TTL_MS;
  const payload: SessionPayload = {
    uid: user.id,
    email: user.email,
    name: user.name ?? null,
    plan: user.plan ?? 'FREE',
    iat,
    exp,
  };
  const body = b64url(JSON.stringify(payload));
  const token = `${body}.${sign(body)}`;
  return { token, expiresAt: new Date(exp) };
}

/** Verifies a session token without touching the database. */
export function verifySessionToken(token: string | undefined | null): SessionPayload | null {
  if (!token) return null;
  const dot = token.lastIndexOf('.');
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = sign(body);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SessionPayload;
    if (!payload?.uid || !payload?.email || typeof payload.exp !== 'number') return null;
    if (payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

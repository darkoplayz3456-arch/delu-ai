import { createHash } from 'crypto';
import { db } from './db';

/**
 * Alt-guard: makes fake / disposable / mass-created accounts impractical.
 *
 * Layers:
 *  1. Gmail-only emails (real Google accounts) — no throwaway domains.
 *  2. Canonical gmail identity (dots in gmail local part are ignored, so
 *     d.o.t.s@gmail.com is the same inbox as dots@gmail.com — we treat them
 *     as the same account).
 *  3. Disposable-domain blocklist (belt & braces for legacy endpoints).
 *  4. IP-hash signup throttling — max 3 accounts per network per day,
 *     plus automatic flagging of accounts that share a network fingerprint.
 *  5. OTP rate limits per email and per network.
 */

const SALT = 'delu-altguard-v1';

const GMAIL_DOMAINS = new Set(['gmail.com', 'googlemail.com']);

const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com', 'guerrillamail.com', '10minutemail.com', 'tempmail.com',
  'temp-mail.org', 'throwawaymail.com', 'yopmail.com', 'getnada.com',
  'sharklasers.com', 'trashmail.com', 'dispostable.com', 'fakeinbox.com',
  'maildrop.cc', 'mohmal.com', 'emailondeck.com', 'tempinbox.com',
  'spam4.me', 'grr.la', 'mailnesia.com', 'mytemp.email', 'burnermail.io',
  '33mail.com', 'inboxbear.com', 'moakt.com', 'tmail.ws', '1secmail.com',
  'easytempmail.com', 'email-fake.com', 'fakemail.net', 'tempsky.com',
]);

export interface AltCheckResult {
  ok: boolean;
  error?: string;
  flagged?: boolean;
}

// ---------------- email validation ----------------

export function isGmailAddress(email: string): boolean {
  const at = email.lastIndexOf('@');
  if (at === -1) return false;
  const domain = email.slice(at + 1).toLowerCase();
  return GMAIL_DOMAINS.has(domain);
}

export function isDisposableEmail(email: string): boolean {
  const at = email.lastIndexOf('@');
  if (at === -1) return false;
  const domain = email.slice(at + 1).toLowerCase();
  return DISPOSABLE_DOMAINS.has(domain);
}

/**
 * Gmail ignores dots in the local part and googlemail.com == gmail.com.
 * Returns the canonical inbox identity for duplicate checks.
 */
export function canonicalGmail(email: string): string {
  const at = email.lastIndexOf('@');
  const local = email.slice(0, at).replace(/\./g, '').toLowerCase();
  return `${local}@gmail.com`;
}

export function validateGmailForAuth(email: string): string | null {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'Enter a valid email address';
  if (!isGmailAddress(email)) {
    return 'Only real Gmail addresses work on Delu Ai — use yourname@gmail.com';
  }
  if (isDisposableEmail(email)) return 'Disposable emails are blocked — use a real Gmail address';
  return null;
}

// ---------------- network fingerprint ----------------

const PRIVATE_IP_RE = /^(10\.|127\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|::1|::ffff:10\.|fc00:|fe80:)/;

/**
 * Returns a salted network fingerprint plus whether the request comes from a
 * shared/private network (cloud preview gateways, localhost). On shared
 * networks the strict per-network signup throttle is relaxed — per-email OTP
 * limits still apply so alts remain impractical.
 */
export function networkFromRequest(req: Request): { ipHash: string; sharedNetwork: boolean } {
  const headers = req.headers;
  const ip =
    headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    headers.get('x-real-ip') ||
    'local';
  const ua = headers.get('user-agent') ?? 'unknown';
  const ipHash = createHash('sha256').update(`${SALT}:${ip}:${ua}`).digest('hex');
  return { ipHash, sharedNetwork: PRIVATE_IP_RE.test(ip) || ip === 'local' };
}

// ---------------- signup throttling ----------------

export const MAX_SIGNUPS_PER_IP_PER_DAY = 3;
export const MAX_ACCOUNTS_PER_IP = 5;
export const MAX_OTP_PER_EMAIL_PER_HOUR = 5;
export const MAX_OTP_PER_IP_PER_DAY = 12;

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/** Throws a friendly error string when signups from this network are abused. */
export async function checkSignupAllowed(ipHash: string, sharedNetwork: boolean): Promise<AltCheckResult> {
  const dayAgo = new Date(Date.now() - DAY_MS);

  const [signupsToday, totalAccounts] = await Promise.all([
    db.user.count({ where: { ipHash, createdAt: { gte: dayAgo } } }),
    db.user.count({ where: { ipHash } }),
  ]);

  if (!sharedNetwork && signupsToday >= MAX_SIGNUPS_PER_IP_PER_DAY) {
    return {
      ok: false,
      error: `Too many accounts created from this network today. Try again tomorrow — this keeps Delu Ai alt-free.`,
    };
  }
  return { ok: true, flagged: totalAccounts >= MAX_ACCOUNTS_PER_IP && !sharedNetwork };
}

/** OTP send rate limits. */
export async function checkOtpAllowed(email: string, ipHash: string): Promise<AltCheckResult> {
  const hourAgo = new Date(Date.now() - HOUR_MS);
  const dayAgo = new Date(Date.now() - DAY_MS);

  const [perEmail, perIp] = await Promise.all([
    db.otpCode.count({ where: { email, createdAt: { gte: hourAgo } } }),
    db.otpCode.count({ where: { ipHash, createdAt: { gte: dayAgo } } }),
  ]);

  if (perEmail >= MAX_OTP_PER_EMAIL_PER_HOUR) {
    return { ok: false, error: 'Too many codes requested for this email. Wait an hour and try again.' };
  }
  if (perIp >= MAX_OTP_PER_IP_PER_DAY) {
    return { ok: false, error: 'Too many verification codes from this network today. Try again tomorrow.' };
  }
  return { ok: true };
}

// ---------------- OTP limits ----------------

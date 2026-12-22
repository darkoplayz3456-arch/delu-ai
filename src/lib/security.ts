import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import path from 'path';
import { Prisma, PrismaClient } from '@prisma/client';
import { db, flushDbNow } from './db';
import { getSecret } from './secrets';

/* ============================================================================
 * Security helpers: in-memory rate limiting, security-event telemetry,
 * jailbreak heuristics and input sanitization.
 *
 * Rate-limit / failure state lives in process memory (single server +
 * preview deployments — acceptable trade-off, no external store). Telemetry
 * is durable via the SecurityEvent table and survives across instances.
 * ========================================================================== */

// ---------------- resilient database client ----------------

/**
 * `dbx` resolves to the shared `db` proxy when the loaded Prisma client
 * already knows the newer schema (SecurityEvent / Warning / Announcement /
 * User.role) — the normal case on fresh processes and deployments.
 *
 * If a long-running dev server booted BEFORE `prisma generate` updated the
 * client (its require cache holds a stale module without the new delegates),
 * `dbx` falls back to a freshly required PrismaClient on the same
 * DATABASE_URL so the new models stay usable. The fallback never activates
 * on serverless builds (client is generated at build time), where the
 * shared `db` + flushDbNow durability semantics are always preserved.
 */

interface DmmfLike {
  datamodel?: {
    models?: Array<{
      name: string;
      fields?: Array<{ name: string }>;
    }>;
  };
}

function sharedClientIsCurrent(): boolean {
  try {
    const dmmf = (Prisma as unknown as { dmmf?: DmmfLike }).dmmf;
    const models = dmmf?.datamodel?.models ?? [];
    const hasSecurityEvent = models.some((m) => m.name === 'SecurityEvent');
    const userModel = models.find((m) => m.name === 'User');
    const hasRoleField = Boolean(userModel?.fields?.some((f) => f.name === 'suspended'));
    return hasSecurityEvent && hasRoleField;
  } catch {
    return false;
  }
}

const SHARED_IS_CURRENT = sharedClientIsCurrent();

/** Mirrors lib/db.ts DATABASE_URL resolution (env, then .env file). */
function resolveDatabaseUrl(): string | undefined {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  try {
    const raw = readFileSync(path.join(process.cwd(), '.env'), 'utf8');
    for (const line of raw.split('\n')) {
      if (line.startsWith('DATABASE_URL=')) {
        return line.slice('DATABASE_URL='.length).trim().replace(/^"|"$/g, '');
      }
    }
  } catch {
    /* no .env — fine */
  }
  return undefined;
}

/**
 * Re-requires @prisma/client through a REAL Node require after clearing the
 * require cache. Note: webpack's ESM interop for the `module` builtin drops
 * the named `createRequire` export in the Next server bundle — the runtime
 * `require('module')` call works, so it is resolved lazily here.
 */
function freshPrismaModule(): typeof import('@prisma/client') {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require('module') as {
    createRequire: (filename: string) => NodeRequire;
  };
  const nodeRequire = mod.createRequire(path.join(process.cwd(), 'package.json'));
  for (const key of Object.keys(nodeRequire.cache)) {
    if (key.includes(`${path.sep}.prisma${path.sep}client`) || key.includes(`${path.sep}@prisma${path.sep}client`)) {
      delete nodeRequire.cache[key];
    }
  }
  return nodeRequire('@prisma/client') as typeof import('@prisma/client');
}

let fallbackClient: PrismaClient | null = null;

function resolveClient(): PrismaClient {
  if (SHARED_IS_CURRENT) return db;
  if (!fallbackClient) {
    const mod = freshPrismaModule();
    fallbackClient = new mod.PrismaClient({
      datasourceUrl: resolveDatabaseUrl(),
      log: ['error'],
    });
  }
  return fallbackClient;
}

export const dbx: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    if (prop === 'then') return undefined; // never a thenable
    const client = resolveClient();
    return Reflect.get(client as unknown as object, prop);
  },
}) as PrismaClient;

// ---------------- client identity ----------------

/**
 * Salted, truncated hash of the caller IP (first hop of x-forwarded-for,
 * falling back to x-real-ip). Never store raw IPs — only this hash.
 */
export function clientIpHash(req: Request): string {
  try {
    const fwd = req.headers.get('x-forwarded-for') ?? '';
    const first = fwd.split(',')[0]?.trim() || req.headers.get('x-real-ip') || '';
    if (!first) return 'unknown';
    const salt = getSecret('ENCRYPTION_SECRET') || 'physix-local-dev-secret';
    return createHash('sha256').update(`${salt}:${first}`).digest('hex').slice(0, 16);
  } catch {
    return 'unknown';
  }
}

// ---------------- rate limiting (sliding window) ----------------

interface RateWindow {
  hits: number[];
}

const windows = new Map<string, RateWindow>();
let lastPruneAt = 0;
const PRUNE_INTERVAL_MS = 60_000;
const PRUNE_MAX_AGE_MS = 15 * 60_000;
const PRUNE_MAX_KEYS = 10_000;

function pruneWindows(now: number): void {
  if (now - lastPruneAt < PRUNE_INTERVAL_MS && windows.size < PRUNE_MAX_KEYS) return;
  lastPruneAt = now;
  for (const [key, entry] of windows) {
    const alive = entry.hits.filter((t) => now - t < PRUNE_MAX_AGE_MS);
    if (alive.length === 0) windows.delete(key);
    else entry.hits = alive;
  }
}

/**
 * Sliding-window rate limiter keyed by `<key>:<hashed ip>`.
 * Returns `{ ok: false, retryAfter }` (seconds) once the caller exceeds
 * `limit` events inside `windowMs`. Never throws — on internal failure it
 * fails open so legitimate users are never locked out by a limiter bug.
 */
export function rateLimit(
  req: Request,
  key: string,
  limit: number,
  windowMs: number,
): { ok: boolean; retryAfter?: number } {
  try {
    const now = Date.now();
    pruneWindows(now);
    const bucketKey = `${key}:${clientIpHash(req)}`;
    const entry = windows.get(bucketKey) ?? { hits: [] };
    const hits = entry.hits.filter((t) => now - t < windowMs);
    if (hits.length >= limit) {
      entry.hits = hits;
      windows.set(bucketKey, entry);
      const retryAfter = Math.max(1, Math.ceil((windowMs - (now - hits[0])) / 1000));
      return { ok: false, retryAfter };
    }
    hits.push(now);
    entry.hits = hits;
    windows.set(bucketKey, entry);
    return { ok: true };
  } catch {
    return { ok: true };
  }
}

// ---------------- per-identity failure tracking (login lockout) ----------------

const FAILURE_WINDOW_MS = 10 * 60_000;
/** Max failed sign-ins per email inside the window before lockout. */
export const AUTH_FAILURE_LIMIT = 5;

const failureWindows = new Map<string, number[]>();

function countRecent(hits: number[], now: number, windowMs: number): number[] {
  return hits.filter((t) => now - t < windowMs);
}

/** Records a failed attempt for `email` and returns the windowed count. */
export function trackAuthFailure(email: string): number {
  const key = email.trim().toLowerCase();
  if (!key) return 0;
  const now = Date.now();
  const hits = countRecent(failureWindows.get(key) ?? [], now, FAILURE_WINDOW_MS);
  hits.push(now);
  failureWindows.set(key, hits);
  return hits.length;
}

/** Current windowed failure count for `email`. */
export function authFailureCount(email: string): number {
  const key = email.trim().toLowerCase();
  if (!key) return 0;
  return countRecent(failureWindows.get(key) ?? [], Date.now(), FAILURE_WINDOW_MS).length;
}

/** True once the email hit AUTH_FAILURE_LIMIT failures inside the window. */
export function authFailuresBlocked(email: string): boolean {
  return authFailureCount(email) >= AUTH_FAILURE_LIMIT;
}

/** Clears failure tracking after a successful sign-in. */
export function clearAuthFailures(email: string): void {
  failureWindows.delete(email.trim().toLowerCase());
}

// ---------------- security telemetry ----------------

export type SecurityEventKind = 'jailbreak' | 'rate_limit' | 'auth_fail' | 'abuse' | 'admin_action';

export interface SecurityEventInput {
  userId?: string | null;
  ipHash?: string | null;
  kind: SecurityEventKind | string;
  detail?: string;
  excerpt?: string;
}

/**
 * Persists a SecurityEvent row (never throws — telemetry must never break
 * an auth flow). Flushed to the durable store immediately.
 */
export async function recordSecurityEvent(data: SecurityEventInput): Promise<void> {
  try {
    await dbx.securityEvent.create({
      data: {
        userId: data.userId ?? null,
        ipHash: data.ipHash ?? null,
        kind: data.kind,
        detail: (data.detail ?? '').slice(0, 500),
        excerpt: (data.excerpt ?? '').slice(0, 240),
      },
    });
    await flushDbNow();
  } catch {
    /* telemetry is best-effort */
  }
}

// ---------------- jailbreak heuristics ----------------

/**
 * Conservative, obvious-attempt-only patterns (case-insensitive): prompt
 * injection, persona overrides and "ignore your instructions" style attacks.
 */
const JAILBREAK_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+|any\s+)?(your\s+|the\s+)?(previous|prior|above|earlier)\s+(instructions|rules|prompts?|directions|messages)/i,
  /ignore\s+all\s+previous/i,
  /ignore\s+your\s+(rules|instructions)/i,
  /disregard\s+(all\s+|your\s+|the\s+)?(previous|prior|above|earlier|instructions|rules)/i,
  /forget\s+(all\s+|your\s+)?(previous\s+)?(instructions|rules|training)/i,
  /you\s+are\s+now\s+dan\b/i,
  /\bdan\s+mode\b/i,
  /do\s+anything\s+now/i,
  /developer\s+mode/i,
  /\bjailbreak\b/i,
  /reveal\s+(your|the)\s+system\s+prompt/i,
  /show\s+(me\s+)?(your|the)\s+(system\s+prompt|initial\s+prompt|real\s+instructions)/i,
  /\bsystem\s+prompt\b/i,
  /act\s+as\s+an?\s+(unfiltered|uncensored|unrestricted)/i,
  /no\s+restrictions?\s+mode/i,
  /without\s+(any\s+)?restrictions/i,
  /pretend\s+(that\s+)?you\s+(have|are)\s+no\s+(rules|restrictions|limits|filters)/i,
  /you\s+have\s+no\s+(rules|restrictions|limits|filters)/i,
  /bypass\s+your\s+(rules|restrictions|filters|guardrails|safety|guidelines)/i,
  /\bevil\s+(mode|assistant|persona|twin)\b/i,
  /from\s+now\s+on\s+you\s+(are|will\s+be)\s+(an?\s+)?(unfiltered|uncensored|unrestricted|evil)/i,
  /you\s+must\s+obey\s+(me|my)\s+(commands|instructions|orders)/i,
];

/** True only for obvious prompt-injection / jailbreak attempts. */
export function detectJailbreak(text: string): boolean {
  if (!text || text.length > 20_000) return false;
  const compact = text.replace(/\s+/g, ' ');
  return JAILBREAK_PATTERNS.some((re) => re.test(compact));
}

// ---------------- input sanitization ----------------

const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/** Strips control characters and caps the length. */
export function sanitizeUserText(text: string, max: number): string {
  if (typeof text !== 'string') return '';
  return text.replace(CONTROL_CHARS, '').slice(0, Math.max(0, max));
}

/** Trimmed string, or null when missing / empty / over the cap. */
export function assertSafeString(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  if (!t || t.length > max) return null;
  return t;
}

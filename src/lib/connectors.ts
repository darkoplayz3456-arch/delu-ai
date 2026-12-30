/**
 * OAuth connectors — accounts users link with ONE CLICK (never pasted tokens).
 *
 * The platform's own OAuth apps (GOOGLE_CLIENT_ID/SECRET, GITHUB_CLIENT_ID/
 * SECRET via getSecret) hold the client credentials server-side. Users click
 * "Connect" in Settings → Plugins, authorize on Google/GitHub directly, and
 * the resulting access/refresh tokens are stored AES-256-GCM encrypted in the
 * ConnectedAccount table. Tokens are NEVER returned to the client, never
 * logged, and only resolved server-side when a plugin action fires.
 *
 * Encryption mirrors the dbsync.ts pattern (AES-256-GCM keyed from
 * ENCRYPTION_SECRET via scrypt) with a dedicated salt so token blobs are not
 * interchangeable with DB snapshots.
 */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'crypto';
import { readFileSync } from 'fs';
import path from 'path';
import { PrismaClient } from '@prisma/client';
import { db } from './db';
import { getSecret } from './secrets';

// ---------------- resilient connected-account client ----------------

/**
 * `accountsDb()` mirrors security.ts's dbx pattern: the shared `db` is used
 * when its Prisma client knows the ConnectedAccount model; if a long-running
 * dev server booted BEFORE `prisma generate` added the model, we fall back to
 * a freshly required PrismaClient on the same DATABASE_URL so the new delegate
 * stays usable without restarting the server.
 */
let freshAccountsClient: PrismaClient | null = null;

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

function accountsDb(): PrismaClient {
  const shared = (db as unknown as Record<string, unknown>).connectedAccount;
  if (shared !== undefined) return db;
  if (!freshAccountsClient) {
    freshAccountsClient = new PrismaClient({
      datasourceUrl: resolveDatabaseUrl(),
      log: ['error'],
    });
  }
  return freshAccountsClient;
}

// ---------------- provider metadata ----------------

export type ConnectorProvider = 'google' | 'github';

export interface ProviderMeta {
  id: ConnectorProvider;
  /** Human label used in UI copy and the "(used your connected … account)" line. */
  label: string;
  authorizeUrl: string;
  tokenUrl: string;
  userinfoUrl: string;
  scopes: string[];
  /** Extra authorize params (access_type=offline + prompt=consent for Google). */
  extraAuthorizeParams?: Record<string, string>;
}

export const PROVIDERS: Record<ConnectorProvider, ProviderMeta> = {
  google: {
    id: 'google',
    label: 'Google / Gmail',
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    userinfoUrl: 'https://www.googleapis.com/oauth2/v2/userinfo',
    scopes: [
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/gmail.send',
      'https://www.googleapis.com/auth/calendar.readonly',
      'https://www.googleapis.com/auth/userinfo.email',
    ],
    extraAuthorizeParams: {
      access_type: 'offline', // mint a refresh token so calls keep working
      prompt: 'consent',
    },
  },
  github: {
    id: 'github',
    label: 'GitHub',
    authorizeUrl: 'https://github.com/login/oauth/authorize',
    tokenUrl: 'https://github.com/login/oauth/access_token',
    userinfoUrl: 'https://api.github.com/user',
    scopes: ['repo', 'read:user'],
  },
};

export function isConnectorProvider(value: string): value is ConnectorProvider {
  return value === 'google' || value === 'github';
}

/** Which env client id/secret pair backs a provider. */
function clientEnvNames(provider: ConnectorProvider): { id: string; secret: string } {
  return provider === 'google'
    ? { id: 'GOOGLE_CLIENT_ID', secret: 'GOOGLE_CLIENT_SECRET' }
    : { id: 'GITHUB_CLIENT_ID', secret: 'GITHUB_CLIENT_SECRET' };
}

/** True when this deployment has the provider's OAuth app configured. */
export function isProviderConfigured(provider: ConnectorProvider): boolean {
  const names = clientEnvNames(provider);
  return Boolean(getSecret(names.id) && getSecret(names.secret));
}

/** Redirect URI for the connector flow (distinct from the sign-in flows). */
export function connectorCallbackPath(provider: ConnectorProvider): string {
  return `/api/connectors/${provider}/callback`;
}

/**
 * Pure helper — builds the provider authorize URL for a given origin.
 * Used by the start route and by scripts/connectors-verify.ts.
 */
export function buildAuthorizeUrl(
  provider: ConnectorProvider,
  origin: string,
  state: string,
): string {
  const meta = PROVIDERS[provider];
  const names = clientEnvNames(provider);
  const url = new URL(meta.authorizeUrl);
  url.searchParams.set('client_id', getSecret(names.id));
  url.searchParams.set('redirect_uri', `${origin}${connectorCallbackPath(provider)}`);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', meta.scopes.join(' '));
  url.searchParams.set('state', state);
  if (provider === 'github') url.searchParams.set('allow_signup', 'true');
  for (const [k, v] of Object.entries(meta.extraAuthorizeParams ?? {})) {
    url.searchParams.set(k, v);
  }
  return url.toString();
}

// ---------------- token encryption at rest ----------------

const ENC_PREFIX = 'enc:conn:v1:';
const KEY_SALT = 'kk-connectors-v1-salt';

function deriveTokenKey(): Buffer {
  // Same fallback family as clientIpHash / session tokens: local dev stays
  // functional while production always sets ENCRYPTION_SECRET.
  const secret = getSecret('ENCRYPTION_SECRET') || 'physix-local-dev-secret';
  return scryptSync(secret, KEY_SALT, 32);
}

/** AES-256-GCM encrypt a token for at-rest storage (random IV per value). */
export function encryptToken(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', deriveTokenKey(), iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${body.toString('base64')}`;
}

/** Decrypt an encryptToken blob; returns null on tamper/format failure. */
export function decryptToken(enc: string | null | undefined): string | null {
  if (!enc || !enc.startsWith(ENC_PREFIX)) return null;
  try {
    const [ivB64, tagB64, ctB64] = enc.slice(ENC_PREFIX.length).split(':');
    if (!ivB64 || !tagB64 || !ctB64) return null;
    const decipher = createDecipheriv(
      'aes-256-gcm',
      deriveTokenKey(),
      Buffer.from(ivB64, 'base64'),
    );
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    const plain = Buffer.concat([
      decipher.update(Buffer.from(ctB64, 'base64')),
      decipher.final(),
    ]);
    return plain.toString('utf8');
  } catch {
    return null;
  }
}

// ---------------- connected account storage ----------------

export interface ConnectedAccountView {
  /** Decrypted access token — server-side use ONLY, never sent to clients. */
  accessToken: string;
  refreshToken?: string;
  expiresAt?: Date;
  scopes?: string;
  label?: string;
}

/** Loads the user's connected account for a provider (tokens decrypted). */
export async function getConnectedAccount(
  userId: string,
  provider: ConnectorProvider,
): Promise<ConnectedAccountView | null> {
  try {
    const row = await accountsDb().connectedAccount.findUnique({
      where: { userId_provider: { userId, provider } },
    });
    if (!row) return null;
    const accessToken = decryptToken(row.accessTokenEnc);
    if (!accessToken) return null;
    return {
      accessToken,
      refreshToken: decryptToken(row.refreshTokenEnc) ?? undefined,
      expiresAt: row.expiresAt ?? undefined,
      scopes: row.scopes ?? undefined,
      label: row.label ?? undefined,
    };
  } catch {
    return null;
  }
}

export interface ConnectorTokensInput {
  accessToken: string;
  refreshToken?: string | null;
  expiresIn?: number | null; // seconds from now
  scopes?: string | null;
  label?: string | null;
}

/** Upsert (re-connect always replaces) the connected account, tokens encrypted. */
export async function upsertConnectedAccount(
  userId: string,
  provider: ConnectorProvider,
  tokens: ConnectorTokensInput,
): Promise<void> {
  const expiresAt =
    tokens.expiresIn && tokens.expiresIn > 0
      ? new Date(Date.now() + tokens.expiresIn * 1000)
      : null;
  const data = {
    provider,
    label: tokens.label?.slice(0, 120) || null,
    scopes: tokens.scopes?.slice(0, 400) || null,
    accessTokenEnc: encryptToken(tokens.accessToken),
    refreshTokenEnc: tokens.refreshToken ? encryptToken(tokens.refreshToken) : null,
    expiresAt,
    updatedAt: new Date(),
  };
  await accountsDb().connectedAccount.upsert({
    where: { userId_provider: { userId, provider } },
    create: { userId, ...data },
    update: data,
  });
}

export async function deleteConnectedAccount(
  userId: string,
  provider: ConnectorProvider,
): Promise<void> {
  try {
    await accountsDb().connectedAccount.delete({
      where: { userId_provider: { userId, provider } },
    });
  } catch {
    /* row already gone */
  }
}

// ---------------- freshness (Google auto-refresh) ----------------

export interface FreshToken {
  accessToken: string;
  label?: string;
  provider: ConnectorProvider;
}

const REFRESH_SKEW_MS = 60_000; // refresh a minute early

/**
 * Returns a usable access token for the provider:
 *  - github: tokens do not expire — return as-is.
 *  - google: when the stored token is (nearly) expired and a refresh token
 *    exists, POST oauth2.googleapis.com/token and persist the new expiry.
 * Returns null when the provider is not connected.
 */
export async function ensureFreshToken(
  userId: string,
  provider: ConnectorProvider,
): Promise<FreshToken | null> {
  const account = await getConnectedAccount(userId, provider);
  if (!account) return null;
  if (provider !== 'google') {
    return { accessToken: account.accessToken, label: account.label, provider };
  }
  const expired =
    !account.expiresAt || account.expiresAt.getTime() - REFRESH_SKEW_MS <= Date.now();
  if (!expired) {
    return { accessToken: account.accessToken, label: account.label, provider };
  }
  if (!account.refreshToken) {
    // No refresh token — reconnection is the only way forward.
    return { accessToken: account.accessToken, label: account.label, provider };
  }
  const clientId = getSecret('GOOGLE_CLIENT_ID');
  const clientSecret = getSecret('GOOGLE_CLIENT_SECRET');
  if (!clientId || !clientSecret) {
    return { accessToken: account.accessToken, label: account.label, provider };
  }
  try {
    const res = await fetch(PROVIDERS.google.tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: account.refreshToken,
        grant_type: 'refresh_token',
      }),
    });
    if (!res.ok) return { accessToken: account.accessToken, label: account.label, provider };
    const json = (await res.json()) as {
      access_token?: string;
      expires_in?: number;
      scope?: string;
    };
    if (!json.access_token) {
      return { accessToken: account.accessToken, label: account.label, provider };
    }
    const expiresAt = new Date(Date.now() + (json.expires_in ?? 3600) * 1000);
    await accountsDb()
      .connectedAccount.update({
        where: { userId_provider: { userId, provider } },
        data: {
          accessTokenEnc: encryptToken(json.access_token),
          expiresAt,
          ...(json.scope ? { scopes: json.scope.slice(0, 400) } : {}),
        },
      })
      .catch(() => {});
    return { accessToken: json.access_token, label: account.label, provider };
  } catch {
    // Refresh failure is not fatal — try the stored token as-is.
    return { accessToken: account.accessToken, label: account.label, provider };
  }
}

// ---------------- plugin mapping ----------------

/**
 * Plugin ids that can run on a connected OAuth account instead of a pasted
 * key. github → the GitHub connector; every Google-API plugin → the Google
 * connector (gmail.readonly/send + calendar scopes are requested together).
 */
export function connectorProviderForPlugin(pluginId: string): ConnectorProvider | null {
  const id = pluginId.toLowerCase();
  if (id === 'github') return 'github';
  if (id === 'gmail' || id === 'google_calendar' || id === 'google_drive' || id === 'google_sheets') {
    return 'google';
  }
  return null;
}

/** Field name the plugin's auth consumes as "the token". */
export function connectorTokenField(provider: ConnectorProvider): string {
  return provider === 'google' ? 'access_token' : 'token';
}

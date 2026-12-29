import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import {
  connectorCallbackPath,
  isConnectorProvider,
  isProviderConfigured,
  PROVIDERS,
  upsertConnectedAccount,
} from '@/lib/connectors';
import { clientIpHash, recordSecurityEvent } from '@/lib/security';
import { getSecret } from '@/lib/secrets';

export const runtime = 'nodejs';

const STATE_COOKIE_PREFIX = 'kk_conn_state_';
const STATE_COOKIE_CLEAR = {
  httpOnly: true,
  sameSite: 'none' as const,
  secure: true,
  path: '/',
  maxAge: 0,
};

interface GoogleUserinfo {
  email?: string;
  name?: string;
}

interface GithubUserinfo {
  login?: string;
}

/** Public origin as seen by the browser (proxy headers win over internal host). */
function requestOrigin(req: NextRequest): string {
  const proto =
    req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() ||
    req.nextUrl.protocol.replace(/:$/, '');
  const host =
    req.headers.get('x-forwarded-host')?.split(',')[0]?.trim() ||
    req.headers.get('host') ||
    req.nextUrl.host;
  return `${proto}://${host}`;
}

/* GET /api/connectors/[provider]/callback — completes the connector OAuth
 * flow: verifies the state cookie, exchanges the code using the PLATFORM's
 * client secret (never exposed to the user), fetches the account label
 * (email / login), AES-encrypts the tokens and upserts ConnectedAccount.
 * Redirects back to /?connected=<provider>; failures redirect to
 * /?error=<code> which the client surfaces as a toast. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ provider: string }> }) {
  const { provider } = await ctx.params;
  const origin = requestOrigin(req);
  const stateCookie = `${STATE_COOKIE_PREFIX}${provider}`;

  const failRedirect = (code: string): NextResponse => {
    const res = NextResponse.redirect(`${origin}/?error=${encodeURIComponent(code)}`, 302);
    res.cookies.set(stateCookie, '', STATE_COOKIE_CLEAR);
    return res;
  };

  // Session is required on the callback too — the connect intent belongs to
  // the signed-in user; anonymous hits get bounced with an error code.
  const user = await getSessionUser(req);
  if (!user) return failRedirect('connector_auth_required');

  if (!isConnectorProvider(provider)) return failRedirect('connector_unknown');
  if (!isProviderConfigured(provider)) return failRedirect('connector_unconfigured');

  const code = req.nextUrl.searchParams.get('code');
  const state = req.nextUrl.searchParams.get('state');
  const cookieState = req.cookies.get(stateCookie)?.value;
  const oauthError = req.nextUrl.searchParams.get('error');

  if (oauthError) {
    void recordSecurityEvent({
      userId: user.id,
      kind: 'auth_fail',
      detail: `${provider} connector denied by user/provider: ${oauthError}`,
      ipHash: clientIpHash(req),
    });
    return failRedirect(`${provider}_connector_cancelled`);
  }

  if (!code || !state || !cookieState || state !== cookieState) {
    void recordSecurityEvent({
      userId: user.id,
      kind: 'auth_fail',
      detail: `${provider} connector state mismatch (possible CSRF)`,
      ipHash: clientIpHash(req),
    });
    return failRedirect(`${provider}_connector_state`);
  }

  try {
    const meta = PROVIDERS[provider];
    const clientId = getSecret(provider === 'google' ? 'GOOGLE_CLIENT_ID' : 'GITHUB_CLIENT_ID');
    const clientSecret = getSecret(provider === 'google' ? 'GOOGLE_CLIENT_SECRET' : 'GITHUB_CLIENT_SECRET');
    if (!clientId || !clientSecret) return failRedirect('connector_unconfigured');

    const redirectUri = `${origin}${connectorCallbackPath(provider)}`;

    // ---- exchange the authorization code for tokens ----
    let accessToken = '';
    let refreshToken: string | null = null;
    let expiresIn: number | null = null;
    let scope: string | null = null;

    if (provider === 'google') {
      const tokenRes = await fetch(meta.tokenUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
        }),
      });
      if (!tokenRes.ok) {
        void recordSecurityEvent({
          userId: user.id,
          kind: 'auth_fail',
          detail: `Google connector token exchange failed (${tokenRes.status})`,
          ipHash: clientIpHash(req),
        });
        return failRedirect('google_connector_exchange');
      }
      const tokens = (await tokenRes.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        scope?: string;
        error?: string;
      };
      if (!tokens.access_token) {
        return failRedirect('google_connector_exchange');
      }
      accessToken = tokens.access_token;
      refreshToken = tokens.refresh_token ?? null;
      expiresIn = tokens.expires_in ?? null;
      scope = tokens.scope ?? meta.scopes.join(' ');
    } else {
      const tokenRes = await fetch(meta.tokenUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
          code,
          redirect_uri: redirectUri,
        }),
      });
      if (!tokenRes.ok) {
        void recordSecurityEvent({
          userId: user.id,
          kind: 'auth_fail',
          detail: `GitHub connector token exchange failed (${tokenRes.status})`,
          ipHash: clientIpHash(req),
        });
        return failRedirect('github_connector_exchange');
      }
      const tokens = (await tokenRes.json()) as {
        access_token?: string;
        scope?: string;
        error_description?: string;
      };
      if (!tokens.access_token) {
        void recordSecurityEvent({
          userId: user.id,
          kind: 'auth_fail',
          detail: `GitHub connector exchange returned no access_token${tokens.error_description ? `: ${tokens.error_description}` : ''}`,
          ipHash: clientIpHash(req),
        });
        return failRedirect('github_connector_exchange');
      }
      accessToken = tokens.access_token;
      scope = tokens.scope ?? meta.scopes.join(' ');
    }

    // ---- resolve the display label (email / login) ----
    let label = '';
    const profileRes = await fetch(meta.userinfoUrl, {
      headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' },
    });
    if (profileRes.ok) {
      if (provider === 'google') {
        const profile = (await profileRes.json()) as GoogleUserinfo;
        label = (profile.email ?? '').trim();
      } else {
        const profile = (await profileRes.json()) as GithubUserinfo;
        label = (profile.login ?? '').trim();
      }
    }
    if (!label) label = user.email; // fallback: the platform account email

    // ---- persist AES-encrypted tokens (tokens never touch the client) ----
    await upsertConnectedAccount(user.id, provider, {
      accessToken,
      refreshToken,
      expiresIn,
      scopes: scope,
      label,
    });
    void recordSecurityEvent({
      userId: user.id,
      kind: 'admin_action', // informational, non-failure event
      detail: `Connected account linked: ${provider} (${label}) for user ${user.id}`,
      ipHash: clientIpHash(req),
    }).catch(() => {});

    const res = NextResponse.redirect(`${origin}/?connected=${provider}`, 302);
    res.cookies.set(stateCookie, '', STATE_COOKIE_CLEAR);
    return res;
  } catch {
    return failRedirect(`${provider}_connector_failed`);
  }
}

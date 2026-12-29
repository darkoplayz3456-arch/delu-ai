import { randomBytes } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import {
  buildAuthorizeUrl,
  connectorCallbackPath,
  isConnectorProvider,
  isProviderConfigured,
} from '@/lib/connectors';

export const runtime = 'nodejs';

const STATE_COOKIE_PREFIX = 'kk_conn_state_';
const STATE_COOKIE_OPTS = {
  httpOnly: true,
  sameSite: 'none' as const,
  secure: true,
  path: '/',
  maxAge: 600, // 10 minutes — verified then cleared on the callback
};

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

/* GET /api/connectors/[provider]/start — begins the connector OAuth flow.
 * Mirrors the sign-in state-cookie pattern: crypto-random state, httpOnly
 * cookie, redirect to the provider authorize URL. The PLATFORM's OAuth app
 * authorizes — the user never pastes or sees a token. Unauthenticated
 * callers get 401 JSON; unconfigured providers get 501 JSON (the UI shows a
 * disabled state from GET /api/connectors configured flags). */
export async function GET(req: NextRequest, ctx: { params: Promise<{ provider: string }> }) {
  const user = await getSessionUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  }

  const { provider } = await ctx.params;
  if (!isConnectorProvider(provider)) {
    return NextResponse.json({ error: `Unknown connector provider "${provider}"` }, { status: 404 });
  }

  const redirectUri = `${requestOrigin(req)}${connectorCallbackPath(provider)}`;
  if (!isProviderConfigured(provider)) {
    return NextResponse.json(
      {
        error: `${provider === 'google' ? 'Google' : 'GitHub'} connector is not configured on this deployment yet`,
        setup: {
          redirectUri,
          envKeys:
            provider === 'google'
              ? ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET']
              : ['GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET'],
        },
      },
      { status: 501 },
    );
  }

  const state = randomBytes(16).toString('hex');
  const authorizeUrl = buildAuthorizeUrl(provider, requestOrigin(req), state);

  const res = NextResponse.redirect(authorizeUrl, 302);
  res.cookies.set(`${STATE_COOKIE_PREFIX}${provider}`, state, STATE_COOKIE_OPTS);
  return res;
}

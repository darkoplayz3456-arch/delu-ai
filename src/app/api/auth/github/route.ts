import { randomBytes } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getSecret } from '@/lib/secrets';

export const runtime = 'nodejs';

const GITHUB_STATE_COOKIE = 'gh_state';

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

function githubRedirectUri(req: NextRequest): string {
  return `${requestOrigin(req)}/api/auth/github/callback`;
}

function isGithubConfigured(): boolean {
  return Boolean(getSecret('GITHUB_CLIENT_ID') && getSecret('GITHUB_CLIENT_SECRET'));
}

/* GET /api/auth/github — starts the GitHub OAuth flow.
 * When GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET are missing it returns 501
 * with precise setup instructions instead of a redirect. */
export async function GET(req: NextRequest) {
  const redirectUri = githubRedirectUri(req);

  if (!isGithubConfigured()) {
    return NextResponse.json(
      {
        error: 'GitHub login is not configured on this deployment yet',
        setup: {
          redirectUri,
          steps: [
            '1. Go to https://github.com/settings/developers',
            '2. Click "New OAuth App" (or "Register a new application")',
            '3. Set Application name (e.g. "K K Cloud"), Homepage URL to your deployment URL',
            `4. Set the Authorization callback URL to EXACTLY: ${redirectUri}`,
            '5. Copy the Client ID, then click "Generate a new client secret"',
            '6. Seal both values: bun --preload ./scripts/bun-preload.ts scripts/seal-vault-add.ts GITHUB_CLIENT_ID <id> && bun --preload ./scripts/bun-preload.ts scripts/seal-vault-add.ts GITHUB_CLIENT_SECRET <secret>  (or set them as deployment environment variables) and restart',
          ],
        },
      },
      { status: 501 },
    );
  }

  const state = randomBytes(16).toString('hex');
  const authorizeUrl = new URL('https://github.com/login/oauth/authorize');
  authorizeUrl.searchParams.set('client_id', getSecret('GITHUB_CLIENT_ID') ?? '');
  authorizeUrl.searchParams.set('redirect_uri', redirectUri);
  authorizeUrl.searchParams.set('scope', 'read:user user:email');
  authorizeUrl.searchParams.set('state', state);
  authorizeUrl.searchParams.set('allow_signup', 'true');

  // Short-lived httpOnly state cookie — verified on the callback. SameSite
  // None + Secure to match the session cookie (works inside preview iframes).
  const res = NextResponse.redirect(authorizeUrl.toString(), 302);
  res.cookies.set(GITHUB_STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: 'none',
    secure: true,
    path: '/',
    maxAge: 600,
  });
  return res;
}

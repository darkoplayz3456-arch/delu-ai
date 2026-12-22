import { randomBytes } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getSecret } from '@/lib/secrets';

export const runtime = 'nodejs';

const GOOGLE_STATE_COOKIE = 'g_state';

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

function googleRedirectUri(req: NextRequest): string {
  return `${requestOrigin(req)}/api/auth/google/callback`;
}

function isGoogleConfigured(): boolean {
  return Boolean(getSecret('GOOGLE_CLIENT_ID') && getSecret('GOOGLE_CLIENT_SECRET'));
}

/* GET /api/auth/google — starts the Google OAuth flow.
 * When GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET are missing it returns 501
 * with precise setup instructions instead of a redirect. */
export async function GET(req: NextRequest) {
  const redirectUri = googleRedirectUri(req);

  if (!isGoogleConfigured()) {
    return NextResponse.json(
      {
        error: 'Google login is not configured on this deployment yet',
        setup: {
          redirectUri,
          steps: [
            '1. Go to https://console.cloud.google.com/apis/credentials',
            '2. Click "Create credentials" and choose "OAuth client ID", type: Web application',
            `3. Add this exact Authorized redirect URI: ${redirectUri}`,
            '4. Copy the generated Client ID and Client secret',
            '5. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET as environment variables on your deployment (Vercel: Project Settings -> Environment Variables) and redeploy',
          ],
        },
      },
      { status: 501 },
    );
  }

  const state = randomBytes(16).toString('hex');
  const authorizeUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authorizeUrl.searchParams.set('client_id', getSecret('GOOGLE_CLIENT_ID'));
  authorizeUrl.searchParams.set('redirect_uri', redirectUri);
  authorizeUrl.searchParams.set('response_type', 'code');
  authorizeUrl.searchParams.set('scope', 'openid email profile');
  authorizeUrl.searchParams.set('state', state);
  authorizeUrl.searchParams.set('prompt', 'select_account');

  // Short-lived httpOnly state cookie — verified on the callback. SameSite
  // None + Secure to match the session cookie (works inside preview iframes).
  const res = NextResponse.redirect(authorizeUrl.toString(), 302);
  res.cookies.set(GOOGLE_STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: 'none',
    secure: true,
    path: '/',
    maxAge: 600,
  });
  return res;
}

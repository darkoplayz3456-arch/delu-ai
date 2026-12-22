import { randomBytes } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { flushDbNow } from '@/lib/db';
import { dbx } from '@/lib/security';
import {
  SESSION_COOKIE,
  createSession,
  ensureUserRow,
  hashPassword,
  sessionCookieOptions,
} from '@/lib/auth';
import { clientIpHash, recordSecurityEvent } from '@/lib/security';
import { getSecret } from '@/lib/secrets';

export const runtime = 'nodejs';

const GOOGLE_STATE_COOKIE = 'g_state';
const STATE_COOKIE_CLEAR = {
  httpOnly: true,
  sameSite: 'none' as const,
  secure: true,
  path: '/',
  maxAge: 0,
};

interface GoogleProfile {
  sub?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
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

function failRedirect(req: NextRequest, code: string): NextResponse {
  const res = NextResponse.redirect(
    `${requestOrigin(req)}/?error=${encodeURIComponent(code)}`,
    302,
  );
  res.cookies.set(GOOGLE_STATE_COOKIE, '', STATE_COOKIE_CLEAR);
  return res;
}

/* GET /api/auth/google/callback — completes the Google OAuth flow:
 * verifies state, exchanges the code, upserts the user by email, blocks
 * suspended accounts, then mints the same signed session cookie as the
 * password login handler and redirects to /. */
export async function GET(req: NextRequest) {
  try {
    const origin = requestOrigin(req);
    const code = req.nextUrl.searchParams.get('code');
    const state = req.nextUrl.searchParams.get('state');
    const cookieState = req.cookies.get(GOOGLE_STATE_COOKIE)?.value;
    const oauthError = req.nextUrl.searchParams.get('error');

    if (oauthError) {
      void recordSecurityEvent({
        kind: 'auth_fail',
        detail: `Google OAuth denied by user/provider: ${oauthError}`,
        ipHash: clientIpHash(req),
      });
      return failRedirect(req, 'google_cancelled');
    }

    if (!code || !state || !cookieState || state !== cookieState) {
      void recordSecurityEvent({
        kind: 'auth_fail',
        detail: 'Google OAuth state mismatch (possible CSRF)',
        ipHash: clientIpHash(req),
      });
      return failRedirect(req, 'google_state');
    }

    const clientId = getSecret('GOOGLE_CLIENT_ID');
    const clientSecret = getSecret('GOOGLE_CLIENT_SECRET');
    if (!clientId || !clientSecret) {
      return failRedirect(req, 'google_unconfigured');
    }

    // Exchange the authorization code for tokens.
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: `${origin}/api/auth/google/callback`,
        grant_type: 'authorization_code',
      }),
    });
    if (!tokenRes.ok) {
      void recordSecurityEvent({
        kind: 'auth_fail',
        detail: `Google token exchange failed (${tokenRes.status})`,
        ipHash: clientIpHash(req),
      });
      return failRedirect(req, 'google_exchange');
    }
    const tokens = (await tokenRes.json()) as { access_token?: string };
    if (!tokens.access_token) {
      void recordSecurityEvent({
        kind: 'auth_fail',
        detail: 'Google token exchange returned no access_token',
        ipHash: clientIpHash(req),
      });
      return failRedirect(req, 'google_exchange');
    }

    // Resolve the Google identity.
    const profileRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { authorization: `Bearer ${tokens.access_token}` },
    });
    if (!profileRes.ok) {
      void recordSecurityEvent({
        kind: 'auth_fail',
        detail: `Google userinfo fetch failed (${profileRes.status})`,
        ipHash: clientIpHash(req),
      });
      return failRedirect(req, 'google_profile');
    }
    const profile = (await profileRes.json()) as GoogleProfile;

    const email = (profile.email ?? '').trim().toLowerCase();
    if (!email) {
      void recordSecurityEvent({
        kind: 'auth_fail',
        detail: 'Google profile returned no email',
        ipHash: clientIpHash(req),
      });
      return failRedirect(req, 'google_no_email');
    }
    if (profile.email_verified === false) {
      void recordSecurityEvent({
        kind: 'auth_fail',
        detail: `Google email not verified for ${email}`,
        ipHash: clientIpHash(req),
      });
      return failRedirect(req, 'google_email_unverified');
    }

    // Upsert the account by email. Google-created accounts get a random
    // unusable password hash (password sign-in stays impossible for them).
    const existing = await dbx.user.findUnique({ where: { email } }).catch(() => null);
    if (!existing) {
      const created = await ensureUserRow({
        email,
        name: profile.name ? profile.name.slice(0, 80) : null,
        passwordHash: hashPassword(randomBytes(24).toString('hex')),
      }).catch(() => null);
      if (!created) return failRedirect(req, 'google_failed');
      await dbx.user
        .update({
          where: { id: created.id },
          data: { googleId: profile.sub ?? null, avatar: profile.picture ?? null },
        })
        .catch(() => {});
    } else {
      const patch: { googleId?: string; avatar?: string; name?: string } = {};
      if (profile.sub && existing.googleId !== profile.sub) patch.googleId = profile.sub;
      if (profile.picture && existing.avatar !== profile.picture) {
        patch.avatar = profile.picture;
      }
      if (!existing.name && profile.name) patch.name = profile.name.slice(0, 80);
      if (Object.keys(patch).length > 0) {
        await dbx.user.update({ where: { id: existing.id }, data: patch }).catch(() => {});
      }
    }
    await flushDbNow();

    const user = await dbx.user.findUnique({ where: { email } }).catch(() => null);
    if (!user) return failRedirect(req, 'google_failed');

    if (user.suspended) {
      void recordSecurityEvent({
        userId: user.id,
        kind: 'auth_fail',
        detail: `Suspended account blocked from Google sign-in: ${email}`,
        ipHash: clientIpHash(req),
      });
      return failRedirect(req, 'suspended');
    }

    // Same signed session shape as the password login handler (cookie only —
    // the token also travels in the cookie for cross-site preview iframes).
    const mint = createSession({ id: user.id, email: user.email, name: user.name, plan: user.plan });
    const res = NextResponse.redirect(`${origin}/`, 302);
    res.cookies.set(SESSION_COOKIE, mint.token, sessionCookieOptions(mint.expiresAt));
    res.cookies.set(GOOGLE_STATE_COOKIE, '', STATE_COOKIE_CLEAR);
    return res;
  } catch {
    return failRedirect(req, 'google_failed');
  }
}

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

const GITHUB_STATE_COOKIE = 'gh_state';
const STATE_COOKIE_CLEAR = {
  httpOnly: true,
  sameSite: 'none' as const,
  secure: true,
  path: '/',
  maxAge: 0,
};

interface GithubUser {
  id?: number;
  login?: string;
  name?: string | null;
  email?: string | null;
  avatar_url?: string;
}

interface GithubEmail {
  email: string;
  primary: boolean;
  verified: boolean;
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
  res.cookies.set(GITHUB_STATE_COOKIE, '', STATE_COOKIE_CLEAR);
  return res;
}

/* GET /api/auth/github/callback — completes the GitHub OAuth flow:
 * verifies state, exchanges the code, resolves the verified email, upserts
 * the user by email, blocks suspended accounts, then mints the same signed
 * session cookie as the password/Google handlers and redirects to /. */
export async function GET(req: NextRequest) {
  try {
    const origin = requestOrigin(req);
    const code = req.nextUrl.searchParams.get('code');
    const state = req.nextUrl.searchParams.get('state');
    const cookieState = req.cookies.get(GITHUB_STATE_COOKIE)?.value;
    const oauthError = req.nextUrl.searchParams.get('error');

    if (oauthError) {
      void recordSecurityEvent({
        kind: 'auth_fail',
        detail: `GitHub OAuth denied by user/provider: ${oauthError}`,
        ipHash: clientIpHash(req),
      });
      return failRedirect(req, 'github_cancelled');
    }

    if (!code || !state || !cookieState || state !== cookieState) {
      void recordSecurityEvent({
        kind: 'auth_fail',
        detail: 'GitHub OAuth state mismatch (possible CSRF)',
        ipHash: clientIpHash(req),
      });
      return failRedirect(req, 'github_state');
    }

    const clientId = getSecret('GITHUB_CLIENT_ID');
    const clientSecret = getSecret('GITHUB_CLIENT_SECRET');
    if (!clientId || !clientSecret) {
      return failRedirect(req, 'github_unconfigured');
    }

    // Exchange the authorization code for an access token.
    const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: `${origin}/api/auth/github/callback`,
      }),
    });
    if (!tokenRes.ok) {
      void recordSecurityEvent({
        kind: 'auth_fail',
        detail: `GitHub token exchange failed (${tokenRes.status})`,
        ipHash: clientIpHash(req),
      });
      return failRedirect(req, 'github_exchange');
    }
    const tokens = (await tokenRes.json()) as { access_token?: string; error_description?: string };
    if (!tokens.access_token) {
      void recordSecurityEvent({
        kind: 'auth_fail',
        detail: `GitHub token exchange returned no access_token${tokens.error_description ? `: ${tokens.error_description}` : ''}`,
        ipHash: clientIpHash(req),
      });
      return failRedirect(req, 'github_exchange');
    }
    const ghAuth = { authorization: `Bearer ${tokens.access_token}` };

    // Resolve the GitHub identity.
    const userRes = await fetch('https://api.github.com/user', { headers: ghAuth });
    if (!userRes.ok) {
      void recordSecurityEvent({
        kind: 'auth_fail',
        detail: `GitHub user fetch failed (${userRes.status})`,
        ipHash: clientIpHash(req),
      });
      return failRedirect(req, 'github_profile');
    }
    const profile = (await userRes.json()) as GithubUser;

    // GitHub's /user email is often null — read verified primary email.
    let email = (profile.email ?? '').trim().toLowerCase();
    if (!email) {
      const emailsRes = await fetch('https://api.github.com/user/emails', { headers: ghAuth });
      if (emailsRes.ok) {
        const emails = (await emailsRes.json()) as GithubEmail[];
        const primary = emails.find((e) => e.primary && e.verified) ?? emails.find((e) => e.verified);
        if (primary) email = primary.email.trim().toLowerCase();
      }
    }
    if (!email) {
      void recordSecurityEvent({
        kind: 'auth_fail',
        detail: `GitHub profile ${profile.login ?? profile.id} has no verified email`,
        ipHash: clientIpHash(req),
      });
      return failRedirect(req, 'github_no_email');
    }

    const githubId = profile.id !== undefined ? String(profile.id) : null;

    // Upsert the account by email. GitHub-created accounts get a random
    // unusable password hash (password sign-in stays impossible for them).
    const existing = await dbx.user.findUnique({ where: { email } }).catch(() => null);
    if (!existing) {
      const created = await ensureUserRow({
        email,
        name: (profile.name || profile.login) ? (profile.name || profile.login)!.slice(0, 80) : null,
        passwordHash: hashPassword(randomBytes(24).toString('hex')),
      }).catch(() => null);
      if (!created) return failRedirect(req, 'github_failed');
      await dbx.user
        .update({
          where: { id: created.id },
          data: { githubId, avatar: profile.avatar_url ?? null },
        })
        .catch(() => {});
    } else {
      const patch: { githubId?: string; avatar?: string; name?: string } = {};
      if (githubId && existing.githubId !== githubId) patch.githubId = githubId;
      if (profile.avatar_url && existing.avatar !== profile.avatar_url) {
        patch.avatar = profile.avatar_url;
      }
      if (!existing.name && (profile.name || profile.login)) patch.name = (profile.name || profile.login)!.slice(0, 80);
      if (Object.keys(patch).length > 0) {
        await dbx.user.update({ where: { id: existing.id }, data: patch }).catch(() => {});
      }
    }
    await flushDbNow();

    const user = await dbx.user.findUnique({ where: { email } }).catch(() => null);
    if (!user) return failRedirect(req, 'github_failed');

    if (user.suspended) {
      void recordSecurityEvent({
        userId: user.id,
        kind: 'auth_fail',
        detail: `Suspended account blocked from GitHub sign-in: ${email}`,
        ipHash: clientIpHash(req),
      });
      return failRedirect(req, 'suspended');
    }

    // Same signed session shape as the password/Google handlers (cookie only —
    // the token also travels in the cookie for cross-site preview iframes).
    const mint = createSession({ id: user.id, email: user.email, name: user.name, plan: user.plan });
    const res = NextResponse.redirect(`${origin}/`, 302);
    res.cookies.set(SESSION_COOKIE, mint.token, sessionCookieOptions(mint.expiresAt));
    res.cookies.set(GITHUB_STATE_COOKIE, '', STATE_COOKIE_CLEAR);
    return res;
  } catch {
    return failRedirect(req, 'github_failed');
  }
}

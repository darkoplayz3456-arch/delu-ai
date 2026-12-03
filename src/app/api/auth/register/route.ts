import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { SESSION_COOKIE, createSession, hashPassword, validateCredentials, sessionCookieOptions } from '@/lib/auth';

export const runtime = 'nodejs';

/**
 * Email + password registration — the private-account channel for Open Claude.
 * Creates the user, opens a session and sets the cookie in one call.
 */
interface RegisterBody {
  email?: string;
  password?: string;
  name?: string;
}

export async function POST(req: NextRequest) {
  let body: RegisterBody;
  try {
    body = (await req.json()) as RegisterBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const email = (body.email ?? '').trim().toLowerCase();
  const password = body.password ?? '';
  const name = (body.name ?? '').trim().slice(0, 80) || email.split('@')[0] || null;

  const invalid = validateCredentials(email, password);
  if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });

  const existing = await db.user.findUnique({ where: { email } }).catch(() => null);
  if (existing) {
    return NextResponse.json(
      { error: 'An account with this email already exists — sign in instead.' },
      { status: 409 },
    );
  }

  let user;
  try {
    user = await db.user.create({
      data: { email, name, passwordHash: hashPassword(password) },
    });
  } catch {
    return NextResponse.json({ error: 'Could not create your account — try again' }, { status: 500 });
  }

  const { token, expiresAt } = await createSession(user.id);
  const res = NextResponse.json({
    user: { id: user.id, email: user.email, name: user.name, plan: user.plan ?? 'FREE' },
    token,
  });
  res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions(expiresAt));
  return res;
}

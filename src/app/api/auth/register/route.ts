import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import {
  SESSION_COOKIE,
  createSession,
  hashPassword,
  sessionCookieOptions,
  validateCredentials,
} from '@/lib/auth';

export const runtime = 'nodejs';

interface RegisterBody {
  email?: string;
  name?: string;
  password?: string;
}

export async function POST(req: NextRequest) {
  let body: RegisterBody;
  try {
    body = (await req.json()) as RegisterBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const email = (body.email ?? '').trim().toLowerCase();
  const name = (body.name ?? '').trim().slice(0, 80) || null;
  const password = body.password ?? '';

  const invalid = validateCredentials(email, password);
  if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });

  const existing = await db.user.findUnique({ where: { email } });
  if (existing) {
    return NextResponse.json(
      { error: 'An account with this email already exists. Try signing in.' },
      { status: 409 },
    );
  }

  const user = await db.user.create({
    data: { email, name, passwordHash: hashPassword(password) },
  });

  const { token, expiresAt } = await createSession(user.id);
  const res = NextResponse.json(
    { user: { id: user.id, email: user.email, name: user.name }, token },
    { status: 201 },
  );
  res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions(expiresAt));
  return res;
}

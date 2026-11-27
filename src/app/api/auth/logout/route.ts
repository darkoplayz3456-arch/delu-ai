import { NextRequest, NextResponse } from 'next/server';
import { SESSION_COOKIE, clearedCookieOptions, destroySession } from '@/lib/auth';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (token) await destroySession(token).catch(() => {});
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, '', clearedCookieOptions());
  return res;
}

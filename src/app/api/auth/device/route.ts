import { NextRequest, NextResponse } from 'next/server';
import { randomBytes } from 'crypto';
import { db } from '@/lib/db';
import { SESSION_COOKIE, createSession, hashPassword, sessionCookieOptions } from '@/lib/auth';

export const runtime = 'nodejs';

/**
 * Instant device sign-in — the ONLY auth channel in Open Claude.
 * No email, no OTP, no password: the browser generates a persistent device id
 * (localStorage) and we map it to a workspace user. One POST and you are in.
 */
interface DeviceBody {
  deviceId?: string;
  name?: string;
}

function sanitizeDeviceId(raw: string): string | null {
  const id = raw.trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
  if (id.length < 8 || id.length > 64) return null;
  return id;
}

export async function POST(req: NextRequest) {
  let body: DeviceBody;
  try {
    body = (await req.json()) as DeviceBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const deviceId = sanitizeDeviceId(body.deviceId ?? '');
  if (!deviceId) {
    return NextResponse.json({ error: 'A valid deviceId is required' }, { status: 400 });
  }

  const email = `device-${deviceId}@delu.local`;
  const name = (body.name ?? '').trim().slice(0, 80) || null;

  let user;
  try {
    const existing = await db.user.findUnique({ where: { email } });
    if (existing) {
      // Adopt a display name the first time it is offered (keep the older one otherwise).
      user = await db.user.update({
        where: { id: existing.id },
        data: { name: existing.name ?? name },
      });
    } else {
      user = await db.user.create({
        data: {
          email,
          name,
          passwordHash: hashPassword(randomBytes(24).toString('hex')),
        },
      });
    }
  } catch {
    return NextResponse.json({ error: 'Could not create your workspace — try again' }, { status: 500 });
  }

  const { token, expiresAt } = await createSession(user.id);
  const res = NextResponse.json({
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      plan: user.plan ?? 'FREE',
    },
    token,
  });
  res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions(expiresAt));
  return res;
}

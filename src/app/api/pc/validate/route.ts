import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';

export const runtime = 'nodejs';

/**
 * INTERNAL endpoint used by the PC bridge mini-service to validate a CLI
 * connector token. Protected by the shared bridge secret — not for browsers.
 */
export async function POST(req: NextRequest) {
  const secret = req.headers.get('x-bridge-secret') ?? '';
  const expected = process.env.PC_BRIDGE_SECRET || 'delu-local-bridge-secret-v1';
  if (secret !== expected) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  let body: { token?: string };
  try {
    body = (await req.json()) as { token?: string };
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const token = (body.token ?? '').trim();
  if (!token) return NextResponse.json({ error: 'token is required' }, { status: 400 });

  const record = await db.connectorToken.findUnique({
    where: { token },
    select: { id: true, userId: true, name: true, revoked: true },
  });
  if (!record || record.revoked) {
    return NextResponse.json({ error: 'Invalid or revoked token' }, { status: 401 });
  }

  // fire-and-forget lastUsedAt update
  void db.connectorToken
    .update({ where: { id: record.id }, data: { lastUsedAt: new Date() } })
    .catch(() => {});

  return NextResponse.json({ userId: record.userId, name: record.name });
}

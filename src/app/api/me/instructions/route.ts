import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * User-level agent preferences:
 *  GET  /api/me/instructions → { systemInstructions }
 *  POST /api/me/instructions { systemInstructions } → save (empty string clears)
 */
export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const row = await db.user.findUnique({ where: { id: user.id }, select: { systemInstructions: true } });
  return NextResponse.json({ systemInstructions: row?.systemInstructions ?? '' });
}

export async function POST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { systemInstructions?: string };
  const value = (body.systemInstructions ?? '').trim().slice(0, 8000) || null;
  await db.user.update({ where: { id: user.id }, data: { systemInstructions: value } });
  return NextResponse.json({ ok: true });
}

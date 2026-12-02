import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { getUsageSummary } from '@/lib/usage';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const summary = await getUsageSummary(user.id);
  if (!summary) return NextResponse.json({ error: 'User not found' }, { status: 404 });
  return NextResponse.json({ usage: summary });
}

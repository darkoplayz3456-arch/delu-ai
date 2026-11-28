import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { claimDaily } from '@/lib/credits';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const result = await claimDaily(user.id);
  if (!result.ok) return NextResponse.json({ error: result.error, nextClaimAt: result.nextClaimAt }, { status: 400 });
  return NextResponse.json({ ok: true, amount: result.amount, balance: result.balance });
}

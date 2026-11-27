import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { getWallet } from '@/lib/credits';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const wallet = await getWallet(user.id);
  if (!wallet) return NextResponse.json({ error: 'User not found' }, { status: 404 });
  return NextResponse.json({ wallet });
}

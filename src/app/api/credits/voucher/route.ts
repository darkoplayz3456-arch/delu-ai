import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { redeemVoucher } from '@/lib/credits';

export const runtime = 'nodejs';

interface VoucherBody {
  code?: string;
}

export async function POST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  let body: VoucherBody;
  try {
    body = (await req.json()) as VoucherBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const result = await redeemVoucher(user.id, body.code ?? '');
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json({ ok: true, credits: result.credits, balance: result.balance });
}

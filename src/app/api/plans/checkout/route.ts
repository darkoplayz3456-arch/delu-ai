import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { purchasePlan } from '@/lib/credits';

export const runtime = 'nodejs';

interface CheckoutBody {
  plan?: string;
}

/**
 * Mock checkout. In this sandbox there is no payment processor, so "buying"
 * a plan activates it instantly (30 days) and grants the plan credits.
 * Wire a real provider (Stripe/Razorpay) inside this route later.
 */
export async function POST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  let body: CheckoutBody;
  try {
    body = (await req.json()) as CheckoutBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const result = await purchasePlan(user.id, body.plan ?? '');
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json({ ok: true, plan: result.plan?.id, balance: result.balance });
}

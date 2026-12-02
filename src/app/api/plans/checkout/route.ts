import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { planDef } from '@/lib/usage-constants';

export const runtime = 'nodejs';
export const maxDuration = 30;

interface CheckoutBody {
  plan?: string;
}

const PLAN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

/**
 * Mock checkout (sandbox preview — no real payments). Validates the requested
 * plan and activates it instantly for 30 days by writing it to the user row.
 * Wire a real provider (Stripe/Razorpay) inside this route later; the client
 * only depends on the { ok, plan } response shape.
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

  const requested = (body.plan ?? '').toUpperCase();
  if (requested !== 'PRO' && requested !== 'MAX') {
    return NextResponse.json({ error: 'Choose the Pro or Max plan' }, { status: 400 });
  }

  const def = planDef(requested);

  // Mock checkout: activate instantly — no payment processor in this preview.
  await db.user.update({
    where: { id: user.id },
    data: {
      plan: def.id,
      planExpiresAt: new Date(Date.now() + PLAN_TTL_MS),
    },
  });

  return NextResponse.json({ ok: true, plan: def.id });
}

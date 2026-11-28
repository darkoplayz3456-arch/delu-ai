import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { SESSION_COOKIE, createSession, sessionCookieOptions } from '@/lib/auth';
import { canonicalGmail, checkSignupAllowed, networkFromRequest, validateGmailForAuth } from '@/lib/altguard';
import { MAX_OTP_ATTEMPTS, hashOtp } from '@/lib/otp';
import {
  SIGNUP_BONUS,
  applyReferral,
  generateUniqueReferralCode,
  grantCredits,
  seedVouchers,
} from '@/lib/credits';

export const runtime = 'nodejs';

interface OtpVerifyBody {
  email?: string;
  code?: string;
  mode?: 'signup' | 'login';
}

export async function POST(req: NextRequest) {
  let body: OtpVerifyBody;
  try {
    body = (await req.json()) as OtpVerifyBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const email = (body.email ?? '').trim().toLowerCase();
  const code = (body.code ?? '').replace(/\D/g, '');
  const mode = body.mode === 'signup' ? 'signup' : 'login';

  const emailError = validateGmailForAuth(email);
  if (emailError) return NextResponse.json({ error: emailError }, { status: 400 });
  if (code.length !== 6) return NextResponse.json({ error: 'Enter the 6-digit code' }, { status: 400 });

  const otp = await db.otpCode.findFirst({
    where: { email, purpose: mode, consumedAt: null },
    orderBy: { createdAt: 'desc' },
  });

  if (!otp) {
    return NextResponse.json({ error: 'No active code — request a new one.' }, { status: 400 });
  }
  if (otp.expiresAt.getTime() < Date.now()) {
    return NextResponse.json({ error: 'This code expired — request a new one.' }, { status: 400 });
  }
  if (otp.attempts >= MAX_OTP_ATTEMPTS) {
    return NextResponse.json(
      { error: 'Too many wrong attempts. Request a fresh code.' },
      { status: 429 },
    );
  }

  if (otp.codeHash !== hashOtp(code)) {
    await db.otpCode.update({ where: { id: otp.id }, data: { attempts: { increment: 1 } } });
    const left = MAX_OTP_ATTEMPTS - otp.attempts - 1;
    return NextResponse.json(
      { error: `Wrong code${left > 0 ? ` — ${left} attempt${left === 1 ? '' : 's'} left` : ''}` },
      { status: 400 },
    );
  }

  // The code is correct — consume it and proceed.
  await db.otpCode.update({ where: { id: otp.id }, data: { consumedAt: new Date() } });

  // The canonical email used for account lookup/creation.
  const canonical = canonicalGmail(email);

  let user =
    (await db.user.findUnique({ where: { email: canonical } })) ??
    (await db.user.findUnique({ where: { email } }));

  if (mode === 'signup') {
    if (user) {
      return NextResponse.json(
        { error: 'An account with this Gmail already exists. Sign in instead.' },
        { status: 409 },
      );
    }

    // parse signup payload from the OTP row
    let name: string | null = null;
    let passwordHash = '';
    let referralCode: string | null = null;
    try {
      const payload = otp.payload ? (JSON.parse(otp.payload) as { name?: string | null; passwordHash?: string; referral?: string | null }) : {};
      name = payload.name ?? null;
      passwordHash = payload.passwordHash ?? '';
      referralCode = payload.referral ?? null;
    } catch {
      /* malformed payload — treated as empty */
    }

    if (!passwordHash) {
      return NextResponse.json({ error: 'Signup data missing — start again.' }, { status: 400 });
    }

    const { ipHash, sharedNetwork } = networkFromRequest(req);
    const signupCheck = await checkSignupAllowed(ipHash, sharedNetwork);
    if (!signupCheck.ok) return NextResponse.json({ error: signupCheck.error }, { status: 429 });

    // resolve the referrer (by referral code)
    let referrerId: string | null = null;
    if (referralCode) {
      const referrer = await db.user.findUnique({ where: { referralCode } });
      if (referrer) referrerId = referrer.id;
    }

    user = await db.user.create({
      data: {
        email: canonical,
        name,
        passwordHash,
        credits: 0,
        referralCode: await generateUniqueReferralCode(),
        referredById: referrerId,
        ipHash,
        altFlagged: signupCheck.flagged ?? false,
      },
    });

    await seedVouchers();
    await grantCredits(user.id, 'signup_bonus', SIGNUP_BONUS, 'Welcome bonus');
    if (referrerId && referrerId !== user.id) {
      await applyReferral(user.id, referrerId);
    }
  } else {
    if (!user) {
      return NextResponse.json({ error: 'No account with this Gmail yet — create one first.' }, { status: 404 });
    }
  }

  user = (await db.user.findUnique({ where: { id: user.id } }))!;
  const { token, expiresAt } = await createSession(user.id);

  const res = NextResponse.json({
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      credits: user.credits,
      plan: user.plan,
      planExpiresAt: user.planExpiresAt?.toISOString() ?? null,
      referralCode: user.referralCode,
    },
    token,
  });
  res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions(expiresAt));
  return res;
}

import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { hashPassword } from '@/lib/auth';
import { OTP_TTL_MS, generateOtpCode, hashOtp } from '@/lib/otp';
import {
  canonicalGmail,
  checkOtpAllowed,
  checkSignupAllowed,
  networkFromRequest,
  validateGmailForAuth,
} from '@/lib/altguard';
import { sendOtpEmail, type OtpDelivery } from '@/lib/mailer';

export const runtime = 'nodejs';

interface OtpRequestBody {
  email?: string;
  mode?: 'signup' | 'login';
  name?: string;
  password?: string;
  referral?: string;
}

export async function POST(req: NextRequest) {
  let body: OtpRequestBody;
  try {
    body = (await req.json()) as OtpRequestBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const email = (body.email ?? '').trim().toLowerCase();
  const mode = body.mode === 'signup' ? 'signup' : 'login';
  const { ipHash, sharedNetwork } = networkFromRequest(req);

  const emailError = validateGmailForAuth(email);
  if (emailError) return NextResponse.json({ error: emailError }, { status: 400 });

  // -- signup pre-checks ------------------------------------------------
  if (mode === 'signup') {
    const password = body.password ?? '';
    if (password.length < 6) {
      return NextResponse.json({ error: 'Password must be at least 6 characters' }, { status: 400 });
    }
    if (password.length > 200) {
      return NextResponse.json({ error: 'Password is too long' }, { status: 400 });
    }

    const canonical = canonicalGmail(email);
    const users = await db.user.findMany({
      where: { OR: [{ email }, { email: canonical }] },
      select: { email: true },
    });
    if (users.length) {
      return NextResponse.json(
        { error: 'An account with this Gmail already exists. Sign in instead.' },
        { status: 409 },
      );
    }

    const signupCheck = await checkSignupAllowed(ipHash, sharedNetwork);
    if (!signupCheck.ok) return NextResponse.json({ error: signupCheck.error }, { status: 429 });
  } else {
    const user = await db.user.findFirst({
      where: { OR: [{ email }, { email: canonicalGmail(email) }] },
    });
    if (!user) {
      return NextResponse.json(
        { error: 'No account with this Gmail yet — create one first.' },
        { status: 404 },
      );
    }
  }

  // -- rate limits -------------------------------------------------------
  const otpCheck = await checkOtpAllowed(email, ipHash);
  if (!otpCheck.ok) return NextResponse.json({ error: otpCheck.error }, { status: 429 });

  // -- issue the code -----------------------------------------------------
  const code = generateOtpCode();
  const expiresAt = new Date(Date.now() + OTP_TTL_MS);

  // invalidate earlier unconsumed codes for this email
  await db.otpCode.updateMany({
    where: { email, purpose: mode, consumedAt: null },
    data: { consumedAt: new Date() },
  });

  await db.otpCode.create({
    data: {
      email,
      codeHash: hashOtp(code),
      purpose: mode,
      payload:
        mode === 'signup'
          ? JSON.stringify({
              name: (body.name ?? '').trim().slice(0, 80) || null,
              passwordHash: hashPassword(body.password ?? ''),
              referral: (body.referral ?? '').trim().toUpperCase() || null,
            })
          : null,
      ipHash,
      expiresAt,
    },
  });

  const delivery: OtpDelivery = await sendOtpEmail(email, code, mode);

  return NextResponse.json({
    ok: true,
    mode,
    delivery,
    expiresAt: expiresAt.toISOString(),
    // Sandbox preview: no SMTP creds are configured, so the code is surfaced
    // in-app. With RESEND_API_KEY set this field disappears.
    devCode: delivery === 'preview' ? code : undefined,
  });
}

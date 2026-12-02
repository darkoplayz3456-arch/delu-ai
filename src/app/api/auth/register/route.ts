import { NextResponse } from 'next/server';

export const runtime = 'nodejs';

/**
 * Direct password sign-up is disabled. Delu Ai only accepts verified real
 * Gmail accounts through the OTP flow:
 *   POST /api/auth/otp/request  { mode: "signup", ... }
 *   POST /api/auth/otp/verify   { mode: "signup", code }
 */
export async function POST() {
  return NextResponse.json(
    {
      error:
        'Direct sign-up is disabled. Use the verified Gmail OTP flow: POST /api/auth/otp/request then /api/auth/otp/verify.',
    },
    { status: 410 },
  );
}

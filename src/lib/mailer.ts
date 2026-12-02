/**
 * OTP delivery. When RESEND_API_KEY + RESEND_FROM are configured the code is
 * emailed for real; otherwise it falls back to "preview" delivery — the code
 * is returned to the client so the flow stays fully usable in the sandbox
 * preview (no SMTP credentials available there).
 */

export type OtpDelivery = 'email' | 'preview';

export function mailProviderConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY && process.env.RESEND_FROM);
}

export async function sendOtpEmail(email: string, code: string, purpose: 'signup' | 'login'): Promise<OtpDelivery> {
  if (!mailProviderConfigured()) return 'preview';
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        from: process.env.RESEND_FROM,
        to: [email],
        subject: `${code} is your Delu Ai verification code`,
        text:
          `Hey,\n\n${code} is your Delu Ai ${purpose === 'signup' ? 'sign up' : 'sign in'} code.\n` +
          `It expires in 10 minutes. Never share this code.\n\n` +
          `— Delu Ai, a PhysiX company by Chauhan Muzammil`,
      }),
    });
    return res.ok ? 'email' : 'preview';
  } catch {
    return 'preview';
  }
}

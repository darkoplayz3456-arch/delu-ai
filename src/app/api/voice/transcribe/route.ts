import { NextRequest } from 'next/server';
import ZAI from 'z-ai-web-dev-sdk';
import { getSessionUser } from '@/lib/auth';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const user = await getSessionUser(req);
    if (!user) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      });
    }

    const form = await req.formData();
    const file = form.get('audio') as File | null;
    if (!file) {
      return new Response(JSON.stringify({ error: 'Missing "audio" field' }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      });
    }

    const buf = Buffer.from(await file.arrayBuffer());
    if (buf.length === 0) {
      return new Response(JSON.stringify({ error: 'Empty audio recording' }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      });
    }
    const b64 = buf.toString('base64');

    const zai = await ZAI.create();
    const res = await zai.audio.asr.create({ file_base64: b64 });

    // Defensive extraction — the SDK response shape may vary.
    const payload = (res ?? {}) as {
      text?: string;
      data?: { text?: string };
    };
    const text =
      (payload.text ?? payload.data?.text ?? '').toString().trim();

    return new Response(JSON.stringify({ text }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  } catch (e) {
    const err = e as Error;
    return new Response(
      JSON.stringify({ error: err.message || 'Transcription failed' }),
      {
        status: 500,
        headers: { 'content-type': 'application/json' },
      },
    );
  }
}

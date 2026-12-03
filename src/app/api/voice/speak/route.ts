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

    const body = (await req.json().catch(() => null)) as
      | { text?: string }
      | null;
    const text = (body?.text ?? '').toString().trim();
    if (!text) {
      return new Response(JSON.stringify({ error: 'Missing "text" field' }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      });
    }

    // Cap the payload — TTS handles at most 4000 characters per request.
    const clipped = text.slice(0, 4000);

    const zai = await ZAI.create();
    const res = (await zai.audio.tts.create({
      input: clipped,
      speed: 1,
      response_format: 'mp3',
    })) as unknown as Response;

    const buf = Buffer.from(await (res as Response).arrayBuffer());
    if (buf.length === 0) {
      return new Response(JSON.stringify({ error: 'Empty audio from TTS' }), {
        status: 502,
        headers: { 'content-type': 'application/json' },
      });
    }

    return new Response(buf as unknown as BodyInit, {
      status: 200,
      headers: {
        'content-type': 'audio/mpeg',
        'cache-control': 'no-store',
      },
    });
  } catch (e) {
    const err = e as Error;
    return new Response(
      JSON.stringify({ error: err.message || 'Speech synthesis failed' }),
      {
        status: 500,
        headers: { 'content-type': 'application/json' },
      },
    );
  }
}

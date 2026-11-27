import { NextRequest } from 'next/server';
import { runCode } from '@/lib/sandbox';
import type { SandboxLanguage } from '@/lib/types';

export const runtime = 'nodejs';
export const maxDuration = 120;

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { language?: string; code?: string };
    const language: SandboxLanguage = body.language === 'python' ? 'python' : 'javascript';
    const result = await runCode(language, body.code ?? '');
    return new Response(JSON.stringify(result), {
      headers: { 'content-type': 'application/json' },
    });
  } catch (e) {
    return new Response(
      JSON.stringify({ ok: false, stdout: '', stderr: '', durationMs: 0, error: e instanceof Error ? e.message : 'Sandbox error' }),
      { status: 500, headers: { 'content-type': 'application/json' } }
    );
  }
}

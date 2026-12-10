import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Lightweight reachability probe for the built-in engine (internal-api.z.ai).
 *
 * The engine's endpoint lives on the preview network's private range —
 * reachable inside the Open Claude sandbox, unreachable from external
 * deployments (e.g. Vercel). No real credentials are sent; ANY HTTP response
 * (even 401/403) proves the network path is up, while DNS/connection failures
 * mean the built-in engine is offline on this deployment and the user should
 * connect their own provider key instead.
 */
export async function GET() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3_000);
  try {
    const res = await fetch('https://internal-api.z.ai/v1/models', {
      method: 'GET',
      signal: controller.signal,
      headers: { authorization: 'Bearer ping', 'user-agent': 'OpenClaude-StatusProbe/1' },
      cache: 'no-store',
    });
    clearTimeout(timer);
    void res.body?.cancel().catch(() => {});
    return NextResponse.json({ online: true, status: res.status });
  } catch {
    clearTimeout(timer);
    return NextResponse.json({ online: false });
  }
}

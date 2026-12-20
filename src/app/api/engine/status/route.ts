import { NextResponse } from 'next/server';
import { builtInEngineOnline } from '@/lib/providers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Lightweight status probe for the built-in engine (internal-api.z.ai).
 *
 * The engine's endpoint lives on the preview network's private range —
 * reachable inside the Android Agent sandbox, unreachable from external
 * deployments (e.g. Vercel). No real credentials are sent; ANY HTTP response
 * (even 401/403) proves the network path is up.
 *
 * When the engine is offline but an NVIDIA NIM deployment key exists, chat is
 * auto-routed to NVIDIA — surfaced here so the UI can show a live badge.
 */
export async function GET() {
  const online = await builtInEngineOnline();
  const nvidiaConfigured = Boolean((process.env.NVIDIA_API_KEY ?? '').trim());
  return NextResponse.json({
    online,
    fallback: !online && nvidiaConfigured ? 'nvidia' : null,
  });
}

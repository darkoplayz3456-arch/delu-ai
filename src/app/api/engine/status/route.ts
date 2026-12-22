import { NextResponse } from 'next/server';
import { getSecret } from '@/lib/secrets';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Lightweight status probe for the built-in cloud engine (PhysiX Cloud).
 *
 * Pings the managed gateway's model catalog with the deployment key (3s
 * timeout, cached for 45s). The UI shows a live Online/Offline badge without
 * leaking any vendor branding — the response only carries `online` + `label`.
 */
const cache: { at: number; online: boolean } = { at: 0, online: false };

export async function GET() {
  if (Date.now() - cache.at < 45_000) {
    return NextResponse.json({ online: cache.online, label: 'PhysiX Cloud' });
  }
  const key = getSecret('NVIDIA_API_KEY');
  if (!key) {
    cache.at = Date.now();
    cache.online = false;
    return NextResponse.json({ online: false, label: 'PhysiX Cloud' });
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3_000);
  let online = false;
  try {
    const res = await fetch('https://integrate.api.nvidia.com/v1/models', {
      method: 'GET',
      signal: controller.signal,
      headers: { authorization: `Bearer ${key}` },
      cache: 'no-store',
    });
    void res.body?.cancel().catch(() => {});
    online = res.ok;
  } catch {
    online = false;
  }
  clearTimeout(timer);
  cache.at = Date.now();
  cache.online = online;
  return NextResponse.json({ online, label: 'PhysiX Cloud' });
}

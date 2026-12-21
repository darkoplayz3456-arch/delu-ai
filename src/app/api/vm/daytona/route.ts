import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { getDaytonaKey, saveDaytonaKey, clearDaytonaKey, verifyDaytonaKey } from '@/lib/daytona';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Cloud sandbox (Daytona) configuration.
 * GET  — is a key configured (env or saved)? Never returns the key itself.
 * POST — save / clear the deployment key and verify it against the API.
 */
export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const { source } = await getDaytonaKey();
  return NextResponse.json({ enabled: source !== 'none', source });
}

export async function POST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  let body: { apiKey?: string; clear?: boolean };
  try {
    body = (await req.json()) as { apiKey?: string; clear?: boolean };
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (body.clear) {
    await clearDaytonaKey().catch(() => {});
    return NextResponse.json({ ok: true, enabled: false, source: 'none' });
  }

  const key = (body.apiKey ?? '').trim();
  if (!key) return NextResponse.json({ error: 'API key is required' }, { status: 400 });

  const check = await verifyDaytonaKey(key);
  if (!check.ok) {
    return NextResponse.json({ error: `Key rejected: ${check.error ?? 'unknown error'}` }, { status: 400 });
  }

  await saveDaytonaKey(key);
  return NextResponse.json({ ok: true, enabled: true, source: 'db' });
}

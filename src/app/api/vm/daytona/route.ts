import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { getDaytonaKey, saveDaytonaKey, clearDaytonaKey, verifyDaytonaKey } from '@/lib/daytona';
import { ensureSandboxPool, recycleAll, recycleTelemetry } from '@/lib/vm-recycler';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * Cloud sandbox (Daytona) configuration + pool surface.
 * GET                — is a key configured (env or saved)? Never returns the key itself.
 * GET  ?action=pool  — live recycle-pool telemetry (boots the pool singleton if needed).
 * POST {apiKey|clear}— save / clear the deployment key and verify it against the API.
 * POST {action:'recycle'} — manual recycle pass: deletes idle-stale sandboxes,
 *                           tops the pool back up (personal app: any authed user).
 */
export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const action = req.nextUrl.searchParams.get('action');
  if (action === 'pool') {
    // Boot the pool singleton (idempotent) so the numbers are real, then report.
    const pool = await ensureSandboxPool();
    return NextResponse.json({ ok: true, pool });
  }

  const { source } = await getDaytonaKey();
  return NextResponse.json({ enabled: source !== 'none', source });
}

export async function POST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  let body: { apiKey?: string; clear?: boolean; action?: string };
  try {
    body = (await req.json()) as { apiKey?: string; clear?: boolean; action?: string };
  } catch {
    body = {};
  }

  if (body.action === 'recycle') {
    const pool = await recycleAll({ force: true });
    return NextResponse.json({ ok: !pool.lastError, pool });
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

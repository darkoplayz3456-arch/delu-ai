import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { deployToVercel } from '@/lib/vercel';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * TEMPORARY one-off ops route (removed right after cutover verification).
 * Token-gated: header x-ops-token must equal env RUNTIME_OPS_TOKEN.
 *
 * GET  ?action=status   — proves which database the deployment is running on
 *                         (sqlite vs postgres) + row counts.
 * POST ?action=redeploy — redeploys EVERY hosted site through the Vercel
 *                         pipeline (REDEPLOY EVERYTHING after the cutover).
 */
function authorized(req: NextRequest): boolean {
  const token = process.env.RUNTIME_OPS_TOKEN ?? '';
  if (!token) return false;
  const given = req.headers.get('x-ops-token') ?? '';
  if (given.length !== token.length) return false;
  let diff = 0;
  for (let i = 0; i < token.length; i++) diff |= given.charCodeAt(i) ^ token.charCodeAt(i);
  return diff === 0;
}

export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const action = req.nextUrl.searchParams.get('action') ?? 'status';
  if (action !== 'status') return NextResponse.json({ error: 'Unknown action' }, { status: 400 });

  let isPostgres = false;
  let version: unknown = null;
  try {
    const rows = await db.$queryRawUnsafe<{ v: string; db: string }[]>(
      'SELECT version() AS v, current_database() AS db',
    );
    isPostgres = Array.isArray(rows) && rows.length > 0;
    version = rows?.[0] ?? null;
  } catch {
    isPostgres = false;
  }
  const users = await db.user.count().catch(() => -1);
  const sites = await db.hostedSite.count().catch(() => -1);
  const convos = await db.conversation.count().catch(() => -1);
  const msgs = await db.message.count().catch(() => -1);
  return NextResponse.json({
    isPostgres,
    version,
    counts: { users, sites, convos, msgs },
  });
}

export async function POST(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const action = req.nextUrl.searchParams.get('action') ?? 'redeploy';
  if (action !== 'redeploy') return NextResponse.json({ error: 'Unknown action' }, { status: 400 });

  const sites = await db.hostedSite.findMany({
    where: { status: 'ACTIVE' },
    orderBy: { updatedAt: 'asc' },
  });
  const results: { slug: string; ok: boolean; url?: string; error?: string }[] = [];
  for (const site of sites) {
    try {
      const r = await deployToVercel(site.userId, site.id, site.slug);
      results.push({ slug: site.slug, ok: r.ok, url: r.url, error: r.error });
    } catch (e) {
      results.push({ slug: site.slug, ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  }
  const okCount = results.filter((r) => r.ok).length;
  return NextResponse.json({ total: sites.length, ok: okCount, results });
}

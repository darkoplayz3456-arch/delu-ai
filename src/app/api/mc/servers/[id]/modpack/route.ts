import { NextResponse } from 'next/server';
import { mcEvent, MC_STATUS } from '@/lib/mc';
import { requireMcUser, requireMcAdmin } from '@/lib/mc-auth';
import { db } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

async function loadOwned(id: string, req: Request) {
  const adminAuth = await requireMcAdmin(req).catch(() => ({ actor: null, res: null }) as { actor: null; res: null });
  if (adminAuth.actor) return { server: await db.mcServer.findUnique({ where: { id } }), res: null as null };
  const auth = await requireMcUser(req);
  if (!auth.actor) return { server: null, res: auth.res };
  const server = await db.mcServer.findFirst({ where: { id, userId: auth.actor.id, status: { not: MC_STATUS.DELETED } } });
  return { server, res: null as null };
}

/** GET /api/mc/servers/[id]/modpack — latest install job + assigned pack. */
export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const owned = await loadOwned(id, req);
  if (owned.res) return owned.res;
  if (!owned.server) return NextResponse.json({ error: 'Server not found' }, { status: 404 });
  const job = await db.mcInstallJob.findFirst({ where: { serverId: id }, orderBy: { createdAt: 'desc' } });
  return NextResponse.json({
    type: owned.server.type,
    modpackSlug: owned.server.modpackSlug,
    modpackVersion: owned.server.modpackVersion,
    job: job
      ? { id: job.id, slug: job.slug, title: job.title, status: job.status, progress: job.progress, message: job.message, createdAt: job.createdAt.toISOString() }
      : null,
  });
}

/** POST /api/mc/servers/[id]/modpack — queue a Modrinth modpack install. */
export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const owned = await loadOwned(id, req);
  if (owned.res) return owned.res;
  if (!owned.server) return NextResponse.json({ error: 'Server not found' }, { status: 404 });

  let body: { slug?: string; versionId?: string; title?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid body' }, { status: 400 });
  }
  const slug = (body.slug ?? '').trim();
  const versionId = (body.versionId ?? '').trim();
  if (!/^[a-z0-9_-]{2,64}$/.test(slug) || !/^[A-Za-z0-9_-]{6,40}$/.test(versionId)) {
    return NextResponse.json({ error: 'bad modpack identifiers' }, { status: 400 });
  }
  const activeJob = await db.mcInstallJob.findFirst({
    where: { serverId: id, status: { in: ['queued', 'building', 'uploading'] } },
  });
  if (activeJob) return NextResponse.json({ error: 'An install job is already running for this server' }, { status: 429 });

  const job = await db.mcInstallJob.create({
    data: { serverId: id, slug, versionId, title: (body.title ?? slug).slice(0, 80), status: 'queued' },
  });
  await db.mcServer.update({ where: { id }, data: { modpackSlug: slug, modpackVersion: versionId } });
  await mcEvent(id, 'admin', `modpack install queued: ${slug} (${versionId})`);
  return NextResponse.json({ ok: true, jobId: job.id }, { status: 201 });
}

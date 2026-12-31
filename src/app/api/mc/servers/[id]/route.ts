import { NextResponse } from 'next/server';
import { syncServer, kickProvision, startServer, stopServer, restartServer, deleteServer, renewServer, setServerFlags, serializeServer, mcEvent, MC_STATUS } from '@/lib/mc';
import { requireMcUser, requireMcAdmin } from '@/lib/mc-auth';
import { db } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

async function loadOwned(id: string, req: Request) {
  const adminAuth = await requireMcAdmin(req).catch(() => ({ actor: null, res: null }) as { actor: null; res: null });
  if (adminAuth.actor) {
    const s = await db.mcServer.findUnique({
      where: { id },
      include: { plan: { select: { displayName: true, slug: true, ramMb: true, cpu: true, diskGb: true, maxPlayers: true } }, node: { select: { name: true } } },
    });
    return { server: s, isAdmin: true };
  }
  const auth = await requireMcUser(req);
  if (!auth.actor) return { server: null as null, isAdmin: false, res: auth.res };
  const s = await db.mcServer.findFirst({
    where: { id, userId: auth.actor.id, status: { not: MC_STATUS.DELETED } },
    include: { plan: { select: { displayName: true, slug: true, ramMb: true, cpu: true, diskGb: true, maxPlayers: true } }, node: { select: { name: true } } },
  });
  return { server: s, isAdmin: false };
}

/** GET /api/mc/servers/[id] — live detail; drives provisioning + status sync. */
export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const owned = await loadOwned(id, req);
  if ('res' in owned && owned.res) return owned.res;
  if (!owned.server) return NextResponse.json({ error: 'Server not found' }, { status: 404 });

  const server = owned.server;
  if (server.status === MC_STATUS.PROVISIONING || (server.status === MC_STATUS.RUNNING && server.provisionStep !== 'ready')) {
    kickProvision(server.id);
  }
  await syncServer(server.id);

  const fresh = await db.mcServer.findUnique({
    where: { id: server.id },
    include: {
      plan: { select: { displayName: true, slug: true, ramMb: true, cpu: true, diskGb: true, maxPlayers: true } },
      node: { select: { name: true } },
      events: { orderBy: { createdAt: 'desc' }, take: 12 },
    },
  });
  if (!fresh) return NextResponse.json({ error: 'Server not found' }, { status: 404 });

  return NextResponse.json({
    server: serializeServer(fresh),
    events: fresh.events.map((e) => ({ id: e.id, kind: e.kind, message: e.message, createdAt: e.createdAt.toISOString() })),
    viewerIsAdmin: owned.isAdmin,
  });
}

/** POST /api/mc/servers/[id] — lifecycle actions on a server. */
export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const owned = await loadOwned(id, req);
  if ('res' in owned && owned.res) return owned.res;
  if (!owned.server) return NextResponse.json({ error: 'Server not found' }, { status: 404 });

  let body: { action?: string; onlineMode?: boolean; motd?: boolean | string; autoRenew?: boolean; days?: number };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }

  const server = owned.server;
  const admin = owned.isAdmin;
  const action = body.action ?? '';

  switch (action) {
    case 'start': {
      if (server.status === MC_STATUS.PROVISIONING) return NextResponse.json({ ok: true, note: 'already provisioning' });
      const r = await startServer(server.id);
      return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: 400 });
    }
    case 'stop': {
      const r = await stopServer(server.id);
      return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: 400 });
    }
    case 'restart': {
      const r = await restartServer(server.id);
      return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: 400 });
    }
    case 'renew': {
      const r = await renewServer(server.id, admin);
      return r.ok ? NextResponse.json({ ok: true, expiresAt: r.expiresAt?.toISOString() }) : NextResponse.json({ error: r.error }, { status: 400 });
    }
    case 'settings': {
      const patch: { onlineMode?: boolean; motd?: string; autoRenew?: boolean } = {};
      if (typeof body.onlineMode === 'boolean') patch.onlineMode = body.onlineMode;
      if (typeof body.motd === 'string') patch.motd = body.motd;
      if (typeof body.autoRenew === 'boolean') patch.autoRenew = body.autoRenew;
      if (Object.keys(patch).length === 0) return NextResponse.json({ error: 'nothing to update' }, { status: 400 });
      const r = await setServerFlags(server.id, patch);
      if (r.ok) await mcEvent(server.id, 'admin', `settings updated: ${Object.keys(patch).join(', ')}`);
      return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: 400 });
    }
    case 'delete': {
      const r = await deleteServer(server.id);
      return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: 400 });
    }
    case 'retry': {
      // Clear an ERROR state and replay the whole idempotent pipeline from create.
      await db.mcServer.update({
        where: { id: server.id },
        data: { status: MC_STATUS.PROVISIONING, provisionStep: 'create', errorMsg: null, statusMessage: 'retrying provisioning…' },
      });
      await mcEvent(server.id, 'provision', 'manual retry after error — replaying pipeline');
      kickProvision(server.id);
      return NextResponse.json({ ok: true });
    }
    case 'suspend': {
      if (!admin) return NextResponse.json({ error: 'Super admin only' }, { status: 403 });
      await stopServer(server.id).catch(() => {});
      await db.mcServer.update({ where: { id: server.id }, data: { status: MC_STATUS.SUSPENDED, adminLocked: true, statusMessage: 'suspended by admin' } });
      await mcEvent(server.id, 'admin', 'suspended by super admin');
      return NextResponse.json({ ok: true });
    }
    case 'unlock': {
      if (!admin) return NextResponse.json({ error: 'Super admin only' }, { status: 403 });
      await db.mcServer.update({ where: { id: server.id }, data: { adminLocked: false, statusMessage: 'unlocked' } });
      await mcEvent(server.id, 'admin', 'unlocked by super admin');
      return NextResponse.json({ ok: true });
    }
    case 'extend': {
      if (!admin) return NextResponse.json({ error: 'Super admin only' }, { status: 403 });
      const days = Math.max(1, Math.min(365, Math.floor(body.days ?? 7)));
      const server2 = await db.mcServer.findUnique({ where: { id: server.id } });
      const base = server2 && server2.expiresAt.getTime() > Date.now() ? server2.expiresAt : new Date();
      const expiresAt = new Date(base.getTime() + days * 24 * 3600_000);
      await db.mcServer.update({ where: { id: server.id }, data: { expiresAt } });
      await mcEvent(server.id, 'admin', `expiry extended ${days} days by admin → ${expiresAt.toISOString().slice(0, 10)}`);
      return NextResponse.json({ ok: true, expiresAt: expiresAt.toISOString() });
    }
    default:
      return NextResponse.json({ error: `Unknown action "${action}"` }, { status: 400 });
  }
}

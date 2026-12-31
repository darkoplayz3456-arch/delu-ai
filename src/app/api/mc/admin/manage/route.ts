import { NextResponse } from 'next/server';
import { adminExec, mcEvent } from '@/lib/mc';
import { requireMcAdmin } from '@/lib/mc-auth';
import { db } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface PlanInput {
  id?: string;
  slug?: string;
  displayName?: string;
  blurb?: string;
  cpu?: number;
  ramMb?: number;
  diskGb?: number;
  maxPlayers?: number;
  durationDays?: number;
  maxServersPerUser?: number;
  priceLabel?: string;
  features?: string[];
  sort?: number;
  active?: boolean;
}

interface NodeInput {
  id?: string;
  name?: string;
  region?: string;
  snapshot?: string;
  capacity?: number;
  status?: string;
  note?: string;
}

function planData(p: PlanInput): Record<string, unknown> | null {
  if (!p.displayName || !p.slug) return null;
  if (!/^[a-z0-9-]{2,24}$/.test(p.slug)) return null;
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.floor(v)));
  return {
    slug: p.slug,
    displayName: p.displayName.slice(0, 40),
    blurb: (p.blurb ?? '').slice(0, 160),
    cpu: clamp(p.cpu ?? 1, 1, 8),
    ramMb: clamp(p.ramMb ?? 1024, 512, 8192),
    diskGb: clamp(p.diskGb ?? 8, 4, 40),
    maxPlayers: clamp(p.maxPlayers ?? 10, 2, 200),
    durationDays: clamp(p.durationDays ?? 7, 1, 365),
    maxServersPerUser: clamp(p.maxServersPerUser ?? 1, 1, 5),
    priceLabel: (p.priceLabel ?? 'Free').slice(0, 20),
    featuresJson: JSON.stringify((p.features ?? []).slice(0, 8).map((f) => String(f).slice(0, 60))),
    sort: clamp(p.sort ?? 10, 0, 100),
    ...(p.active !== undefined ? { active: !!p.active } : {}),
  };
}

function nodeData(n: NodeInput): Record<string, unknown> | null {
  if (!n.name || !/^[a-z0-9][a-z0-9-]{1,31}$/.test(n.name)) return null;
  const statuses = ['ACTIVE', 'DRAINING', 'OFFLINE'];
  return {
    name: n.name,
    region: (n.region ?? '').slice(0, 40),
    snapshot: (n.snapshot ?? 'daytona-large').slice(0, 60),
    capacity: Math.max(1, Math.min(50, Math.floor(n.capacity ?? 4))),
    status: statuses.includes(n.status ?? '') ? n.status : 'ACTIVE',
    note: (n.note ?? '').slice(0, 200) || null,
  };
}

/**
 * POST /api/mc/admin/manage — super-admin mutations:
 *   plan.create / plan.update / plan.delete / node.create / node.update /
 *   node.delete / server.exec (root shell into a server sandbox).
 */
export async function POST(req: Request) {
  const auth = await requireMcAdmin(req);
  if (!auth.actor) return auth.res;

  let body: { op?: string; plan?: PlanInput; node?: NodeInput; serverId?: string; command?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid body' }, { status: 400 });
  }

  const op = body.op ?? '';

  switch (op) {
    case 'plan.create': {
      const data = planData(body.plan ?? {});
      if (!data) return NextResponse.json({ error: 'Plan needs a slug (a-z0-9-) and a display name' }, { status: 400 });
      try {
        const created = await db.mcPlan.create({ data: data as never });
        return NextResponse.json({ ok: true, id: created.id });
      } catch (e) {
        return NextResponse.json({ error: `create failed (slug taken?): ${e instanceof Error ? e.message.slice(0, 120) : ''}` }, { status: 400 });
      }
    }
    case 'plan.update': {
      if (!body.plan?.id) return NextResponse.json({ error: 'plan id required' }, { status: 400 });
      const data = planData(body.plan);
      if (!data) return NextResponse.json({ error: 'invalid plan payload' }, { status: 400 });
      try {
        await db.mcPlan.update({ where: { id: body.plan.id }, data: data as never });
        return NextResponse.json({ ok: true });
      } catch {
        return NextResponse.json({ error: 'plan update failed' }, { status: 400 });
      }
    }
    case 'plan.delete': {
      if (!body.plan?.id) return NextResponse.json({ error: 'plan id required' }, { status: 400 });
      const inUse = await db.mcServer.count({ where: { planId: body.plan.id, status: { not: 'DELETED' } } });
      if (inUse > 0) return NextResponse.json({ error: `${inUse} server(s) still use this plan` }, { status: 400 });
      await db.mcPlan.delete({ where: { id: body.plan.id } }).catch(() => {});
      return NextResponse.json({ ok: true });
    }
    case 'node.create': {
      const data = nodeData(body.node ?? {});
      if (!data) return NextResponse.json({ error: 'Node needs a name (a-z0-9-)' }, { status: 400 });
      try {
        const created = await db.mcNode.create({ data: data as never });
        return NextResponse.json({ ok: true, id: created.id });
      } catch (e) {
        return NextResponse.json({ error: `create failed (name taken?): ${e instanceof Error ? e.message.slice(0, 120) : ''}` }, { status: 400 });
      }
    }
    case 'node.update': {
      if (!body.node?.id) return NextResponse.json({ error: 'node id required' }, { status: 400 });
      const data = nodeData(body.node);
      if (!data) return NextResponse.json({ error: 'invalid node payload' }, { status: 400 });
      await db.mcNode.update({ where: { id: body.node.id }, data: data as never }).catch(() => {});
      return NextResponse.json({ ok: true });
    }
    case 'node.delete': {
      if (!body.node?.id) return NextResponse.json({ error: 'node id required' }, { status: 400 });
      const inUse = await db.mcServer.count({ where: { nodeId: body.node.id, status: { in: ['PROVISIONING', 'RUNNING'] } } });
      if (inUse > 0) return NextResponse.json({ error: `${inUse} server(s) still scheduled here` }, { status: 400 });
      await db.mcNode.delete({ where: { id: body.node.id } }).catch(() => {});
      return NextResponse.json({ ok: true });
    }
    case 'server.exec': {
      if (!body.serverId || !body.command) return NextResponse.json({ error: 'serverId + command required' }, { status: 400 });
      const r = await adminExec(body.serverId, body.command);
      return NextResponse.json({ ok: r.ok, output: r.output || (r.error ? `error: ${r.error}` : '(no output)'), error: r.error });
    }
    case 'server.history': {
      if (!body.serverId) return NextResponse.json({ error: 'serverId required' }, { status: 400 });
      const events = await db.mcEvent.findMany({ where: { serverId: body.serverId }, orderBy: { createdAt: 'desc' }, take: 50 });
      return NextResponse.json({ ok: true, events: events.map((e) => ({ id: e.id, kind: e.kind, message: e.message, createdAt: e.createdAt.toISOString() })) });
    }
    default:
      return NextResponse.json({ error: `Unknown op "${op}"` }, { status: 400 });
  }
}

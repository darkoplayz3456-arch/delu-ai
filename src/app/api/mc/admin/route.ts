import { NextResponse } from 'next/server';
import { kickStaleProvisions, ensureMcPlans, MC_LABEL } from '@/lib/mc';
import { listDaytonaSandboxes, getDaytonaKey } from '@/lib/daytona';
import { requireMcAdmin } from '@/lib/mc-auth';
import { db } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/mc/admin — the whole MC control room: fleet stats, nodes with live
 * Daytona sandbox telemetry, plans, every server (with owner), recent events.
 */
export async function GET(req: Request) {
  const auth = await requireMcAdmin(req);
  if (!auth.actor) return auth.res;

  await ensureMcPlans();
  await kickStaleProvisions();

  const [nodes, plans, servers, events] = await Promise.all([
    db.mcNode.findMany({
      orderBy: { createdAt: 'asc' },
      include: { _count: { select: { servers: { where: { status: { in: ['PROVISIONING', 'RUNNING', 'STOPPED'] } } } } } },
    }),
    db.mcPlan.findMany({ orderBy: { sort: 'asc' } }),
    db.mcServer.findMany({
      where: { status: { not: 'DELETED' } },
      include: {
        user: { select: { email: true, name: true } },
        plan: { select: { displayName: true, slug: true, ramMb: true, cpu: true, maxPlayers: true } },
        node: { select: { name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    }),
    db.mcEvent.findMany({ orderBy: { createdAt: 'desc' }, take: 40, include: { server: { select: { name: true } } } }),
  ]);

  // Live Daytona telemetry for every MC-labeled sandbox (node health).
  const { key } = await getDaytonaKey();
  let sandboxes: Array<{ id: string; name?: string; state?: string; cpu?: number; memory?: number; disk?: number; serverName?: string }> = [];
  let daytonaOk = false;
  if (key) {
    const list = await listDaytonaSandboxes();
    daytonaOk = list !== null;
    const mcSbx = (list ?? []).filter((s) => s.labels?.[MC_LABEL]);
    const bySandboxId = new Map(servers.filter((s) => s.sandboxId).map((s) => [s.sandboxId as string, s.name]));
    sandboxes = mcSbx.map((s) => ({
      id: s.id ?? '',
      name: s.name,
      state: s.state,
      cpu: s.cpu,
      memory: s.memory,
      disk: s.disk,
      serverName: bySandboxId.get(s.id ?? '') ?? '(unknown)',
    }));
  }

  const stats = {
    total: servers.length,
    running: servers.filter((s) => s.status === 'RUNNING').length,
    provisioning: servers.filter((s) => s.status === 'PROVISIONING').length,
    stopped: servers.filter((s) => s.status === 'STOPPED').length,
    suspended: servers.filter((s) => s.status === 'SUSPENDED').length,
    errored: servers.filter((s) => s.status === 'ERROR').length,
    playersCapacity: servers.filter((s) => s.status === 'RUNNING').reduce((acc, s) => acc + (s.plan?.maxPlayers ?? 0), 0),
    daytonaOk,
  };

  return NextResponse.json({
    stats,
    nodes: nodes.map((n) => ({
      id: n.id,
      name: n.name,
      region: n.region,
      snapshot: n.snapshot,
      capacity: n.capacity,
      status: n.status,
      note: n.note,
      used: n._count.servers,
    })),
    plans: plans.map((p) => {
      let features: string[] = [];
      try {
        features = JSON.parse(p.featuresJson) as string[];
      } catch {
        /* default */
      }
      return { ...p, features, inUse: servers.filter((s) => s.planId === p.id && s.status !== 'DELETED').length };
    }),
    servers: servers.map((s) => ({
      id: s.id,
      name: s.name,
      ownerEmail: s.user.email,
      ownerName: s.user.name,
      planName: s.plan?.displayName ?? null,
      status: s.status,
      statusMessage: s.statusMessage,
      sandboxId: s.sandboxId,
      tunnelAddress: s.tunnelAddress,
      nodeId: s.nodeId,
      nodeName: s.node?.name ?? null,
      autoRenew: s.autoRenew,
      adminLocked: s.adminLocked,
      provisionStep: s.provisionStep,
      errorMsg: s.errorMsg,
      expiresAt: s.expiresAt.toISOString(),
      renewalCount: s.renewalCount,
      maxPlayers: s.plan?.maxPlayers ?? null,
      createdAt: s.createdAt.toISOString(),
    })),
    events: events.map((e) => ({ id: e.id, serverName: e.server?.name ?? '(deleted)', kind: e.kind, message: e.message, createdAt: e.createdAt.toISOString() })),
    sandboxes,
  });
}

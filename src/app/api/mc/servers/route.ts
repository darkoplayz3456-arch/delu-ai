import { NextResponse } from 'next/server';
import { createServer, kickStaleProvisions, kickProvision, serializeServer, MC_STATUS } from '@/lib/mc';
import { requireMcUser } from '@/lib/mc-auth';
import { db } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/mc/servers — the signed-in user's hosting dashboard rows. */
export async function GET(req: Request) {
  const auth = await requireMcUser(req);
  if (!auth.actor) return auth.res;

  await kickStaleProvisions();
  const servers = await db.mcServer.findMany({
    where: { userId: auth.actor.id, status: { not: MC_STATUS.DELETED } },
    include: { plan: { select: { displayName: true, slug: true, ramMb: true, cpu: true, diskGb: true, maxPlayers: true } }, node: { select: { name: true } } },
    orderBy: { createdAt: 'desc' },
  });

  // Resume provisioning for any server stuck mid-build.
  for (const s of servers) {
    if (s.status === MC_STATUS.PROVISIONING) kickProvision(s.id);
  }

  return NextResponse.json({ servers: servers.map(serializeServer) });
}

/** POST /api/mc/servers — create a new MC server (plan + name). */
export async function POST(req: Request) {
  const auth = await requireMcUser(req);
  if (!auth.actor) return auth.res;

  let body: { planId?: string; name?: string };
  try {
    body = (await req.json()) as { planId?: string; name?: string };
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }
  if (!body.planId || !body.name) {
    return NextResponse.json({ error: 'planId and name are required' }, { status: 400 });
  }

  const created = await createServer(auth.actor, body.planId, body.name);
  if ('error' in created) {
    return NextResponse.json({ error: created.error }, { status: created.status });
  }
  return NextResponse.json({ id: created.id }, { status: 201 });
}

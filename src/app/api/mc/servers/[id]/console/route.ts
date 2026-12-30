import { NextResponse } from 'next/server';
import { readConsole, sendConsoleCommand, MC_STATUS } from '@/lib/mc';
import { requireMcUser, requireMcAdmin } from '@/lib/mc-auth';
import { db } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

async function loadOwned(id: string, req: Request) {
  const adminAuth = await requireMcAdmin(req).catch(() => ({ actor: null, res: null }) as { actor: null; res: null });
  if (adminAuth.actor) {
    return { res: null as null, server: await db.mcServer.findUnique({ where: { id } }) };
  }
  const auth = await requireMcUser(req);
  if (!auth.actor) return { res: auth.res, server: null as null };
  const server = await db.mcServer.findFirst({ where: { id, userId: auth.actor.id, status: { not: MC_STATUS.DELETED } } });
  return { res: null, server };
}

/** GET /api/mc/servers/[id]/console — capture the mc + playit panes. */
export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const owned = await loadOwned(id, req);
  if (owned.res) return owned.res;
  if (!owned.server) return NextResponse.json({ error: 'Server not found' }, { status: 404 });
  try {
    const snap = await readConsole(owned.server.id);
    return NextResponse.json(snap);
  } catch {
    return NextResponse.json({ mc: '', playit: '', claimUrl: owned.server.tunnelClaimUrl, tunnelAddress: owned.server.tunnelAddress, serverRunning: false });
  }
}

/** POST /api/mc/servers/[id]/console — send a command to the server console. */
export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const owned = await loadOwned(id, req);
  if (owned.res) return owned.res;
  if (!owned.server) return NextResponse.json({ error: 'Server not found' }, { status: 404 });

  let body: { command?: string };
  try {
    body = (await req.json()) as { command?: string };
  } catch {
    return NextResponse.json({ error: 'Invalid body' }, { status: 400 });
  }
  if (!body.command) return NextResponse.json({ error: 'command required' }, { status: 400 });

  const r = await sendConsoleCommand(owned.server.id, body.command);
  return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: 400 });
}

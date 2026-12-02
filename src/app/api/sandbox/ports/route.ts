import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { listDevServers, startDevServer, stopDevServer, DEV_PORT_MIN, DEV_PORT_MAX } from '@/lib/sandbox';

export const runtime = 'nodejs';

/** Lists agent-run dev servers in the sandbox workspace. */
export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const servers = await listDevServers();
  return NextResponse.json({
    servers,
    portRange: { min: DEV_PORT_MIN, max: DEV_PORT_MAX },
  });
}

/** Starts a dev server (same guardrails as the agent tool). */
export async function POST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { command?: string; port?: number };
  const result = await startDevServer(String(body.command ?? ''), Number(body.port ?? 0));
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json({ server: result.info });
}

/** Stops a dev server by port. */
export async function DELETE(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const port = Number(req.nextUrl.searchParams.get('port') ?? 0);
  const result = await stopDevServer(port);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json({ ok: true });
}

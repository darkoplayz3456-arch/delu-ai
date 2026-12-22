import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { daytonaKeepAlive } from '@/lib/daytona';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/vm/keepalive — heartbeat that keeps the user's Daytona cloud VM
 * alive. The client pings this every 4 minutes while the app is open; each
 * ping touches the sandbox so Daytona's idle timer never fires (and a stopped
 * VM is transparently started again). Falls back to the built-in sandbox
 * silently when Daytona is not configured.
 */
export async function POST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const result = await daytonaKeepAlive(user.id);
  return NextResponse.json(result);
}

export async function GET(req: NextRequest) {
  return POST(req);
}

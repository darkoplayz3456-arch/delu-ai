import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';

export const runtime = 'nodejs';

const BRIDGE_URL = 'http://127.0.0.1:3004';
const BRIDGE_SECRET = process.env.PC_BRIDGE_SECRET || 'delu-local-bridge-secret-v1';

/** Public availability probe for the UI. */
export async function GET() {
  try {
    const res = await fetch(`${BRIDGE_URL}/health`, {
      headers: { 'x-bridge-secret': BRIDGE_SECRET },
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) throw new Error('bad status');
    return NextResponse.json({ available: true });
  } catch {
    return NextResponse.json({ available: false });
  }
}

/** Creates a pairing code bound to the signed-in user. */
export async function POST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  let name = 'My PC';
  try {
    const body = (await req.json()) as { name?: string };
    if (body.name?.trim()) name = body.name.trim().slice(0, 60);
  } catch {
    /* default name */
  }

  try {
    const res = await fetch(`${BRIDGE_URL}/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-bridge-secret': BRIDGE_SECRET },
      body: JSON.stringify({ userId: user.id, name }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error('bridge rejected');
    const data = (await res.json()) as { code: string; name: string };
    return NextResponse.json({ code: data.code, name: data.name });
  } catch {
    return NextResponse.json({ error: 'Local bridge is not running (unavailable in this deployment). PC control requires the Open Claude sandbox environment.' }, { status: 503 });
  }
}

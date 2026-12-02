import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';

export const runtime = 'nodejs';

const BRIDGE_URL = 'http://127.0.0.1:3004';
const BRIDGE_SECRET = process.env.PC_BRIDGE_SECRET || 'delu-local-bridge-secret-v1';

interface PcInfo {
  code: string;
  name: string;
  connected: boolean;
  createdAt: string;
  lastSeen: string | null;
}

/** Lists the signed-in user's paired computers and their connection state. */
export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  try {
    const res = await fetch(`${BRIDGE_URL}/pcs?userId=${encodeURIComponent(user.id)}`, {
      headers: { 'x-bridge-secret': BRIDGE_SECRET },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) throw new Error('bridge error');
    const data = (await res.json()) as { pcs: PcInfo[] };
    return NextResponse.json({ pcs: data.pcs, available: true });
  } catch {
    return NextResponse.json({ pcs: [], available: false });
  }
}

import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { isConnectorProvider, isProviderConfigured } from '@/lib/connectors';

export const runtime = 'nodejs';

/* GET /api/connectors — the signed-in user's connected OAuth accounts.
 * NEVER returns tokens: only provider, display label, scopes and timestamps,
 * plus per-provider `configured` booleans so the UI can show a disabled
 * "Not configured on this deployment" state. */
export async function GET(req: Request) {
  const user = await getSessionUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  }
  const configured = {
    google: isProviderConfigured('google'),
    github: isProviderConfigured('github'),
  };
  try {
    const rows = await db.connectedAccount.findMany({
      where: { userId: user.id },
      select: {
        provider: true,
        label: true,
        scopes: true,
        expiresAt: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: { createdAt: 'asc' },
    });
    const accounts = rows.map((r) => ({
      provider: r.provider,
      connected: true,
      label: r.label,
      scopes: r.scopes,
      expiresAt: r.expiresAt ? r.expiresAt.toISOString() : null,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }));
    return NextResponse.json({ accounts, configured });
  } catch {
    return NextResponse.json(
      { error: 'Could not load connected accounts', accounts: [], configured },
      { status: 500 },
    );
  }
}

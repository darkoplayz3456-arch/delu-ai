import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { deleteConnectedAccount, isConnectorProvider } from '@/lib/connectors';

export const runtime = 'nodejs';

/* DELETE /api/connectors/[provider] — disconnects the provider: deletes the
 * ConnectedAccount row (encrypted tokens destroyed with it). 401 JSON when
 * not signed in; 404 for unknown providers. */
export async function DELETE(req: Request, ctx: { params: Promise<{ provider: string }> }) {
  const user = await getSessionUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  }
  const { provider } = await ctx.params;
  if (!isConnectorProvider(provider)) {
    return NextResponse.json({ error: `Unknown connector provider "${provider}"` }, { status: 404 });
  }
  try {
    await deleteConnectedAccount(user.id, provider);
    return NextResponse.json({ ok: true, provider, connected: false });
  } catch {
    return NextResponse.json({ error: 'Could not disconnect account' }, { status: 500 });
  }
}

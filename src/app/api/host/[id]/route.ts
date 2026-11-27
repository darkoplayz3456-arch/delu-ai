import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';

export const runtime = 'nodejs';

/** Unpublishes (suspends) a hosted site owned by the signed-in user. */
export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const { id } = await ctx.params;
  const site = await db.hostedSite.findUnique({ where: { id } });
  if (!site || site.userId !== user.id) {
    return NextResponse.json({ error: 'Site not found' }, { status: 404 });
  }

  await db.hostedSite.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}

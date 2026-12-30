import { NextResponse } from 'next/server';
import { ensureMcPlans } from '@/lib/mc';
import { requireMcUser } from '@/lib/mc-auth';
import { db } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/mc/plans — active hosting plans (public; guests see real tiers). */
export async function GET(req: Request) {
  const auth = await requireMcUser(req).catch(() => null);
  const actor = auth?.actor ?? null;

  await ensureMcPlans();
  const mine = actor
    ? await db.mcServer.findMany({ where: { userId: actor.id, status: { not: 'DELETED' } }, select: { planId: true } })
    : [];
  const plans = await db.mcPlan.findMany({ where: { active: true }, orderBy: { sort: 'asc' } });

  return NextResponse.json({
    plans: plans.map((p) => {
      let features: string[] = [];
      try {
        features = JSON.parse(p.featuresJson) as string[];
      } catch {
        /* default */
      }
      return {
        id: p.id,
        slug: p.slug,
        displayName: p.displayName,
        blurb: p.blurb,
        cpu: p.cpu,
        ramMb: p.ramMb,
        diskGb: p.diskGb,
        maxPlayers: p.maxPlayers,
        durationDays: p.durationDays,
        maxServersPerUser: p.maxServersPerUser,
        priceLabel: p.priceLabel,
        features,
        usedByMe: mine.filter((s) => s.planId === p.id).length,
      };
    }),
    totalMine: mine.length,
  });
}

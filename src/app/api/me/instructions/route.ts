import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';
import { parsePersonalization, type PersonalizationProfile } from '@/lib/me-personalization';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * User-level agent preferences:
 *  GET  /api/me/instructions → { systemInstructions, personalization }
 *  POST /api/me/instructions { systemInstructions?, personalization? } → save
 */
export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const row = await db.user.findUnique({
    where: { id: user.id },
    select: { systemInstructions: true, personalization: true },
  });
  return NextResponse.json({
    systemInstructions: row?.systemInstructions ?? '',
    personalization: parsePersonalization(row?.personalization),
  });
}

export async function POST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as {
    systemInstructions?: string;
    personalization?: Partial<PersonalizationProfile> | null;
  };

  const data: { systemInstructions?: string | null; personalization?: string | null } = {};

  if (body.systemInstructions !== undefined) {
    data.systemInstructions = (body.systemInstructions ?? '').trim().slice(0, 8000) || null;
  }

  if (body.personalization !== undefined) {
    const p = body.personalization;
    if (!p || typeof p !== 'object') {
      data.personalization = null;
    } else {
      const clean: PersonalizationProfile = {
        nickname: typeof p.nickname === 'string' ? p.nickname.trim().slice(0, 60) || undefined : undefined,
        occupation: typeof p.occupation === 'string' ? p.occupation.trim().slice(0, 120) || undefined : undefined,
        traits: Array.isArray(p.traits)
          ? p.traits
              .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
              .slice(0, 10)
              .map((t) => t.trim().slice(0, 40))
          : undefined,
        about: typeof p.about === 'string' ? p.about.trim().slice(0, 1200) || undefined : undefined,
        verbosity:
          p.verbosity === 'concise' || p.verbosity === 'detailed' || p.verbosity === 'balanced'
            ? p.verbosity
            : 'balanced',
      };
      const hasAny =
        clean.nickname ||
        clean.occupation ||
        (clean.traits && clean.traits.length > 0) ||
        clean.about ||
        (clean.verbosity && clean.verbosity !== 'balanced');
      data.personalization = hasAny ? JSON.stringify(clean) : null;
    }
  }

  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: 'Nothing to update' }, { status: 400 });
  }

  // SQLite serializes writes — one bounded retry keeps rapid successive saves
  // (double-click, fast tab switching) from surfacing a transient 500.
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await db.user.update({ where: { id: user.id }, data });
      return NextResponse.json({ ok: true });
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 150 + attempt * 250));
    }
  }
  console.error('[me/instructions] update failed after retries:', lastErr instanceof Error ? lastErr.message : lastErr);
  return NextResponse.json({ error: 'Could not save — try again' }, { status: 500 });
}

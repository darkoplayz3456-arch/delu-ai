import { NextResponse } from 'next/server';
import { dbx } from '@/lib/security';

export const runtime = 'nodejs';

/* GET /api/announcements — public (guest-safe): latest 3 active announcements
 * for the animated banner. No auth required. */
export async function GET() {
  const announcements = await dbx.announcement
    .findMany({
      where: { active: true },
      orderBy: { createdAt: 'desc' },
      take: 3,
      select: { id: true, title: true, body: true, level: true, createdAt: true },
    })
    .catch(() => []);

  return NextResponse.json({
    announcements: announcements.map((a) => ({
      id: a.id,
      title: a.title,
      body: a.body,
      level: a.level,
      createdAt: a.createdAt.toISOString(),
    })),
  });
}

import { NextRequest, NextResponse } from 'next/server';
import { AGENT_SKILLS, findSkills, skillsByCategory, countSkills } from '@/lib/skills';

export const runtime = 'nodejs';

/**
 * Public index of the agent skill library (read-only).
 * GET /api/skills                 -> categories + counts + total
 * GET /api/skills?q=video srt     -> fuzzy search results
 */
export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get('q') ?? '').trim();

  if (q) {
    const results = findSkills(q, 24).map((s) => ({
      id: s.id,
      name: s.name,
      category: s.category,
      description: s.description,
    }));
    return NextResponse.json({ query: q, total: countSkills(), results });
  }

  const byCategory = skillsByCategory();
  const categories = Object.entries(byCategory)
    .map(([category, list]) => ({
      category,
      count: list.length,
      samples: list.slice(0, 6).map((s) => ({ id: s.id, name: s.name, description: s.description })),
    }))
    .sort((a, b) => b.count - a.count);

  return NextResponse.json({ total: countSkills(), categories });
}

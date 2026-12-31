import { NextResponse } from 'next/server';
import { requireMcUser } from '@/lib/mc-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface ModrinthHit {
  slug?: string;
  project_id?: string;
  title?: string;
  description?: string;
  downloads?: number;
  icon_url?: string;
  display?: string;
  categories?: string[];
}

/**
 * GET /api/mc/modpacks?q= — Modrinth modpack search (proxied from the app
 * runtime: Daytona sandboxes cannot reach Modrinth, the app can).
 */
export async function GET(req: Request) {
  const auth = await requireMcUser(req);
  if (!auth.actor) return auth.res;

  const q = new URL(req.url).searchParams.get('q')?.trim().slice(0, 60) ?? '';
  const url =
    'https://api.modrinth.com/v2/search' +
    `?limit=16&index=downloads&facets=${encodeURIComponent('[["project_type:modpack"]]')}` +
    (q ? `&query=${encodeURIComponent(q)}` : '');
  try {
    const r = await fetch(url, {
      headers: { 'user-agent': 'KKCloud-MC/1.0', accept: 'application/json' },
      signal: AbortSignal.timeout(20_000),
    });
    if (!r.ok) return NextResponse.json({ error: `Modrinth responded ${r.status}`, packs: [] }, { status: 502 });
    const dto = (await r.json()) as { hits?: ModrinthHit[] };
    return NextResponse.json({
      packs: (dto.hits ?? []).map((h) => ({
        slug: h.slug ?? '',
        title: h.title ?? h.display ?? h.slug ?? '',
        description: h.description ?? '',
        downloads: h.downloads ?? 0,
        iconUrl: h.icon_url ?? null,
        categories: (h.categories ?? []).slice(0, 4),
      })),
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Modrinth unreachable', packs: [] }, { status: 502 });
  }
}

/** POST /api/mc/modpacks — versions of one modpack (body: {slug}). */
export async function POST(req: Request) {
  const auth = await requireMcUser(req);
  if (!auth.actor) return auth.res;
  let body: { slug?: string };
  try {
    body = (await req.json()) as { slug?: string };
  } catch {
    return NextResponse.json({ error: 'Invalid body' }, { status: 400 });
  }
  const slug = (body.slug ?? '').trim();
  if (!/^[a-z0-9_-]{2,64}$/.test(slug)) return NextResponse.json({ error: 'bad slug' }, { status: 400 });
  try {
    const r = await fetch(`https://api.modrinth.com/v2/project/${slug}/version`, {
      headers: { 'user-agent': 'KKCloud-MC/1.0', accept: 'application/json' },
      signal: AbortSignal.timeout(20_000),
    });
    if (!r.ok) return NextResponse.json({ error: `Modrinth responded ${r.status}`, versions: [] }, { status: 502 });
    interface VersionDto {
      id: string;
      name: string;
      version_number: string;
      game_versions?: string[];
      loaders?: string[];
    }
    const versions = (await r.json()) as VersionDto[];
    return NextResponse.json({
      versions: versions.slice(0, 24).map((v) => ({
        id: v.id,
        name: v.name,
        versionNumber: v.version_number,
        gameVersions: (v.game_versions ?? []).slice(0, 3),
        loaders: v.loaders ?? [],
      })),
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Modrinth unreachable', versions: [] }, { status: 502 });
  }
}

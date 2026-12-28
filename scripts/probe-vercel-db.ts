/**
 * Probe the Vercel account for: existing projects, existing storage stores,
 * and the ability to create a managed Postgres store (Vercel Postgres).
 * Run: bun --preload ./scripts/bun-preload.ts scripts/probe-vercel-db.ts
 */
import { getSecret } from '../src/lib/secrets';

const API = 'https://api.vercel.com';

async function call(path: string, init: RequestInit = {}, teamId?: string): Promise<{ status: number; body: string }> {
  const sep = path.includes('?') ? '&' : '?';
  const url = `${API}${path}${teamId ? `${sep}teamId=${teamId}` : ''}`;
  try {
    const res = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${getSecret('VERCEL_TOKEN') ?? ''}`,
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init.headers ?? {}),
      },
      signal: AbortSignal.timeout(30_000),
    });
    const text = await res.text();
    return { status: res.status, body: text.slice(0, 4000) };
  } catch (e) {
    return { status: 0, body: e instanceof Error ? e.message : String(e) };
  }
}

async function main() {
  const token = getSecret('VERCEL_TOKEN');
  console.log('token present:', !!token, token ? `(${token.slice(0, 8)}…)` : '');

  // 1) team
  const teams = await call('/v2/teams?limit=5');
  let teamId = '';
  try {
    const j = JSON.parse(teams.body) as { teams?: { id: string; slug?: string }[] };
    teamId = j.teams?.[0]?.id ?? '';
    console.log('teams:', teams.status, (j.teams ?? []).map((t) => `${t.slug ?? t.id}`).join(','));
  } catch {
    console.log('teams parse fail:', teams.status, teams.body.slice(0, 200));
  }

  // 2) existing projects
  const projects = await call('/v9/projects?limit=100', {}, teamId);
  try {
    const j = JSON.parse(projects.body) as { projects?: { name: string; createdAt?: number; framework?: string | null; nodeVersion?: string }[] };
    console.log(`projects (${projects.status}): ${(j.projects ?? []).length}`);
    for (const p of j.projects ?? []) console.log('  -', p.name, p.framework ?? '(no framework)');
  } catch {
    console.log('projects parse fail:', projects.status, projects.body.slice(0, 300));
  }

  // 3) existing storage stores
  const stores = await call('/v1/storage/stores?limit=100', {}, teamId);
  console.log('storage stores:', stores.status, stores.body.slice(0, 1200));

  // 4) create a Postgres store (Mumbai region — closest to the owner)
  const create = await call('/v1/storage/stores/postgres', {
    method: 'POST',
    body: JSON.stringify({
      name: 'kk-cloud-db',
      region: 'bom1',
      primaryDatabase: 'kk_cloud',
      overwriteExistingInstance: false,
    }),
  }, teamId);
  console.log('create store:', create.status, create.body.slice(0, 2500));

  // 5) if created, fetch connection string
  try {
    const j = JSON.parse(create.body) as { id?: string };
    if (j.id) {
      const conn = await call(`/v1/storage/stores/${j.id}/connection-string`, {}, teamId);
      console.log('connection-string:', conn.status, conn.body.slice(0, 1500));
    }
  } catch { /* not JSON */ }
}

main();

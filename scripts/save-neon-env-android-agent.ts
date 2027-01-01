/**
 * Write .env.neon for migrate-to-postgres.sh from the android-agent project
 * envs (where the thundercloud-db Neon store is actually wired).
 * Run: bun --preload ./scripts/bun-preload.ts scripts/save-neon-env-android-agent.ts
 */
import { writeFileSync } from 'fs';
import { getSecret } from '../src/lib/secrets';

const API = 'https://api.vercel.com';
const TEAM = 'team_NYvmeVGs0vYGrAskFE3Hvs7F';
const PRJ = 'prj_Q5iR7BL0uIlijuwbknnwXmWH3FeM'; // android-agent (prod = android-agent-ten.vercel.app)

async function call(path: string): Promise<{ status: number; body: string }> {
  const url = `${API}${path}${path.includes('?') ? '&' : '?'}teamId=${TEAM}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${getSecret('VERCEL_TOKEN') ?? ''}` },
    signal: AbortSignal.timeout(30_000),
  });
  return { status: res.status, body: await res.text() };
}

function mask(url: string): string {
  return url.replace(/:([^:@/]+)@/g, ':****@');
}

async function main() {
  const r = await call(`/v9/projects/${PRJ}/env`);
  if (r.status !== 200) throw new Error(`env list failed: ${r.status}`);
  const j = JSON.parse(r.body) as { envs?: { key: string; id: string }[] };
  const ids = new Map((j.envs ?? []).map((e) => [e.key, e.id]));

  const wanted = ['POSTGRES_PRISMA_URL', 'POSTGRES_URL', 'POSTGRES_URL_NO_SSL', 'NEON_PROJECT_ID', 'POSTGRES_HOST', 'POSTGRES_DATABASE', 'POSTGRES_USER', 'POSTGRES_PASSWORD'];
  const values: Record<string, string> = {};
  for (const key of wanted) {
    const id = ids.get(key);
    if (!id) continue;
    const er = await call(`/v9/projects/${PRJ}/env/${id}`);
    const ej = JSON.parse(er.body) as { value?: string };
    if (ej.value) values[key] = ej.value;
  }

  if (!values.POSTGRES_PRISMA_URL) throw new Error('no POSTGRES_PRISMA_URL found on android-agent');

  const pooled = values.POSTGRES_PRISMA_URL.replace(/\?.*$/, '') + '?pgbouncer=true&connect_timeout=15&connection_limit=10&sslmode=require';
  const direct = values.POSTGRES_URL?.startsWith('postgres') ? values.POSTGRES_URL.replace(/\?.*$/, '') + '?sslmode=require' : pooled;

  const lines = [
    '# Neon Postgres store (thundercloud-db) — fetched from the android-agent project envs',
    `NEON_POOLED_URL="${pooled}"`,
    `NEON_DIRECT_URL="${direct}"`,
    `NEON_HOST="${values.POSTGRES_HOST ?? ''}"`,
    `NEON_DATABASE="${values.POSTGRES_DATABASE ?? 'neondb'}"`,
    `NEON_PROJECT_ID="${values.NEON_PROJECT_ID ?? ''}"`,
    '',
  ];
  writeFileSync('.env.neon', lines.join('\n'));
  console.log('wrote .env.neon');
  console.log('pooled:', mask(pooled));
  console.log('direct:', mask(direct));
}

void main();

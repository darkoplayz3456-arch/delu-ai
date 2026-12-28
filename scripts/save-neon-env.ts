/**
 * Persist the Neon connection URLs (from the delu-ai project envs, which are
 * linked to the thundercloud-db store) into .env.neon — used by migration
 * tooling and local dev. The file is git-ignored.
 * Run: bun --preload ./scripts/bun-preload.ts scripts/save-neon-env.ts
 */
import { appendFileSync, readFileSync, writeFileSync } from 'fs';
import { getSecret } from '../src/lib/secrets';

const API = 'https://api.vercel.com';
const TEAM = 'team_NYvmeVGs0vYGrAskFE3Hvs7F';
const PRJ_DELU = 'prj_SibsYOflisp2pR46wfhbKZv8YA24';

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
  const r = await call(`/v9/projects/${PRJ_DELU}/env`);
  if (r.status !== 200) throw new Error(`env list failed: ${r.status}`);
  const j = JSON.parse(r.body) as { envs?: { key: string; id: string }[] };
  const ids = new Map((j.envs ?? []).map((e) => [e.key, e.id]));

  const wanted = ['POSTGRES_PRISMA_URL', 'DATABASE_URL', 'POSTGRES_URL_NON_POOLING', 'POSTGRES_HOST', 'POSTGRES_DATABASE'];
  const values: Record<string, string> = {};
  for (const key of wanted) {
    const id = ids.get(key);
    if (!id) continue;
    const er = await call(`/v9/projects/${PRJ_DELU}/env/${id}`);
    const ej = JSON.parse(er.body) as { value?: string };
    if (ej.value) values[key] = ej.value;
  }

  if (!values.POSTGRES_PRISMA_URL) throw new Error('no POSTGRES_PRISMA_URL found');

  // Build a Prisma-friendly pooled URL (pgbouncer flag) and the direct URL.
  const pooled = values.POSTGRES_PRISMA_URL.replace(/\?.*$/, '') + '?pgbouncer=true&connect_timeout=15&connection_limit=10&sslmode=require';
  const direct = values.POSTGRES_URL_NON_POOLING ?? pooled;

  const lines = [
    '# Neon Postgres store (thundercloud-db) — fetched from Vercel env API',
    `NEON_POOLED_URL="${pooled}"`,
    `NEON_DIRECT_URL="${direct}"`,
    `NEON_HOST="${values.POSTGRES_HOST ?? ''}"`,
    `NEON_DATABASE="${values.POSTGRES_DATABASE ?? 'neondb'}"`,
    '',
  ];
  writeFileSync('.env.neon', lines.join('\n'), { mode: 0o600 });
  console.log('saved .env.neon');
  console.log('pooled :', mask(pooled));
  console.log('direct :', mask(direct));
  console.log('host   :', values.POSTGRES_HOST);

  // Append to .gitignore if not present
  try {
    const gi = readFileSync('.gitignore', 'utf8');
    if (!gi.includes('.env.neon')) {
      appendFileSync('.gitignore', '\n.env.neon\n.env*.local\n');
      console.log('added .env.neon to .gitignore');
    }
  } catch { /* no .gitignore */ }
}

main();

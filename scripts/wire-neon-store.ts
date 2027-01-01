/**
 * Wire the Neon store for the post-quota-reset swap:
 *  1. Unlink thundercloud-db store from the old projects (thundercloud,
 *     delu-ai) so their serverless functions stop hammering the
 *     quota-exhausted Neon endpoint (they keep its compute hot 24/7).
 *  2. Upsert android-agent's DATABASE_URL env to the Neon pooled URL on all
 *     targets — ready for the postgres swap the moment quota resets.
 * Run: bun --preload ./scripts/bun-preload.ts scripts/wire-neon-store.ts
 */
import { getSecret } from '../src/lib/secrets';
import { readFileSync } from 'fs';

const API = 'https://api.vercel.com';
const TEAM = 'team_NYvmeVGs0vYGrAskFE3Hvs7F';
const STORE = 'store_OnOLjftFKyntNztE';
const PRJ_AGENT = 'prj_Q5iR7BL0uIlijuwbknnwXmWH3FeM';

async function call(path: string, init: RequestInit = {}): Promise<{ status: number; body: string }> {
  const sep = path.includes('?') ? '&' : '?';
  const url = `${API}${path}${sep}teamId=${TEAM}`;
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${getSecret('VERCEL_TOKEN') ?? ''}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
    signal: AbortSignal.timeout(30_000),
  });
  return { status: res.status, body: await res.text() };
}

function mask(url: string): string {
  return url.replace(/:([^:@/]+)@/g, ':****@');
}

async function main() {
  // 1) list connections, unlink every project that is NOT android-agent
  const conns = await call(`/v1/storage/stores/${STORE}/connections`);
  const j = JSON.parse(conns.body) as { connections?: { id: string; projectId: string; project?: { name: string } }[] };
  for (const c of j.connections ?? []) {
    const name = c.project?.name ?? c.projectId;
    if (c.projectId === PRJ_AGENT) {
      console.log(`connection ${c.id} (${name}) → keep (android-agent)`);
      continue;
    }
    const del = await call(`/v1/storage/stores/${STORE}/connections/${c.id}`, { method: 'DELETE' });
    console.log(`unlink ${name} (${c.id}) -> ${del.status} ${del.body.slice(0, 120)}`);
  }

  // 2) build the Prisma-friendly pooled URL from .env.neon
  const envNeon = readFileSync('.env.neon', 'utf8');
  const pooled = envNeon.match(/NEON_POOLED_URL="([^"]+)"/)?.[1];
  if (!pooled) throw new Error('NEON_POOLED_URL missing in .env.neon');
  const direct = envNeon.match(/NEON_DIRECT_URL="([^"]+)"/)?.[1] ?? pooled;
  console.log('target DATABASE_URL:', mask(pooled));
  console.log('target DIRECT_URL  :', mask(direct));

  // 3) upsert DATABASE_URL on android-agent for all targets
  const envs = await call(`/v9/projects/${PRJ_AGENT}/env`);
  let envList: { key: string; id: string; target: string[] }[] = [];
  try {
    const parsed = JSON.parse(envs.body) as { envs?: { key: string; id: string; target: string[] }[] };
    envList = parsed.envs ?? [];
  } catch {
    console.log('env list parse failed:', envs.status, envs.body.slice(0, 150));
  }
  for (const [key, value] of [['DATABASE_URL', pooled], ['DIRECT_URL', direct]] as const) {
    const row = envList.find((e) => e.key === key);
    const body = JSON.stringify({
      key,
      value,
      target: ['production', 'preview', 'development'],
      type: 'encrypted',
    });
    if (row) {
      const del = await call(`/v9/projects/${PRJ_AGENT}/env/${row.id}`, { method: 'DELETE' });
      console.log(`delete old ${key} ->`, del.status);
    }
    const r = await call(`/v10/projects/${PRJ_AGENT}/env`, { method: 'POST', body });
    console.log(`create ${key} ->`, r.status, r.body.slice(0, 120));
  }
}

main();

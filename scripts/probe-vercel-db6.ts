/**
 * Final DB probe round: SELECT 1 scope check, marketplace resource paths,
 * and store->project unlink capability.
 * Run: bun --preload ./scripts/bun-preload.ts scripts/probe-vercel-db6.ts
 */
import { getSecret } from '../src/lib/secrets';
import { readFileSync } from 'fs';

const API = 'https://api.vercel.com';
const TEAM = 'team_NYvmeVGs0vYGrAskFE3Hvs7F';
const STORE = 'store_OnOLjftFKyntNztE';
const PRJ_THUNDER = 'prj_EPhadeN8TaXtoe8zfptGxZPZquuK';
const PRJ_DELU = 'prj_SibsYOflisp2pR46wfhbKZv8YA24';

async function call(path: string, init: RequestInit = {}): Promise<{ status: number; body: string }> {
  const sep = path.includes('?') ? '&' : '?';
  const url = `${API}${path}${sep}teamId=${TEAM}`;
  try {
    const res = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${getSecret('VERCEL_TOKEN') ?? ''}`,
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
      signal: AbortSignal.timeout(30_000),
    });
    return { status: res.status, body: await res.text() };
  } catch (e) {
    return { status: 0, body: e instanceof Error ? e.message : String(e) };
  }
}

async function main() {
  // 1) SELECT 1 through the bridge (full-block check)
  try {
    const line = readFileSync('.env', 'utf8').split('\n').find((l) => l.startsWith('DATABASE_URL='));
    const url = line!.slice(13);
    const { Client } = await import('pg');
    const c = new Client({ connectionString: url, ssl: false });
    await c.connect();
    const r = await c.query('SELECT 1 AS ok');
    console.log('SELECT1_OK:', r.rows);
    await c.end();
  } catch (e) {
    console.log('SELECT1_FAIL:', e instanceof Error ? e.message.slice(0, 160) : e);
  }

  // 2) marketplace resource list paths
  for (const p of ['/v1/marketplace/integrations', '/v1/marketplace/integrations/resources']) {
    const r = await call(p);
    console.log('probe', p, '->', r.status, r.body.slice(0, 200));
  }

  // 3) store connections list (to find unlink targets)
  const conns = await call(`/v1/storage/stores/${STORE}/connections`);
  console.log('connections:', conns.status, conns.body.slice(0, 600));
}

main();

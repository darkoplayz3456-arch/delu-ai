/**
 * Deep probe: android-agent project (env, deployments, domains) +
 * thundercloud-db integration store (provider, connection string).
 * Run: bun --preload ./scripts/bun-preload.ts scripts/probe-vercel-db2.ts
 */
import { getSecret } from '../src/lib/secrets';

const API = 'https://api.vercel.com';
const TEAM = 'team_NYvmeVGs0vYGrAskFE3Hvs7F';

async function call(path: string, init: RequestInit = {}): Promise<{ status: number; body: string }> {
  const sep = path.includes('?') ? '&' : '?';
  const url = `${API}${path}${sep}teamId=${TEAM}`;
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
    return { status: res.status, body: text };
  } catch (e) {
    return { status: 0, body: e instanceof Error ? e.message : String(e) };
  }
}

function short(body: string, n = 1800): string {
  return body.slice(0, n);
}

async function main() {
  const PRJ = 'prj_Q5iR7BL0uIlijuwbknnwXmWH3FeM'; // android-agent

  // 1) project details
  const proj = await call(`/v9/projects/${PRJ}`);
  try {
    const j = JSON.parse(proj.body) as { name: string; latestDeployments?: unknown[]; targets?: Record<string, { alias?: string[] }> };
    console.log('== android-agent project ==');
    console.log('name:', j.name, 'targets:', JSON.stringify(j.targets ?? {}).slice(0, 300));
  } catch {
    console.log('project:', proj.status, short(proj.body, 400));
  }

  // 2) project env vars (names + targets only)
  const envs = await call(`/v9/projects/${PRJ}/env`);
  try {
    const j = JSON.parse(envs.body) as { envs?: { key: string; target: string[]; type: string }[] };
    console.log('== env vars ==');
    for (const e of j.envs ?? []) console.log('  -', e.key, `(target: ${(e.target ?? []).join(',')})`);
  } catch {
    console.log('envs:', envs.status, short(envs.body, 400));
  }

  // 3) latest deployments
  const deps = await call(`/v6/deployments?projectId=${PRJ}&limit=3&state=READY,ERROR`);
  try {
    const j = JSON.parse(deps.body) as { deployments?: { uid: string; readyState: string; createdAt: number; url: string; aliasError?: unknown }[] };
    console.log('== latest deployments ==');
    for (const d of j.deployments ?? []) console.log('  -', d.uid, d.readyState, d.url, new Date(d.createdAt).toISOString());
  } catch {
    console.log('deployments:', deps.status, short(deps.body, 400));
  }

  // 4) thundercloud-db store details
  const STORE = 'store_OnOLjftFKyntNztE';
  const store = await call(`/v1/storage/stores/${STORE}`);
  console.log('== thundercloud-db store ==');
  console.log(short(store.body, 2500));

  // 5) databases in that store
  const dbs = await call(`/v1/storage/stores/${STORE}/databases`);
  console.log('== store databases ==');
  console.log(short(dbs.body, 1500));

  // 6) connection string
  const conn = await call(`/v1/storage/stores/${STORE}/connection-string`);
  console.log('== connection string ==');
  console.log(conn.status, short(conn.body, 1200).replace(/:[^:@/]+@/, ':****@'));
}

main();

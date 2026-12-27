/**
 * Probe alternate Vercel storage creation endpoints + Neon quota scope.
 * Run: bun --preload ./scripts/bun-preload.ts scripts/probe-vercel-db4.ts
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
      },
      signal: AbortSignal.timeout(30_000),
    });
    return { status: res.status, body: await res.text() };
  } catch (e) {
    return { status: 0, body: e instanceof Error ? e.message : String(e) };
  }
}

async function main() {
  // 1) usage of the existing store
  const usage = await call('/v1/storage/stores/store_OnOLjftFKyntNztE/usage');
  console.log('store usage:', usage.status, usage.body.slice(0, 500));

  // 2) generic store create attempts
  const variants: Array<{ path: string; body: Record<string, unknown> }> = [
    { path: '/v1/storage/stores', body: { type: 'postgres', name: 'kk-cloud-pg', region: 'iad1' } },
    { path: '/v1/storage/stores/database', body: { type: 'postgres', name: 'kk-cloud-pg', region: 'iad1' } },
    { path: '/v1/storage/stores/neon', body: { name: 'kk-cloud-pg', region: 'iad1' } },
    { path: '/v1/storage/stores/postgres', body: { name: 'kk-cloud-pg', region: 'iad1', overwriteExistingInstance: true } },
  ];
  for (const v of variants) {
    const r = await call(v.path, { method: 'POST', body: JSON.stringify(v.body) });
    console.log('create', v.path, '->', r.status, r.body.slice(0, 220));
  }

  // 3) new blob store (dbsync fallback storage)
  const blob = await call('/v1/storage/stores/blob', { method: 'POST', body: JSON.stringify({ name: 'kk-cloud-blob' }) });
  console.log('create blob store:', blob.status, blob.body.slice(0, 300));

  // 4) marketplaces listing (integration availability)
  const mk = await call('/v1/integrations/configurations?view=account');
  console.log('integration configurations:', mk.status, mk.body.slice(0, 300));
}

main();

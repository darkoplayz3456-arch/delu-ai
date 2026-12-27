/**
 * Converge the VM pool onto daytona-large: relabel the verified large VM as a
 * pool reserve (or create one via the recycler), then run a full recycle pass.
 * Run: bun --preload ./scripts/bun-preload.ts scripts/converge-vm-pool.ts
 */
import { getSecret } from '../src/lib/secrets';

const API_BASE = 'https://app.daytona.io/api';
const LARGE_VM = process.argv[2] || '76624cd8-a080-4872-b385-e6a4c219f0e4';

async function main() {
  const key = getSecret('DAYTONA_API_KEY') ?? '';
  const h = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };

  // 1) relabel the verified large VM as a pool reserve
  const patch = await fetch(`${API_BASE}/sandbox/${LARGE_VM}`, {
    method: 'PATCH',
    headers: h,
    body: JSON.stringify({ labels: { 'android-agent': 'true', pool: 'true', source: 'converge' } }),
    signal: AbortSignal.timeout(30_000),
  });
  console.log('relabel large VM ->', patch.status, (await patch.text()).slice(0, 140));

  // 2) run one recycle pass through the real recycler
  const { recycleAll } = await import('../src/lib/vm-recycler');
  const t = await recycleAll({ force: true });
  console.log('recycle pass:', JSON.stringify({
    created: t.created,
    deleted: t.deleted,
    poolSize: (t as unknown as { poolSize?: number }).poolSize,
    errors: t.errors?.slice(0, 3),
  }));
}

main();

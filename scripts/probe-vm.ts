/**
 * Probe the Daytona org: available snapshots (+ their resources), current
 * sandboxes, and the create-sandbox resources contract.
 * Run: bun --preload ./scripts/bun-preload.ts scripts/probe-vm.ts
 */
import { getSecret } from '../src/lib/secrets';

const API_BASE = 'https://app.daytona.io/api';

async function call(path: string, init: RequestInit = {}): Promise<{ status: number; body: string }> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${getSecret('DAYTONA_API_KEY') ?? ''}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
    signal: AbortSignal.timeout(30_000),
  });
  return { status: res.status, body: await res.text() };
}

async function main() {
  // 1) snapshots catalog
  const snaps = await call('/snapshots?limit=50');
  console.log('=== snapshots ===');
  try {
    const j = JSON.parse(snaps.body) as {
      items?: Array<{ id: string; name?: string; imageName?: string; state?: string; resources?: { cpu?: number; memory?: number; disk?: number }; size?: number; createdAt?: string }>;
    };
    for (const s of j.items ?? []) {
      console.log(`- ${s.name ?? s.id} | state=${s.state ?? '?'} | img=${s.imageName ?? '?'} | cpu=${s.resources?.cpu ?? '?'} mem=${s.resources?.memory ? `${s.resources.memory}GiB` : '?'} disk=${s.resources?.disk ?? '?'}GB`);
    }
  } catch {
    console.log('snapshots:', snaps.status, snaps.body.slice(0, 300));
  }

  // 2) existing sandboxes (org usage)
  const boxes = await call('/sandbox?limit=25');
  try {
    const j = JSON.parse(boxes.body) as { items?: Array<{ id: string; state?: string; cpu?: number; memory?: number; disk?: number; snapshotName?: string; labels?: Record<string, string> }> };
    console.log('=== sandboxes ===');
    for (const s of j.items ?? []) {
      console.log(`- ${s.id.slice(0, 10)}… state=${s.state} cpu=${s.cpu ?? '?'} mem=${s.memory ?? '?'} snapshot=${s.snapshotName ?? s.snapshot ?? '?'} labels=${JSON.stringify(s.labels ?? {}).slice(0, 80)}`);
    }
  } catch {
    console.log('sandbox list:', boxes.status, boxes.body.slice(0, 200));
  }
}

main();

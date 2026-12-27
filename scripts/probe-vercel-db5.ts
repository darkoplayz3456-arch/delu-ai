/**
 * Probe the Neon integration configuration for resource listing/creation.
 * Run: bun --preload ./scripts/bun-preload.ts scripts/probe-vercel-db5.ts
 */
import { getSecret } from '../src/lib/secrets';

const API = 'https://api.vercel.com';
const TEAM = 'team_NYvmeVGs0vYGrAskFE3Hvs7F';
const CFG = 'icfg_0p5cGcWLa6YWsq5UWMcqXRUp';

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
  // 1) integration details
  const integ = await call('/v1/integrations/configuration/icfg_0p5cGcWLa6YWsq5UWMcqXRUp');
  console.log('configuration:', integ.status, integ.body.slice(0, 600));

  // 2) list resources of this configuration
  const res = await call(`/v1/integrations/configurations/${CFG}/resources`);
  console.log('resources:', res.status, res.body.slice(0, 900));

  // 3) try creating a new resource (new Neon project!) — Mumbai region
  for (const body of [
    { name: 'kk-cloud-db', region: 'iad1', source: 'api' },
    { name: 'kk-cloud-db', metadata: { region: 'iad1' } },
  ]) {
    const r = await call(`/v1/integrations/configurations/${CFG}/resources`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
    console.log('create resource', JSON.stringify(body), '->', r.status, r.body.slice(0, 600));
    if (r.status === 200 || r.status === 201) break;
  }
}

main();

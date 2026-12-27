/**
 * Read the decrypted DATABASE_URL values on the android-agent and delu-ai
 * Vercel projects, and probe TCP/TLS reachability of the Neon host.
 * Run: bun --preload ./scripts/bun-preload.ts scripts/probe-vercel-db3.ts
 */
import { getSecret } from '../src/lib/secrets';

const API = 'https://api.vercel.com';
const TEAM = 'team_NYvmeVGs0vYGrAskFE3Hvs7F';
const PRJ_AGENT = 'prj_Q5iR7BL0uIlijuwbknnwXmWH3FeM'; // android-agent
const PRJ_DELU = 'prj_SibsYOflisp2pR46wfhbKZv8YA24'; // delu-ai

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
    return { status: res.status, body: await res.text() };
  } catch (e) {
    return { status: 0, body: e instanceof Error ? e.message : String(e) };
  }
}

function mask(url: string): string {
  return url
    .replace(/:([^:@/]+)@/g, ':****@')
    .replace(/password=([^&\s]+)/gi, 'password=****');
}

async function envValue(projectId: string, key: string, upsertId?: string): Promise<string> {
  const path = upsertId
    ? `/v9/projects/${projectId}/env/${upsertId}`
    : `/v9/projects/${projectId}/env/${key}`;
  const r = await call(path);
  try {
    const j = JSON.parse(r.body) as { value?: string; target?: string[]; key?: string };
    return j.value ?? `(status ${r.status}: ${r.body.slice(0, 120)})`;
  } catch {
    return `(status ${r.status}: ${r.body.slice(0, 120)})`;
  }
}

async function listEnvIds(projectId: string): Promise<Record<string, { id: string; target: string[] }>> {
  const r = await call(`/v9/projects/${projectId}/env`);
  const out: Record<string, { id: string; target: string[] }> = {};
  try {
    const j = JSON.parse(r.body) as { envs?: { key: string; id: string; target: string[] }[] };
    for (const e of j.envs ?? []) out[e.key] = { id: e.id, target: e.target ?? [] };
  } catch { /* ignore */ }
  return out;
}

async function resolveA(host: string): Promise<string[]> {
  try {
    const res = await fetch(`https://dns.google/resolve?name=${host}&type=A`, { signal: AbortSignal.timeout(15_000) });
    const j = (await res.json()) as { Answer?: { data: string }[] };
    return (j.Answer ?? []).map((a) => a.data);
  } catch {
    return [];
  }
}

async function tcpTest(host: string, ip: string, port = 5432): Promise<boolean> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(false), 8000);
    import('net').then((net) => {
      const sock = net.createConnection({ host: ip, port }, () => {
        clearTimeout(t);
        sock.destroy();
        resolve(true);
      });
      sock.on('error', () => {
        clearTimeout(t);
        resolve(false);
      });
    }).catch(() => { clearTimeout(t); resolve(false); });
  });
}

async function main() {
  // android-agent env list + DATABASE_URL value
  const agentEnvs = await listEnvIds(PRJ_AGENT);
  console.log('android-agent has DATABASE_URL row:', Object.keys(agentEnvs).includes('DATABASE_URL'));
  const agentDbUrl = agentEnvs['DATABASE_URL'] ? await envValue(PRJ_AGENT, 'DATABASE_URL', agentEnvs['DATABASE_URL'].id) : '(missing)';
  console.log('android-agent DATABASE_URL:', mask(agentDbUrl));

  // delu-ai env values (linked to the neon store)
  const deluEnvs = await listEnvIds(PRJ_DELU);
  const deluDbUrl = deluEnvs['DATABASE_URL'] ? await envValue(PRJ_DELU, 'DATABASE_URL', deluEnvs['DATABASE_URL'].id) : '(missing)';
  const deluPrisma = deluEnvs['POSTGRES_PRISMA_URL'] ? await envValue(PRJ_DELU, 'POSTGRES_PRISMA_URL', deluEnvs['POSTGRES_PRISMA_URL'].id) : '(missing)';
  const deluDirect = deluEnvs['POSTGRES_URL_NON_POOLING'] ? await envValue(PRJ_DELU, 'POSTGRES_URL_NON_POOLING', deluEnvs['POSTGRES_URL_NON_POOLING'].id) : '(missing)';
  const deluDb = deluEnvs['PGDATABASE'] ? await envValue(PRJ_DELU, 'PGDATABASE', deluEnvs['PGDATABASE'].id) : '(missing)';
  console.log('delu-ai DATABASE_URL:', mask(deluDbUrl));
  console.log('delu-ai POSTGRES_PRISMA_URL:', mask(deluPrisma));
  console.log('delu-ai POSTGRES_URL_NON_POOLING:', mask(deluDirect));
  console.log('delu-ai PGDATABASE:', deluDb);

  // TCP reachability of the pooler host from this sandbox
  const doTcp = process.env.TCP_TEST === '1';
  const hostMatch = (deluDbUrl !== '(missing)' ? deluDbUrl : deluPrisma).match(/@([^:/?]+)/);
  if (hostMatch) {
    const host = hostMatch[1];
    console.log('pooler host:', host);
    const ips = await resolveA(host);
    console.log('A records:', ips.join(', ') || '(none)');
    if (doTcp) {
      for (const ip of ips.slice(0, 2)) {
        console.log(`TCP ${ip}:5432 reachable:`, await tcpTest(host, ip));
      }
    }
  }
}

main();

/**
 * VM power test: delete the old medium pool, create a daytona-large sandbox,
 * verify specs (cpu/mem/disk), ROOT access, and real capability (apt/node).
 * Run: bun --preload ./scripts/bun-preload.ts scripts/probe-vm-large.ts
 */
import { getSecret } from '../src/lib/secrets';

const API_BASE = 'https://app.daytona.io/api';
const PROXY = 'https://proxy.app.daytona.io/toolbox';

async function call(path: string, init: RequestInit = {}): Promise<{ status: number; body: string }> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${getSecret('DAYTONA_API_KEY') ?? ''}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
    signal: AbortSignal.timeout((init as { timeoutMs?: number }).timeoutMs ?? 60_000),
  });
  return { status: res.status, body: await res.text() };
}

async function exec(sbxId: string, command: string, cwd = '/home/daytona', timeoutSec = 60): Promise<{ exitCode: number | null; output: string }> {
  const res = await fetch(`${PROXY}/${sbxId}/process/execute`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${getSecret('DAYTONA_API_KEY') ?? ''}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ command, cwd, envs: { TERM: 'dumb', NO_COLOR: '1' }, timeout: timeoutSec }),
    signal: AbortSignal.timeout((timeoutSec + 40) * 1000),
  });
  if (!res.ok) return { exitCode: null, output: `HTTP ${res.status}: ${(await res.text()).slice(0, 120)}` };
  const j = (await res.json()) as { exitCode?: number; result?: string; stdout?: string; output?: string };
  return { exitCode: j.exitCode ?? null, output: j.result ?? j.stdout ?? j.output ?? '' };
}

async function waitRunning(id: string, maxSec = 90): Promise<boolean> {
  for (let i = 0; i < maxSec / 2; i++) {
    const r = await call(`/sandbox/${id}`);
    if (r.status === 200) {
      const s = (JSON.parse(r.body) as { state?: string }).state?.toLowerCase();
      if (s === 'started' || s === 'running') return true;
      if (s === 'error' || s?.includes('error')) return false;
    }
    await new Promise((r2) => setTimeout(r2, 2000));
  }
  return false;
}

async function main() {
  const key = getSecret('DAYTONA_API_KEY') ?? '';
  if (!key) throw new Error('DAYTONA_API_KEY missing');

  // 1) delete existing pool sandboxes to free the 10 GiB budget
  const list = await call('/sandbox?limit=50');
  const boxes = (JSON.parse(list.body) as { items?: Array<{ id: string; labels?: Record<string, string> }> }).items ?? [];
  for (const b of boxes) {
    if (b.labels?.pool === 'true') {
      const d = await call(`/sandbox/${b.id}`, { method: 'DELETE' });
      console.log('deleted pool sandbox', b.id.slice(0, 8), '->', d.status);
    }
  }

  // 2) create a daytona-large sandbox
  const create = await call('/sandbox', {
    method: 'POST',
    timeoutMs: 120_000,
    body: JSON.stringify({
      snapshot: 'daytona-large',
      user: 'daytona',
      env: { HOME: '/home/daytona', DEBIAN_FRONTEND: 'noninteractive' },
      labels: { 'android-agent': 'true', probe: 'large-test' },
      public: true,
      automaticDeletion: false,
      autoStopInterval: 0,
    }),
  } as RequestInit);
  console.log('create daytona-large ->', create.status, create.body.slice(0, 260));
  if (create.status !== 200 && create.status !== 201) return;
  const dto = JSON.parse(create.body) as { id?: string; cpu?: number; memory?: number; disk?: number; state?: string };
  if (!dto.id) return;

  // 3) wait for running, then verify specs + ROOT
  const running = await waitRunning(dto.id);
  console.log('running:', running);
  const info = await call(`/sandbox/${dto.id}`);
  const infoDto = JSON.parse(info.body) as { cpu?: number; memory?: number; disk?: number };
  console.log(`specs: cpu=${infoDto.cpu} mem=${infoDto.memory}GiB disk=${infoDto.disk}GB`);

  const specs = await exec(dto.id, 'nproc && free -h | head -2 && df -h / | tail -1 && cat /sys/fs/cgroup/cpu.max 2>/dev/null; echo ---; whoami; id -u; sudo -n id -u 2>&1', '/home/daytona', 30);
  console.log('exec output:\n' + specs.output);

  const apt = await exec(dto.id, 'sudo -n apt-get update -qq 2>&1 | tail -1; echo apt-rc=$?', '/home/daytona', 90);
  console.log('apt as root:', apt.output.trim().slice(0, 200));

  const node = await exec(dto.id, 'node --version 2>/dev/null; python3 --version 2>/dev/null; which gcc git curl | tr "\n" " "', '/home/daytona', 30);
  console.log('toolchain:', node.output.trim());

  console.log('SANDBOX_ID=' + dto.id);
}

main();

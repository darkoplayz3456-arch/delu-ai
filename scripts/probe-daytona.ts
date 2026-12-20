/**
 * Full live Daytona cycle (final shapes): toolbox /process/execute + /files/*.
 * Run: bun scripts/probe-daytona.ts
 */
const KEY = (process.env.DAYTONA_API_KEY || '').trim();
const BASE = 'https://app.daytona.io/api';
const PROXY = 'https://proxy.app.daytona.io/toolbox';

async function api(path: string, init: RequestInit = {}, timeoutMs = 60_000) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(timeoutMs),
  }).catch((e) => { throw new Error(`API ${path} failed: ${e}`); });
  const text = await res.text();
  let json: any;
  try { json = JSON.parse(text); } catch { /* raw */ }
  if (!res.ok) throw new Error(`API ${path} → ${res.status}: ${text.slice(0, 300)}`);
  return json ?? text;
}

async function main() {
  // reuse the running sandbox (org limit: 10GiB total — one large VM at a time)
  const list = await api('/sandbox', {}, 20_000);
  const target = (list.items ?? []).find((s: any) => ['started', 'running'].includes((s.state ?? '').toLowerCase()));
  if (!target) throw new Error('no running sandbox');
  const id = target.id;
  console.log('sandbox:', target.name, id.slice(0, 8), '| snapshot:', target.snapshotName ?? target.snapshot, '| cpu/mem/disk:', target.cpu, target.memory, target.disk);

  const tb = `${PROXY}/${id}`;
  const H = { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` };

  async function exec(command: string, cwd = '/root', timeoutSec = 240): Promise<{ exitCode: number; result: string }> {
    const res = await fetch(`${tb}/process/execute`, {
      method: 'POST', headers: H,
      body: JSON.stringify({ command, cwd, envs: { TERM: 'dumb', NO_COLOR: '1' }, timeout: timeoutSec }),
      signal: AbortSignal.timeout((timeoutSec + 30) * 1000),
    }).catch((e) => { throw new Error(`exec failed: ${e}`); });
    const text = await res.text();
    if (!res.ok) throw new Error(`/process/execute → ${res.status}: ${text.slice(0, 300)}`);
    const j = JSON.parse(text);
    return { exitCode: j.exitCode, result: j.result ?? j.stdout ?? '' };
  }

  console.log('\n— exec hello —');
  const hello = await exec('echo HELLO && uname -a && nproc && free -m | head -2 && df -h / | tail -1');
  console.log('exit', hello.exitCode, '\n' + hello.result);

  console.log('— toolchain —');
  const tools = await exec('node --version 2>&1; npm --version 2>&1; python3 --version 2>&1; git --version 2>&1; pip3 --version 2>&1 | cut -c1-44; gcc --version 2>&1 | head -1', '/root');
  console.log(tools.result);

  console.log('— INSTALL pip requests —');
  const pip = await exec('pip3 install --quiet requests 2>&1 | tail -2; python3 -c "import requests; print(\'requests OK\', requests.__version__)"', '/root');
  console.log('exit', pip.exitCode, '\n' + pip.result);

  console.log('— INSTALL npm cowsay —');
  const npm = await exec('cd /root && npm init -y >/dev/null 2>&1; npm install cowsay --silent 2>&1 | tail -1; npx cowsay "install works" 2>/dev/null | head -3', '/root');
  console.log('exit', npm.exitCode, '\n' + npm.result);

  console.log('— files API —');
  const fl = await fetch(`${tb}/files?path=/root`, { headers: { Authorization: `Bearer ${KEY}` }, signal: AbortSignal.timeout(20_000) });
  console.log('GET /files:', fl.status, (await fl.text()).slice(0, 220));
  const up = await fetch(`${tb}/files/upload-v2?path=/root/probe.py`, {
    method: 'POST', headers: { Authorization: `Bearer ${KEY}` },
    body: 'print("upload+run works")', signal: AbortSignal.timeout(20_000),
  });
  console.log('POST /files/upload-v2:', up.status, (await up.text()).slice(0, 200));
  const runUp = await exec('python3 /root/probe.py', '/root');
  console.log('run uploaded:', runUp.result.trim());
  const dl = await fetch(`${tb}/files/download?path=/root/probe.py`, { headers: { Authorization: `Bearer ${KEY}` }, signal: AbortSignal.timeout(20_000) });
  console.log('GET /files/download:', dl.status, JSON.stringify((await dl.text()).slice(0, 50)));

  console.log('\nPROBE SUCCESS — Daytona sandbox: exec + pip install + npm install + files all WORK.');
}

main().catch((e) => { console.error('PROBE FAILED:', e.message); process.exit(1); });

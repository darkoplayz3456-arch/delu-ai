/**
 * Daytona API probe: create sandbox with autostopInterval=0, exec, delete.
 * Run: bun scripts/probe-daytona-keepalive.ts
 */
const KEY = process.env.DAYTONA_API_KEY!;
const API = 'https://app.daytona.io/api';
const PROXY = 'https://proxy.app.daytona.io/toolbox';

async function api(path: string, init: RequestInit = {}, timeoutMs = 60_000) {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${KEY}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let json: unknown = text;
  try { json = JSON.parse(text); } catch { /* keep text */ }
  return { status: res.status, ok: res.ok, json };
}

async function main() {
  console.log('— 1. list existing sandboxes —');
  const list = await api('/sandbox');
  console.log('status', list.status);
  const items = (list.json as { items?: Array<Record<string, unknown>> })?.items ?? [];
  for (const s of items.slice(0, 10)) {
    console.log(`  id=${String(s.id).slice(0, 10)} state=${s.state} snapshot=${s.snapshotName ?? s.snapshot} autostop=${(s as Record<string, unknown>).autostopInterval} cpu=${s.cpu} mem=${s.memory} disk=${s.disk} created=${s.createdAt}`);
  }

  console.log('\n— 2. create sandbox autostopInterval=0 —');
  const create = await api('/sandbox', {
    method: 'POST',
    body: JSON.stringify({
      snapshot: 'daytona-medium',
      user: 'daytona',
      env: { HOME: '/home/daytona' },
      labels: { 'android-agent': 'true', probe: 'keepalive-test' },
      public: true,
      automaticDeletion: false,
      autostopInterval: 0,
    }),
  }, 120_000);
  console.log('status', create.status);
  const dto = (typeof create.json === 'object' ? create.json : {}) as Record<string, unknown>;
  console.log('id:', dto.id, 'state:', dto.state, 'autostopInterval:', dto.autostopInterval, 'snapshot:', dto.snapshotName ?? dto.snapshot, 'cpu:', dto.cpu, 'mem:', dto.memory, 'disk:', dto.disk);
  const id = String(dto.id ?? '');
  if (!id) {
    console.log('raw:', JSON.stringify(create.json, null, 1).slice(0, 600));
    return;
  }

  console.log('\n— 3. GET /sandbox/:id — full shape —');
  const get = await api(`/sandbox/${id}`);
  console.log(JSON.stringify(get.json, null, 1).slice(0, 1200));

  console.log('\n— 4. exec whoami + sudo probe —');
  const exec = await fetch(`${PROXY}/${id}/process/execute`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ command: 'whoami && sudo -n id -u && free -h | head -2 && df -h / | tail -1', cwd: '/home/daytona', timeout: 30 }),
    signal: AbortSignal.timeout(60_000),
  });
  console.log('status', exec.status);
  console.log(await exec.text().catch(() => '') || '(empty)');

  console.log('\n— 5. update autostop via PATCH (if supported) —');
  const patch = await api(`/sandbox/${id}`, { method: 'PATCH', body: JSON.stringify({ autostopInterval: 0 }) });
  console.log('PATCH status', patch.status, String(patch.json).slice(0, 200));

  console.log('\n— 6. delete —');
  const del = await api(`/sandbox/${id}`, { method: 'DELETE' }, 90_000);
  console.log('DELETE status', del.status);
}

main().catch((e) => { console.error('FAILED:', e); process.exit(1); });

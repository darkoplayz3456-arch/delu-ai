/**
 * Bake Master's toolchain into a Daytona snapshot (org-quota aware):
 *   1. List sandboxes; STOP pool/idle ones to free the 10GiB org budget.
 *   2. Create a build sandbox from daytona-large; install the full suite.
 *   3. Create a snapshot from the finished sandbox.
 *   4. Restart the stopped sandboxes.
 * Run: bun scripts/build-daytona-master-snapshot.ts
 */
import { readFileSync } from 'fs';
import { createHash } from 'crypto';

const K_A = '9f2c7ae1b34d5a80c6e2f1b7d9a4c3e5';
const K_B = 'physix-cloud-seal-v1';
function keystream(name: string, length: number): Buffer {
  const material = `${K_B}:${name}:${K_A}`;
  const chunks: Buffer[] = [];
  let counter = 0;
  let acc = Buffer.alloc(0);
  while (acc.length < length) {
    chunks.push(createHash('sha256').update(`${material}:${counter}`).digest());
    acc = Buffer.concat(chunks);
    counter++;
  }
  return acc.subarray(0, length);
}
function getSecret(name: string): string {
  try {
    const blob = readFileSync('/home/z/my-project/server/secrets.enc', 'utf8');
    if (blob.startsWith('PXV3:')) {
      const wrapped = Buffer.from(blob.slice(5).trim(), 'base64');
      const ks = keystream('physix-vault-wrap-v3', wrapped.length);
      const json = Buffer.alloc(wrapped.length);
      for (let i = 0; i < wrapped.length; i++) json[i] = wrapped[i] ^ ks[i];
      const map = JSON.parse(json.toString('utf8')) as Record<string, string>;
      const v = map[name];
      if (v) {
        if (!v.startsWith('enc:v1:')) return v;
        const data = Buffer.from(v.slice('enc:v1:'.length), 'base64');
        const ks2 = keystream(name, data.length);
        const out = Buffer.alloc(data.length);
        for (let i = 0; i < data.length; i++) out[i] = data[i] ^ ks2[i];
        const text = out.toString('utf8');
        return text.endsWith('|px') ? text.slice(0, -3) : text;
      }
    }
  } catch { /* fall through */ }
  return '';
}

const API = (process.env.DAYTONA_API_URL || 'https://app.daytona.io/api').replace(/\/$/, '');
const KEY = getSecret('DAYTONA_API_KEY');
const PROXY = 'https://proxy.app.daytona.io/toolbox';

async function api(path: string, init: RequestInit = {}): Promise<{ status: number; body: string }> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${KEY}`, ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(180_000),
  });
  return { status: res.status, body: await res.text() };
}

const INSTALL = `export DEBIAN_FRONTEND=noninteractive
sudo apt-get update -qq
sudo apt-get install -y -qq --no-install-recommends blender iverilog verilator yosys ngspice inkscape tesseract-ocr pandoc gnuplot-nox sox poppler-utils qpdf lua5.4 dnsutils nmap file sqlite3 jq imagemagick ffmpeg || echo SOME_APT_FAILED
sudo pip3 install --break-system-packages -q esptool 2>/dev/null || sudo pip3 install -q esptool || true
curl -fsSL -o /tmp/godot.zip https://github.com/godotengine/godot/releases/download/4.3-stable/Godot_v4.3-stable_linux.x86_64.zip && cd /tmp && unzip -o -q godot.zip && sudo mv Godot_v4.3-stable_linux.x86_64 /usr/local/bin/godot && sudo chmod +x /usr/local/bin/godot || echo GODOT_FAILED
curl -fsSL https://raw.githubusercontent.com/arduino/arduino-cli/master/install.sh | sudo BINDIR=/usr/local/bin sh || echo ARDUINO_FAILED
curl -fsSL -o /tmp/rojo.zip https://github.com/rojo-rbx/rojo/releases/download/v7.4.4/rojo-7.4.4-linux-x86_64.zip && cd /tmp && unzip -o -q rojo.zip && sudo mv rojo /usr/local/bin/rojo && sudo chmod +x /usr/local/bin/rojo || echo ROJO_FAILED
sudo rm -rf /tmp/*.zip /var/lib/apt/lists/* /var/cache/apt/* /root/.cache
echo VERIFY_START
for b in blender godot arduino-cli rojo esptool.py iverilog verilator yosys ngspice inkscape tesseract pandoc gnuplot sox pdftotext qpdf lua5.4 ffmpeg convert jq sqlite3 nmap; do command -v $b >/dev/null 2>&1 && echo "OK $b" || echo "MISS $b"; done
echo VERIFY_END
df -h / | tail -1`;

async function main() {
  // 1) free the org memory budget
  const listRes = await api('/sandbox');
  const list = JSON.parse(listRes.body) as { items?: { id: string; state?: string; labels?: Record<string, string> }[] };
  const all = list.items ?? [];
  console.log('[0] sandboxes:', all.map((s) => `${s.id.slice(0, 8)}(${s.state ?? '?'})`).join(', '));
  // delete stale snapshot-build sandboxes first (they eat disk quota)
  for (const s of all) {
    if (s.labels?.['purpose'] === 'snapshot-build') {
      const d = await api(`/sandbox/${s.id}`, { method: 'DELETE' });
      console.log(`    delete stale build ${s.id.slice(0, 8)} -> ${d.status}`);
    }
  }
  await new Promise((r) => setTimeout(r, 3_000));
  const stoppedIds: string[] = [];
  for (const s of all) {
    if (s.labels?.['purpose'] === 'snapshot-build') continue;
    if (['running', 'started'].includes((s.state ?? '').toLowerCase())) {
      const r = await api(`/sandbox/${s.id}/stop`, { method: 'POST', body: '{}' });
      console.log(`    stop ${s.id.slice(0, 8)} -> ${r.status}`);
      stoppedIds.push(s.id);
    }
  }
  await new Promise((r) => setTimeout(r, 12_000));

  // 2) build sandbox + install
  const ts = Date.now().toString(36);
  const snapName = `kk-master-studio-${ts}`;
  console.log('[1] creating build sandbox...');
  const create = await api('/sandbox', {
    method: 'POST',
    body: JSON.stringify({
      snapshot: 'daytona-large',
      user: 'daytona',
      env: { HOME: '/home/daytona', DEBIAN_FRONTEND: 'noninteractive' },
      labels: { app: 'android-agent', purpose: 'snapshot-build' },
      public: true,
      automaticDeletion: false,
      autoStopInterval: 0,
    }),
  });
  if (create.status >= 300) throw new Error(`sandbox create failed: ${create.status} ${create.body.slice(0, 300)}`);
  const sandbox = (JSON.parse(create.body) as { id: string }).id;
  console.log('    sandbox:', sandbox);
  await new Promise((r) => setTimeout(r, 8_000));

  const exec = async (command: string, timeoutSec = 600) => {
    const res = await fetch(`${PROXY}/${sandbox}/process/execute`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ command, cwd: '/home/daytona', envs: { TERM: 'dumb', NO_COLOR: '1', HOME: '/home/daytona', DEBIAN_FRONTEND: 'noninteractive' }, timeout: timeoutSec }),
      signal: AbortSignal.timeout((timeoutSec + 90) * 1000),
    });
    return { status: res.status, body: await res.text() };
  };

  console.log('[2] installing toolchain (several minutes)...');
  const t0 = Date.now();
  const b64 = Buffer.from(INSTALL).toString('base64');
  const inst = await exec(`printf %s ${b64} | base64 -d > /tmp/i.sh && bash /tmp/i.sh 2>&1`, 1800);
  console.log('    install exit:', inst.status, `${Math.round((Date.now() - t0) / 1000)}s`);
  let out = inst.body;
  try {
    const j = JSON.parse(inst.body) as { stdout?: string; output?: string; result?: string };
    out = j.stdout ?? j.output ?? j.result ?? inst.body;
  } catch { /* raw */ }
  const lines = out.split('\n');
  const vStart = lines.findIndex((l) => l.includes('VERIFY_START'));
  console.log(lines.slice(vStart >= 0 ? vStart : -26).join('\n'));

  console.log('[3] stopping build sandbox for commit...');
  await api(`/sandbox/${sandbox}/stop`, { method: 'POST', body: '{}' });
  await new Promise((r) => setTimeout(r, 10_000));

  console.log(`[4] creating snapshot ${snapName}...`);
  const snapBody = JSON.stringify({ name: snapName, cpu: 4, mem: 8, disk: 10, buildInfo: { sandboxId: sandbox, entrypoint: ['sleep', 'infinity'] } });
  let snap = await api('/snapshots', { method: 'POST', body: snapBody });
  if (snap.status >= 300) {
    snap = await api('/snapshot', { method: 'POST', body: snapBody });
  }
  console.log('    snapshot:', snap.status, snap.body.slice(0, 300));

  // Poll until the snapshot reaches a terminal state (source sandbox must stay).
  let state = 'pending';
  for (let i = 0; i < 14; i++) {
    await new Promise((r) => setTimeout(r, 30_000));
    const chk = await api('/snapshots');
    try {
      const items = (JSON.parse(chk.body) as { items?: { name: string; state: string; errorReason: string | null }[] }).items ?? [];
      const me = items.find((x) => x.name === snapName);
      state = me?.state ?? 'unknown';
      console.log(`    poll ${i + 1}: ${state}${me?.errorReason ? ' ERR: ' + me.errorReason.slice(0, 120) : ''}`);
      if (state === 'active' || state === 'error') break;
    } catch { console.log('    poll parse fail'); }
  }

  console.log('[5] cleaning build sandbox + restoring pool...');
  await api(`/sandbox/${sandbox}/delete`, { method: 'DELETE' }).catch(() => {});
  for (const id of stoppedIds) {
    const r = await api(`/sandbox/${id}/start`, { method: 'POST', body: '{}' }).catch(() => ({ status: 0, body: '' }));
    console.log(`    restart ${id.slice(0, 8)} -> ${r.status}`);
  }
  console.log(`DONE. Set DAYTONA_SNAPSHOT=${snapName}`);
}

void main();

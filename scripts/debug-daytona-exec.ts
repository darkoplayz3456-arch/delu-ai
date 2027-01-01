// Debug raw exec + snapshot schema on Daytona.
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
  const blob = readFileSync('/home/z/my-project/server/secrets.enc', 'utf8');
  const wrapped = Buffer.from(blob.slice(5).trim(), 'base64');
  const ksFull = keystream('physix-vault-wrap-v3', wrapped.length);
  const json = Buffer.alloc(wrapped.length);
  for (let i = 0; i < wrapped.length; i++) json[i] = wrapped[i] ^ ksFull[i];
  const map = JSON.parse(json.toString('utf8')) as Record<string, string>;
  const v = map[name] ?? '';
  if (!v.startsWith('enc:v1:')) return v;
  const data = Buffer.from(v.slice('enc:v1:'.length), 'base64');
  const ks2 = keystream(name, data.length);
  const out = Buffer.alloc(data.length);
  for (let i = 0; i < data.length; i++) out[i] = data[i] ^ ks2[i];
  const text = out.toString('utf8');
  return text.endsWith('|px') ? text.slice(0, -3) : text;
}

const KEY = getSecret('DAYTONA_API_KEY');
const API = 'https://app.daytona.io/api';
const PROXY = 'https://proxy.app.daytona.io/toolbox';

async function main() {
  const list = JSON.parse(await (await fetch(`${API}/sandbox`, { headers: { authorization: `Bearer ${KEY}` } })).text()) as { items?: { id: string; labels?: Record<string, string> }[] };
  const items = list.items ?? [];
  console.log('sandboxes:', items.map((s) => s.id.slice(0, 8)).join(','));
  const sbx = items.find((s) => s.labels?.['purpose'] === 'snapshot-build')?.id ?? items[0]?.id;
  console.log('using:', sbx?.slice(0, 8));

  // raw exec dump
  const res = await fetch(`${PROXY}/${sbx}/process/execute`, {
    method: 'POST',
    headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ command: 'echo AAATEST && uname -m && apt-get update -qq 2>&1 | tail -2', cwd: '/home/daytona', envs: { TERM: 'dumb' }, timeout: 120 }),
  });
  console.log('exec HTTP', res.status);
  console.log('raw:', (await res.text()).slice(0, 600));

  // snapshot schema probe
  for (const p of ['/snapshot', '/snapshots']) {
    const r = await fetch(`${API}${p}`, { headers: { authorization: `Bearer ${KEY}` } });
    console.log(p, r.status, (await r.text()).slice(0, 800));
  }
}

void main();

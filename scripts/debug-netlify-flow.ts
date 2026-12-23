/** Verbose Netlify file-digest deploy debug — prints every request/response. */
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
    const h = createHash('sha256').update(`${material}:${counter}`).digest();
    chunks.push(h);
    acc = Buffer.concat(chunks);
    counter++;
  }
  return acc.subarray(0, length);
}

function unseal(name: string, sealed: string): string | null {
  const raw = Buffer.from(sealed, 'base64');
  const ks = keystream(name, raw.length);
  const out = Buffer.alloc(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw[i] ^ ks[i];
  const t = out.toString('utf8');
  return t.endsWith('|px') ? t.slice(0, -3) : null;
}

function loadVaultToken(name: string): string {
  const blob = readFileSync('/home/z/my-project/server/secrets.enc', 'utf8').trim();
  const wrapped = Buffer.from(blob.slice(5), 'base64');
  const ks = keystream('physix-vault-wrap-v3', wrapped.length);
  const json = Buffer.alloc(wrapped.length);
  for (let i = 0; i < wrapped.length; i++) json[i] = wrapped[i] ^ ks[i];
  const vault = JSON.parse(json.toString('utf8')) as Record<string, string>;
  return vault[name]?.startsWith('enc:v1:') ? unseal(name, vault[name].slice(7)) ?? '' : '';
}

const TOK = loadVaultToken('NETLIFY_TOKEN');
const API = 'https://api.netlify.com/api/v1';
const H = { Authorization: `Bearer ${TOK}`, 'User-Agent': 'PhysixCloud/1.0' };

async function api(path: string, init: RequestInit = {}): Promise<{ status: number; body: string }> {
  const res = await fetch(`${API}${path}`, { ...init, headers: { ...H, ...(init.headers as Record<string, string>) }, signal: AbortSignal.timeout(60_000) });
  return { status: res.status, body: await res.text() };
}

const files: Record<string, Buffer> = {
  'index.html': Buffer.from('<!doctype html><html><head><title>Debug Probe</title></head><body><h1>hello debug</h1></body></html>'),
  'app.js': Buffer.from("console.log('debug probe');\n"),
};

// 1) create site
const siteName = `physix-debug-${Math.random().toString(36).slice(2, 8)}`;
const site = await api('/sites', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: siteName }) });
console.log('site create:', site.status);
const siteData = JSON.parse(site.body);
console.log('site id:', siteData.id, '| name:', siteData.name, '| ssl_url:', siteData.ssl_url);

// 2) digest deploy
const digest: Record<string, string> = {};
for (const [p, buf] of Object.entries(files)) {
  digest[`/${p}`] = createHash('sha1').update(buf).digest('hex');
}
console.log('digest:', digest);

const dep = await api(`/sites/${siteData.id}/deploys`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ files: digest, async: false, production: true }),
});
console.log('deploy create:', dep.status);
const depData = JSON.parse(dep.body);
console.log('deploy id:', depData.id, '| state:', depData.state, '| required:', JSON.stringify(depData.required));

// 3) upload each file
for (const [p, buf] of Object.entries(files)) {
  const hash = createHash('sha1').update(buf).digest('hex');
  if (depData.required?.length && !depData.required.includes(hash)) {
    console.log(`skip ${p} (sha not required)`);
    continue;
  }
  const put = await api(`/deploys/${depData.id}/files/${`/${p}`}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/octet-stream' },
    body: new Uint8Array(buf),
  });
  console.log(`PUT /${p} (${hash.slice(0, 8)}):`, put.status, put.body.slice(0, 120));
}

// 4) poll
for (let i = 0; i < 10; i++) {
  await new Promise((r) => setTimeout(r, 1500));
  const poll = await api(`/deploys/${depData.id}`);
  const d = JSON.parse(poll.body);
  console.log('poll:', d.state);
  if (d.state === 'ready' || d.state === 'error') {
    if (d.state === 'ready') {
      const live = await fetch(`https://${siteName}.netlify.app/app.js`);
      console.log('live check app.js:', live.status, (await live.text()).slice(0, 40));
    }
    break;
  }
}

// cleanup
const del = await api(`/sites/${siteData.id}`, { method: 'DELETE' });
console.log('cleanup:', del.status);

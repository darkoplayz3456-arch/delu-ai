/**
 * PROD smoke test — chat streaming + Master persona + a real tool call
 * against the production deployment.
 * Run: bun scripts/e2e-prod-smoke.ts
 */
const BASE = 'https://android-agent-ten.vercel.app';
let COOKIE = '';

function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return { 'Content-Type': 'application/json', ...(COOKIE ? { cookie: COOKIE } : {}), ...extra };
}

async function req(path: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(`${BASE}${path}`, { ...init, headers: { ...(init.headers ?? {}), ...(COOKIE ? { cookie: COOKIE } : {}) } });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie && !COOKIE) COOKIE = setCookie.split(';')[0];
  return res;
}

let pass = 0, fail = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}${detail ? ` — ${detail}` : ''}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

async function runChat(conversationId: string, message: string, deepThink: boolean): Promise<{ text: string; thinking: number; tools: string[]; errors: string[] }> {
  const res = await req('/api/chat', {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ conversationId, message, settings: { provider: 'nvidia', model: 'nvidia/nemotron-3.5-super-vl-120b-a12b', deepThink } }),
  });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}: ${(await res.text().catch(() => '')).slice(0, 150)}`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const out = { text: '', thinking: 0, tools: [] as string[], errors: [] as string[] };
  const timer = setTimeout(() => reader.cancel().catch(() => {}), 240_000);
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf('\n\n')) !== -1) {
      const frame = buf.slice(0, i); buf = buf.slice(i + 2);
      for (const line of frame.split('\n')) {
        const t = line.trim();
        if (!t.startsWith('data:')) continue;
        try {
          const ev = JSON.parse(t.slice(5)) as Record<string, unknown> & { type: string };
          if (ev.type === 'delta') out.text += String(ev.text ?? '');
          else if (ev.type === 'thinking') out.thinking += String(ev.text ?? '').length;
          else if (ev.type === 'tool_start') out.tools.push(String(ev.name));
          else if (ev.type === 'error') out.errors.push(String(ev.message ?? ''));
        } catch { /* skip */ }
      }
    }
  }
  clearTimeout(timer);
  return out;
}

async function main() {
  const status = await (await fetch(`${BASE}/api/engine/status`)).json() as { online: boolean };
  check('engine online', status.online === true, JSON.stringify(status));

  const reg = await req('/api/auth/register', { method: 'POST', body: JSON.stringify({ email: `prod.smoke.${Date.now().toString(36)}@test.local`, password: 'E2eTest!2026x', name: 'Master' }) });
  check('register on Postgres', reg.ok);

  const conv = (await (await req('/api/conversations', { method: 'POST', body: '{}' })).json()) as { id?: string; conversation?: { id: string } };
  const conversationId = conv.id ?? conv.conversation?.id;
  check('conversation on Postgres', Boolean(conversationId));
  if (!conversationId) process.exit(1);

  const r1 = await runChat(conversationId, 'Who am I to you? One short sentence, no tools.', true);
  check('no provider errors', r1.errors.length === 0, r1.errors[0]?.slice(0, 120));
  check('addresses Master', /master/i.test(r1.text), r1.text.slice(0, 100).replace(/\n/g, ' '));

  const r2 = await runChat(conversationId, 'Use the run_shell tool to run exactly: env_info — then say which Blender version it printed.', true);
  check('no provider errors', r2.errors.length === 0, r2.errors[0]?.slice(0, 120));
  check('tool called', r2.tools.includes('run_shell') || r2.tools.length > 0, r2.tools.join(','));
  check('blender version surfaced', /Blender 4\./.test(r2.tools.join(' ') + r2.text), '');

  console.log(`\nPROD SMOKE: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

void main();

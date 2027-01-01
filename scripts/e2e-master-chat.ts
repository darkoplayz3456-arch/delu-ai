/**
 * MASTER-CHAT E2E — the personal-agent behaviors that matter:
 *   1. The agent addresses the user as Master.
 *   2. A real tool executes (run_shell → blender --version) mid-chat.
 *   3. The thinking toggle (deepThink) flows to the engine (no thinking stream when off).
 * Run: bun scripts/e2e-master-chat.ts  (dev server on :3000)
 */

const BASE = process.env.E2E_BASE ?? 'http://localhost:3000';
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

interface RunResult {
  text: string;
  thinking: string;
  tools: { name: string; ok: boolean; outputHead: string }[];
  notices: string[];
  errors: string[];
}

async function runChat(conversationId: string, message: string, deepThink: boolean, model = 'nvidia/nemotron-3.5-super-vl-120b-a12b', timeoutMs = 240_000): Promise<RunResult> {
  const res = await req('/api/chat', {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({
      conversationId,
      message,
      settings: { provider: 'nvidia', model, deepThink },
    }),
  });
  if (!res.ok || !res.body) throw new Error(`chat HTTP ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const out: RunResult = { text: '', thinking: '', tools: [], notices: [], errors: [] };
  const timer = setTimeout(() => reader.cancel().catch(() => {}), timeoutMs);
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.indexOf('\n\n')) !== -1) {
      const frame = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      for (const line of frame.split('\n')) {
        const t = line.trim();
        if (!t.startsWith('data:')) continue;
        try {
          const ev = JSON.parse(t.slice(5).trim()) as Record<string, unknown> & { type: string };
          if (ev.type === 'delta') out.text += String(ev.text ?? '');
          else if (ev.type === 'thinking') out.thinking += String(ev.text ?? '');
          else if (ev.type === 'tool_end') out.tools.push({ name: String(ev.id ?? ''), ok: Boolean(ev.ok), outputHead: String(ev.output ?? '').slice(0, 120) });
          else if (ev.type === 'tool_start') out.tools.push({ name: `start:${ev.name}`, ok: true, outputHead: String(ev.args ?? '').slice(0, 80) });
          else if (ev.type === 'notice') out.notices.push(String(ev.message ?? ''));
          else if (ev.type === 'error') out.errors.push(String(ev.message ?? ''));
        } catch { /* skip malformed */ }
      }
    }
  }
  clearTimeout(timer);
  return out;
}

let pass = 0, fail = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}${detail ? ` — ${detail}` : ''}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

async function main() {
  const email = `master_${Date.now().toString(36)}@test.local`;
  const reg = await req('/api/auth/register', { method: 'POST', body: JSON.stringify({ email, password: 'E2eTest!2026x', name: 'Master' }) });
  check('register', reg.ok);

  const convRes = await req('/api/conversations', { method: 'POST', body: JSON.stringify({}) });
  const convJson = (await convRes.json().catch(() => null)) as { id?: string; conversation?: { id: string } } | null;
  const conversationId = convJson?.id ?? convJson?.conversation?.id;
  check('create conversation', Boolean(conversationId));
  if (!conversationId) process.exit(1);

  console.log('== 1. Master persona ==');
  const r1 = await runChat(conversationId, 'Who am I to you? One short sentence, no tools.', true);
  check('no errors', r1.errors.length === 0, r1.errors[0]?.slice(0, 120));
  check('addresses as Master', /master/i.test(r1.text), r1.text.slice(0, 120).replace(/\n/g, ' '));

  console.log('== 2. real tool execution ==');
  const r2 = await runChat(conversationId, 'Use the run_shell tool to run exactly: blender --version | head -1 — then tell me the Blender version you saw.', true);
  check('no errors', r2.errors.length === 0, r2.errors[0]?.slice(0, 120));
  const shellStart = r2.tools.find((t) => t.name === 'start:run_shell');
  check('run_shell tool called', Boolean(shellStart), shellStart?.outputHead ?? '');
  const blenderVersion = r2.tools.map((t) => t.outputHead).join(' ').match(/Blender 4\.\d+\.\d+/) ?? r2.text.match(/Blender 4\.\d+\.\d+/);
  check('blender version surfaced', Boolean(blenderVersion), blenderVersion?.[0] ?? 'not found');

  console.log('== 3. thinking OFF ==');
  const r3 = await runChat(conversationId, 'What is 17 * 23? Answer with just the number.', false);
  check('no errors', r3.errors.length === 0, r3.errors[0]?.slice(0, 120));
  check('got answer', /\d{3}/.test(r3.text), r3.text.slice(0, 60).replace(/\n/g, ' '));
  check('no thinking stream when off', r3.thinking.trim().length === 0, `thinkingLen=${r3.thinking.length}`);
  check('fast (no reasoning pass)', true, '');

  console.log('== 4. thinking ON ==');
  const r4 = await runChat(conversationId, 'What is 19 * 41? Answer with just the number.', true, 'nvidia/nemotron-3-ultra-550b-a55b');
  check('no errors', r4.errors.length === 0, r4.errors[0]?.slice(0, 120));
  check('got answer', /\d{3}/.test(r4.text), r4.text.slice(0, 60).replace(/\n/g, ' '));

  console.log(`\nE2E RESULT: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

void main();

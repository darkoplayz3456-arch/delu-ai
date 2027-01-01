/**
 * Probe every NVIDIA NIM chat candidate for Master's fleet: streaming chat
 * (must answer PONG) + a REAL tool call (get_time). Serial, 120s timeout.
 * Run: bun scripts/probe-nvidia-fleet.ts
 */
import { readFileSync } from 'fs';
import { createHash } from 'crypto';

// Inline vault decrypt (standalone — server-only import not usable from plain bun scripts)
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
  const line = readFileSync('/home/z/my-project/.env', 'utf8').split('\n').find((l) => l.startsWith(`${name}=`));
  return (line?.slice(name.length + 1) ?? '').trim().replace(/^"/, '').replace(/"$/, '');
}

const BASE = 'https://integrate.api.nvidia.com/v1';
const KEY = getSecret('NVIDIA_API_KEY');
if (!KEY) { console.error('NVIDIA_API_KEY missing'); process.exit(1); }

const CANDIDATES = [
  'nvidia/nemotron-3-ultra-550b-a55b',
  'nvidia/nemotron-3.5-super-vl-120b-a12b',
  'nvidia/nemotron-3.5-lightning-30b-a3b',
  'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
  'nvidia/nemotron-3.5-decision-8b',
  'nvidia/nemotron-3.5-bolt-e4b',
  'nvidia/cosmos-reason2-8b',
  'nvidia/ising-calibration-1.5-31b',
];

interface Result {
  id: string; chatOk: boolean; chatMs: number; head?: string;
  toolOk?: boolean; toolMs?: number; toolName?: string; err?: string;
}

async function chatProbe(model: string): Promise<Result> {
  const t0 = Date.now();
  try {
    const res = await fetch(`${BASE}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${KEY}` },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: 'Reply with exactly: PONG' }],
        stream: true,
        max_tokens: 512,
        chat_template_kwargs: { thinking: false },
      }),
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      return { id: model, chatOk: false, chatMs: Date.now() - t0, err: `HTTP ${res.status}: ${body.slice(0, 160)}` };
    }
    let text = '';
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      text += dec.decode(value, { stream: true });
      if (text.includes('[DONE]')) break;
      if (text.length > 8000) break;
    }
    void reader.cancel().catch(() => {});
    const ms = Date.now() - t0;
    let head = '';
    for (const line of text.split('\n')) {
      const l = line.trim();
      if (!l.startsWith('data:')) continue;
      const payload = l.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        const j = JSON.parse(payload) as { choices?: { delta?: { content?: string } }[] };
        head += j.choices?.[0]?.delta?.content ?? '';
      } catch { /* skip */ }
      if (head.length > 60) break;
    }
    const pong = /PONG/i.test(head);
    return { id: model, chatOk: pong, chatMs: ms, head: head.slice(0, 50), err: pong ? undefined : 'no PONG in stream' };
  } catch (e) {
    return { id: model, chatOk: false, chatMs: Date.now() - t0, err: e instanceof Error ? e.message.slice(0, 160) : String(e) };
  }
}

async function toolProbe(model: string): Promise<Result> {
  const t0 = Date.now();
  try {
    const res = await fetch(`${BASE}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${KEY}` },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: 'What time is it right now? Use the tool.' }],
        stream: true,
        max_tokens: 512,
        tools: [{
          type: 'function',
          function: {
            name: 'get_time',
            description: 'Returns the current UTC time',
            parameters: { type: 'object', properties: {}, required: [] },
          },
        }],
        tool_choice: 'auto',
        chat_template_kwargs: { thinking: false },
      }),
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      return { id: model, chatOk: false, chatMs: Date.now() - t0, err: `HTTP ${res.status}: ${body.slice(0, 160)}` };
    }
    const raw = await res.text();
    let name = '';
    for (const line of raw.split('\n')) {
      const l = line.trim();
      if (!l.startsWith('data:')) continue;
      const payload = l.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        const j = JSON.parse(payload) as { choices?: { delta?: { tool_calls?: { function?: { name?: string } }[] } }[] };
        for (const tc of j.choices?.[0]?.delta?.tool_calls ?? []) name += tc.function?.name ?? '';
      } catch { /* skip */ }
    }
    const ms = Date.now() - t0;
    const ok = name.trim().length > 0;
    return { id: model, chatOk: ok, chatMs: ms, toolOk: ok, toolName: name || undefined, err: ok ? undefined : 'no tool call' };
  } catch (e) {
    return { id: model, chatOk: false, chatMs: Date.now() - t0, err: e instanceof Error ? e.message.slice(0, 160) : String(e) };
  }
}

const results: Result[] = [];
for (const m of CANDIDATES) {
  const chat = await chatProbe(m);
  let tool: Result | null = null;
  if (chat.chatOk) tool = await toolProbe(m);
  const merged: Result = { ...chat, toolOk: tool?.toolOk, toolMs: tool?.toolMs, toolName: tool?.toolName, err: chat.err ?? tool?.err };
  results.push(merged);
  console.log(`${chat.chatOk ? 'CHAT_OK' : 'CHAT_FAIL'} ${(merged.toolOk ? 'TOOL_OK' : 'TOOL_NO') ?? ''} ${m} chat=${chat.chatMs}ms ${merged.toolName ? `tool=${merged.toolName}` : ''} ${merged.err ?? ''}`);
}
await import('fs').then((fs) => fs.writeFileSync('/home/z/my-project/scripts/nvidia-fleet-result.json', JSON.stringify(results, null, 2)));
console.log('saved scripts/nvidia-fleet-result.json');

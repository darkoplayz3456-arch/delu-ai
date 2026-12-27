/**
 * Probe wave: new fleet candidates (2026-12-27). Real streaming chat + real
 * tool call against both upstreams, serial, with timeouts.
 * Run: bun --preload ./scripts/bun-preload.ts scripts/probe-wave3.ts
 */
import { getSecret } from '../src/lib/secrets';

const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'get_weather',
      description: 'Get current weather for a city',
      parameters: {
        type: 'object',
        properties: { city: { type: 'string' }, unit: { type: 'string' } },
        required: ['city'],
      },
    },
  },
];

const CHAT_MSGS = [
  { role: 'user', content: 'Reply with exactly: ONLINE. Then name the city you would pick for a rainy-day coding session.' },
];

interface ProbeResult {
  id: string;
  provider: string;
  chat: boolean;
  tools: boolean;
  ms: number;
  detail: string;
}

async function probe(
  base: string,
  key: string,
  model: string,
  timeoutMs = 150_000,
): Promise<ProbeResult> {
  const t0 = Date.now();
  let chatOk = false;
  let toolsOk = false;
  let detail = '';
  try {
    // 1) plain chat
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, messages: CHAT_MSGS, stream: true }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok || !res.body) {
      return { id: model, provider: base.includes('nvidia') ? 'nim' : 'or', chat: false, tools: false, ms: Date.now() - t0, detail: `HTTP ${res.status}: ${(await res.text().catch(() => '')).slice(0, 120)}` };
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    let sawText = false;
    let completion = '';
    outer: for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') break outer;
        try {
          const j = JSON.parse(payload) as { choices?: { delta?: { content?: string; tool_calls?: { function?: { name?: string; arguments?: string } }[] } }[] };
          const delta = j.choices?.[0]?.delta;
          if (delta?.content) { sawText = true; completion += delta.content; }
        } catch { /* partial */ }
      }
    }
    chatOk = sawText && completion.trim().length > 0;
    detail = completion.trim().slice(0, 60).replace(/\n/g, ' ');

    // 2) tool call
    const t2 = Date.now();
    const res2 = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: 'What is the weather in Mumbai right now? Use the tool.' }],
        tools: TOOLS,
        stream: true,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res2.ok || !res2.body) {
      return { id: model, provider: base.includes('nvidia') ? 'nim' : 'or', chat: chatOk, tools: false, ms: Date.now() - t0, detail: `chat ok, tools HTTP ${res2.status}` };
    }
    const reader2 = res2.body.getReader();
    let buf2 = '';
    for (;;) {
      const { done, value } = await reader2.read();
      if (done) break;
      buf2 += dec.decode(value, { stream: true });
      let idx;
      while ((idx = buf2.indexOf('\n')) >= 0) {
        const line = buf2.slice(0, idx).trim();
        buf2 = buf2.slice(idx + 1);
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') continue;
        try {
          const j = JSON.parse(payload) as { choices?: { delta?: { tool_calls?: { function?: { name?: string; arguments?: string } }[] } }[] };
          const calls = j.choices?.[0]?.delta?.tool_calls;
          if (calls?.length && calls[0].function?.name) toolsOk = true;
        } catch { /* partial */ }
      }
    }
    return { id: model, provider: base.includes('nvidia') ? 'nim' : 'or', chat: chatOk, tools: toolsOk, ms: Date.now() - t0, detail: `${detail} | tools ${toolsOk ? 'CALLED' : 'no'} (${Math.round((Date.now() - t2) / 1000)}s)` };
  } catch (e) {
    return { id: model, provider: base.includes('nvidia') ? 'nim' : 'or', chat: chatOk, tools: toolsOk, ms: Date.now() - t0, detail: `ERR: ${e instanceof Error ? e.message : String(e)}`.slice(0, 140) };
  }
}

const OR_BASE = 'https://openrouter.ai/api/v1';
const NIM_BASE = 'https://integrate.api.nvidia.com/v1';

const OR_CANDIDATES = [
  'prime-intellect/intellect-4:free',
  'google/gemma-4-31b-it:free',
  'google/gemma-4-26b-a4b-it:free',
  'nvidia/nemotron-3-ultra-550b-a55b:free',
  'qwen/qwen3.7-flash',
  'deepseek/deepseek-v4.1-flash',
  'moonshotai/kimi-k3.2-flash',
  'minimax/minimax-m3',
  'tencent/hy4.1-flash',
  'qwen/qwen3-vl-30b-a3b-instruct',
  'mistralai/mistral-large-4-0',
  'bytedance-seed/seed-2.0-mini',
];

const NIM_CANDIDATES = [
  'moonshotai/kimi-k3.1-pro',
  'z-ai/glm-5.3-flash',
  'stepfun-ai/step-5-preview',
  'nvidia/nemotron-3-ultra-550b-a55b',
];

async function main() {
  const orKey = getSecret('OPENROUTER_API_KEY') ?? '';
  const nimKey = getSecret('NVIDIA_API_KEY') ?? '';
  console.log('=== OPENROUTER candidates ===');
  for (const id of OR_CANDIDATES) {
    const r = await probe(OR_BASE, orKey, id);
    console.log(`${r.chat && r.tools ? 'PASS' : r.chat ? 'PARTIAL' : 'FAIL'} [or] ${r.id} | ${r.ms}ms | ${r.detail}`);
  }
  console.log('=== NIM candidates ===');
  for (const id of NIM_CANDIDATES) {
    const r = await probe(NIM_BASE, nimKey, id);
    console.log(`${r.chat && r.tools ? 'PASS' : r.chat ? 'PARTIAL' : 'FAIL'} [nim] ${r.id} | ${r.ms}ms | ${r.detail}`);
  }
}

main();

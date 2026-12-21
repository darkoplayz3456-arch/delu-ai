/**
 * Streaming probe for candidate models: real chat stream + real tool call.
 * Run: bun scripts/probe-models-2026.ts
 */
const KEY = process.env.NVIDIA_API_KEY!;
const BASE = 'https://integrate.api.nvidia.com/v1';

const CANDIDATES = [
  'thinkingmachines/inkling-2-small',
  'nvidia/nemotron-3.5-bolt-e4b',
  'qwen/qwen4-35b-a3b',
];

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

async function streamOnce(body: Record<string, unknown>, timeoutMs = 150_000) {
  const res = await fetch(`${BASE}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${KEY}` },
    body: JSON.stringify({ ...body, stream: true }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok || !res.body) {
    return { ok: false as const, status: res.status, detail: (await res.text().catch(() => '')).slice(0, 140) };
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let text = '';
  let toolName = '';
  let firstChunkMs = 0;
  const t0 = Date.now();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!firstChunkMs) firstChunkMs = Date.now() - t0;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (payload === '[DONE]') continue;
      try {
        const j = JSON.parse(payload);
        const d = j.choices?.[0]?.delta;
        if (d?.content) text += d.content;
        if (d?.tool_calls?.[0]?.function?.name) toolName = d.tool_calls[0].function.name;
      } catch { /* partial */ }
    }
    if (text.length > 400 || toolName) break; // enough evidence
  }
  try { reader.releaseLock(); } catch { /* ignore */ }
  try { reader.cancel(); } catch { /* ignore */ }
  return { ok: true as const, text, toolName, firstChunkMs, totalMs: Date.now() - t0 };
}

async function main() {
  for (const m of CANDIDATES) {
    try {
      const r = await streamOnce({
        model: m,
        messages: [{ role: 'user', content: 'Reply with exactly: PROBE_OK' }],
        max_tokens: 1000,
      });
      const chat = !r.ok
        ? `FAIL ${r.status}: ${r.detail.slice(0, 90)}`
        : r.text.includes('PROBE_OK')
          ? `OK ttft=${r.firstChunkMs}ms`
          : `ODD ttft=${r.firstChunkMs}ms "${r.text.slice(0, 50)}"`;
      await new Promise((res) => setTimeout(res, 11_000));
      const r2 = await streamOnce({
        model: m,
        messages: [{ role: 'user', content: 'What is the weather in Tokyo? Use the get_weather tool.' }],
        tools: TOOLS,
        tool_choice: 'auto',
        max_tokens: 1000,
      });
      const tool = !r2.ok
        ? `FAIL ${r2.status}`
        : r2.toolName
          ? `TOOL_OK ${r2.toolName} ttft=${r2.firstChunkMs}ms`
          : `NO_TOOL "${r2.text.slice(0, 50)}"`;
      console.log(`${m.padEnd(44)} chat=${chat.padEnd(26)} ${tool}`);
    } catch (e) {
      console.log(`${m.padEnd(44)} ERR ${e instanceof Error ? e.message.slice(0, 100) : e}`);
    }
    await new Promise((res) => setTimeout(res, 11_000));
  }
}

main();

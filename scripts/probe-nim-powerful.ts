/**
 * Probe the NVIDIA NIM catalog for the HEAVIEST / most powerful chat models
 * and measure live latency + a real tiny completion for each.
 * Serial probes, 120s timeout each, no retries (we only want the truth).
 */
import { getSecret } from '../src/lib/secrets';

const BASE = 'https://integrate.api.nvidia.com/v1';
const KEY = getSecret('NVIDIA_API_KEY');

if (!KEY) {
  console.error('NVIDIA_API_KEY missing from vault');
  process.exit(1);
}

// Heaviness heuristic: rank candidate ids by big-parameter / flagship signals.
const HEAVY_PATTERNS: RegExp[] = [
  /405b/i, /671b/i, /r1$/i, /deepseek-r1/i, /235b/i, /501b/i, /550b/i,
  /oss-120b/i, /gpt-oss/i, /120b/i, /large/i, /70b/i, /49b/i, /31b/i,
  /kimi/i, /glm-4/i, /glm-5/i, /qwen3-coder/i, /qwen3-2/i, /llama-4/i,
  /maverick/i, /monster/i, /devstral/i, /minimax/i, /nemotron.*ultra/i,
  /nemotron.*super/i, /deepseek-v3/i, /deepseek-v4/i,
];

interface ModelRow {
  id: string;
  latencyMs?: number;
  ok?: boolean;
  sample?: string;
  error?: string;
  tools?: boolean;
}

async function listModels(): Promise<string[]> {
  const res = await fetch(`${BASE}/models`, {
    headers: { authorization: `Bearer ${KEY}` },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`models list HTTP ${res.status}`);
  const json = (await res.json()) as { data?: { id: string }[] };
  return (json.data ?? []).map((m) => m.id);
}

function heaviness(id: string): number {
  let score = 0;
  for (const p of HEAVY_PATTERNS) if (p.test(id)) score++;
  // Prefer instruct/chat-capable ids
  if (/embed|rerank|whisper|guard|nemo-guard|vision|ocr|clip|diffusion|stable|sdxl|flux|audio|tts|asr|speech|video|image/i.test(id)) score -= 10;
  return score;
}

async function probe(id: string): Promise<ModelRow> {
  const t0 = Date.now();
  try {
    const res = await fetch(`${BASE}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${KEY}` },
      body: JSON.stringify({
        model: id,
        messages: [
          { role: 'system', content: 'You are a helpful assistant. Answer in one short sentence.' },
          { role: 'user', content: 'Reply with exactly: PROBE OK' },
        ],
        max_tokens: 2048,
        temperature: 0.2,
        stream: false,
      }),
      signal: AbortSignal.timeout(120_000),
    });
    const latencyMs = Date.now() - t0;
    if (!res.ok) {
      const body = (await res.text()).slice(0, 160);
      return { id, ok: false, latencyMs, error: `HTTP ${res.status}: ${body}` };
    }
    const json = (await res.json()) as {
      choices?: { message?: { content?: string; reasoning_content?: string } }[];
    };
    const text = json.choices?.[0]?.message?.content ?? '';
    return { id, ok: true, latencyMs, sample: text.replace(/\s+/g, ' ').slice(0, 80) };
  } catch (e) {
    return { id, ok: false, latencyMs: Date.now() - t0, error: (e as Error).message.slice(0, 140) };
  }
}

async function probeTools(id: string): Promise<boolean> {
  try {
    const res = await fetch(`${BASE}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${KEY}` },
      body: JSON.stringify({
        model: id,
        messages: [{ role: 'user', content: 'What is the weather in Paris? Use the tool.' }],
        max_tokens: 512,
        tools: [
          {
            type: 'function',
            function: {
              name: 'get_weather',
              description: 'Get current weather for a city',
              parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] },
            },
          },
        ],
        tool_choice: 'auto',
        stream: false,
      }),
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) return false;
    const json = (await res.json()) as { choices?: { message?: { tool_calls?: unknown[] } }[] };
    return (json.choices?.[0]?.message?.tool_calls?.length ?? 0) > 0;
  } catch {
    return false;
  }
}

async function main() {
  console.log('Listing catalog…');
  const all = await listModels();
  console.log(`Catalog has ${all.length} models`);
  const scored = all
    .map((id) => ({ id, score: heaviness(id) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
  // Take top ~18 heavy candidates, dedupe by base name
  const seen = new Set<string>();
  const candidates: string[] = [];
  for (const c of scored) {
    const base = c.id.toLowerCase();
    if (seen.has(base)) continue;
    seen.add(base);
    candidates.push(c.id);
    if (candidates.length >= 18) break;
  }
  console.log(`Probing ${candidates.length} heavy candidates serially…\n`);
  const rows: ModelRow[] = [];
  for (const id of candidates) {
    const row = await probe(id);
    if (row.ok) row.tools = await probeTools(id);
    rows.push(row);
    console.log(
      `${row.ok ? 'PASS' : 'FAIL'}  ${row.latencyMs}ms  tools=${row.tools ? 'yes' : 'no'}  ${id}` +
        (row.ok ? `  :: ${row.sample}` : `  :: ${row.error}`),
    );
  }
  const passed = rows.filter((r) => r.ok && r.tools);
  console.log(`\n=== ${passed.length}/${rows.length} heavy candidates PASS chat+tools ===`);
  for (const p of passed.sort((a, b) => (a.latencyMs ?? 0) - (b.latencyMs ?? 0))) {
    console.log(`  ${p.latencyMs}ms  ${p.id}`);
  }
}

main().catch((e) => {
  console.error('probe failed:', e);
  process.exit(1);
});

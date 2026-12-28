/**
 * Catalog diff: list every model available on BOTH upstreams (NIM + OpenRouter
 * with the deployment keys) and print the ones NOT already in the K K fleet.
 * Run: bun --preload ./scripts/bun-preload.ts scripts/catalog-diff.ts
 */
import { getSecret } from '../src/lib/secrets';

const ALREADY = new Set([
  // built-ins (NIM)
  'kk/kk-cloud-1',
  'nvidia/nemotron-3.5-super-vl-120b-a12b',
  'nvidia/nemotron-3.5-lightning-30b-a3b',
  'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
  'qwen/qwen4-35b-a3b',
  'poolside/laguna-xs-2.1',
  'thinkingmachines/inkling-2-mini',
  'thinkingmachines/inkling-2-small',
  // beast upstreams (OpenRouter)
  'deepseek/deepseek-v4-flash-0731',
  'openai/gpt-oss-120b',
  'deepseek/deepseek-v4.1-flash-1214',
  'nvidia/nemotron-3.5-super-vl:free',
  'scaledown/toolcall:free',
  'recursive/flint-v1.1:free',
  'nvidia/nemotron-3.5-lightning:free',
  'subquadratic/subq-savant-1.5',
  'deepseek/deepseek-v4.1-flash-1017',
  'mistralai/mistral-5-flash',
  'mistralai/mistral-5-nano',
  'tencent/hy4-flash',
  'tencent/hy4',
  'minimax/minimax-m3.1-flash',
  'inclusionai/ling-3.1-flash',
  'xiaomi/mimo-v2.6-flash',
  'particle-ai/particle-1',
  'reflection/beam-1.0-501b-a23b',
  'moonshotai/kimi-k3',
  'deepseek/deepseek-v4-pro',
  'z-ai/glm-5.3',
  'qwen/qwen3-235b-a22b-2507',
  'moonshotai/kimi-k2.7-code',
  'nvidia/nemotron-3.5-bolt-e4b',
]);

interface UpstreamModel {
  id: string;
  context_length?: number;
  pricing?: { prompt?: string; completion?: string };
  architecture?: { input_modalities?: string[]; modality?: string };
  supported_parameters?: string[];
}

function usd(perStr: string | undefined): number | null {
  if (!perStr) return null;
  const n = Number(perStr);
  return Number.isFinite(n) ? n : null;
}

function priceLabel(m: UpstreamModel): string {
  const p = usd(m.pricing?.prompt);
  const c = usd(m.pricing?.completion);
  if (p === 0 && c === 0) return 'FREE';
  if (p === null) return '?';
  return `$${(p * 1e6).toFixed(2)}/$${((c ?? 0) * 1e6).toFixed(2)} per M`;
}

async function main() {
  // 1) OpenRouter catalog
  const orKey = getSecret('OPENROUTER_API_KEY') ?? '';
  const orRes = await fetch('https://openrouter.ai/api/v1/models', {
    headers: orKey ? { Authorization: `Bearer ${orKey}` } : {},
    signal: AbortSignal.timeout(30_000),
  });
  const orJson = (await orRes.json()) as { data?: UpstreamModel[] };
  const orModels = orJson.data ?? [];
  console.log(`openrouter catalog: ${orModels.length} models`);

  const orNew = orModels.filter((m) => !ALREADY.has(m.id));
  console.log(`\n=== NEW on OpenRouter (${orNew.length}) — strongest first by price ===`);
  const sorted = [...orNew].sort((a, b) => {
    const pa = usd(a.pricing?.prompt) ?? 999;
    const pb = usd(b.pricing?.prompt) ?? 999;
    return pa - pb;
  });
  for (const m of sorted) {
    const ctx = m.context_length ? `${Math.round(m.context_length / 1000)}k` : '?';
    const modal = (m.architecture?.input_modalities ?? []).join('+') || 'text';
    console.log(`  ${m.id} | ${priceLabel(m)} | ctx ${ctx} | ${modal}`);
  }

  // 2) NIM catalog
  const nimKey = getSecret('NVIDIA_API_KEY') ?? '';
  const nimRes = await fetch('https://integrate.api.nvidia.com/v1/models', {
    headers: { Authorization: `Bearer ${nimKey}` },
    signal: AbortSignal.timeout(30_000),
  });
  const nimJson = (await nimRes.json()) as { data?: { id: string }[] };
  const nimModels = nimJson.data ?? [];
  console.log(`\nnvidia NIM catalog: ${nimModels.length} models`);
  const nimNew = nimModels.filter((m) => !ALREADY.has(m.id)).map((m) => m.id);
  console.log(`=== NEW on NIM (${nimNew.length}) ===`);
  for (const id of nimNew.slice(0, 120)) console.log('  ' + id);
}

main();

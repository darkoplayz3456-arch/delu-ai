import type {
  AgentMessage,
  AgentToolCall,
  ChatUsage,
  ModelSettings,
  ProviderId,
  ProviderTurn,
  ToolDef,
} from './types';
import { MODEL_LABELS } from './models';
import { getSecret } from './secrets';

export class ProviderError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'ProviderError';
    this.status = status;
  }
}

const RETRYABLE_STATUS = new Set([408, 409, 425, 429, 500, 502, 503, 504]);

export function isRetryableProviderError(e: unknown): boolean {
  if (e instanceof ProviderError) {
    if (e.status !== undefined && RETRYABLE_STATUS.has(e.status)) return true;
    // OpenRouter low-credit transient: "would exceed your available credits
    // given your current in-flight requests" clears once in-flight settle.
    if (/in-flight requests|exceed your available credits/i.test(e.message)) return true;
    return /fetch failed|ENOTFOUND|ECONNREFUSED|EAI_AGAIN|getaddrinfo|connect timeout|UND_ERR|ETIMEDOUT|ECONNRESET|EHOSTUNREACH|ENETUNREACH|socket hang up|network|empty stream/i.test(
      e.message,
    );
  }
  const msg = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  return (
    /fetch failed|ENOTFOUND|ECONNREFUSED|EAI_AGAIN|getaddrinfo|UND_ERR|ETIMEDOUT|ECONNRESET|socket hang up|network error/i.test(
      msg,
    )
  );
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Retries a provider call on transient upstream failures (502/503/429, cold
 * gateway pages, network blips) with exponential backoff + jitter. The abort
 * signal short-circuits the wait so Stop always works.
 */
export async function withProviderRetries<T>(
  fn: () => Promise<T>,
  opts: { attempts?: number; signal?: AbortSignal; label?: string } = {},
): Promise<T> {
  const attempts = Math.max(1, opts.attempts ?? 3);
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    if (opts.signal?.aborted) throw lastErr ?? new DOMException('Aborted', 'AbortError');
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      if (i === attempts - 1 || !isRetryableProviderError(e)) throw e;
      const backoff = Math.min(8_000, 700 * Math.pow(2, i)) + Math.random() * 400;
      console.warn(
        `[${opts.label ?? 'provider'}] transient failure (${i + 1}/${attempts}), retrying in ${Math.round(backoff)}ms`,
      );
      await sleep(backoff);
    }
  }
  throw lastErr;
}

/**
 * Upstream gateways sometimes fail with a full HTML error page. Never surface
 * that to the chat: strip tags, decode entities, collapse whitespace.
 */
export function sanitizeProviderMessage(text: string): string {
  if (!text) return text;
  let out = text;
  const looksHtml = /<[a-z!][\s\S]*>/i.test(out.slice(0, 2_000));
  if (looksHtml) {
    out = out
      .replace(/<!DOCTYPE[^>]*>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<[^>]+>/g, ' ');
  }
  out = out
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
  if (out.length > 240) out = `${out.slice(0, 240)}…`;
  return out || 'Upstream provider error';
}

export const DEFAULT_BASE_URLS: Record<ProviderId, string> = {
  nvidia: 'https://integrate.api.nvidia.com/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  custom: '',
};

function joinUrl(base: string, path: string): string {
  const b = base.replace(/\/+$/, '');
  return `${b}${path}`;
}

// ---------------- OpenAI-format message building ----------------

interface OpenAIMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | OpenAIContentPart[] | null;
  tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
}

type OpenAIContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

export function buildOpenAIMessages(system: string, messages: AgentMessage[]): OpenAIMessage[] {
  const out: OpenAIMessage[] = [{ role: 'system', content: system }];
  for (const m of messages) {
    if (m.role === 'user') {
      const parts: OpenAIContentPart[] = [];
      if (m.text) parts.push({ type: 'text', text: m.text });
      for (const img of m.images ?? []) {
        parts.push({
          type: 'image_url',
          image_url: { url: `data:${img.mime};base64,${img.base64}` },
        });
      }
      if (!parts.length) continue;
      out.push({ role: 'user', content: parts });
    } else if (m.role === 'assistant') {
      const toolCalls = (m.toolCalls ?? []).map((tc) => ({
        id: tc.id,
        type: 'function' as const,
        function: { name: tc.name, arguments: tc.args || '{}' },
      }));
      if (toolCalls.length) {
        out.push({ role: 'assistant', content: m.text || null, tool_calls: toolCalls });
      } else if (m.text) {
        out.push({ role: 'assistant', content: m.text });
      }
    } else if (m.role === 'tool') {
      out.push({ role: 'tool', tool_call_id: m.toolCallId ?? '', content: m.text ?? '' });
    }
  }
  return out;
}

// ---------------- SSE helpers ----------------

async function* iterateSSEData(res: Response): AsyncGenerator<string> {
  const reader = res.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buffer.indexOf('\n\n')) !== -1) {
        const rawEvent = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        for (const line of rawEvent.split('\n')) {
          const trimmed = line.trim();
          if (trimmed.startsWith('data:')) {
            yield trimmed.slice(5).trim();
          }
        }
      }
    }
    const tail = buffer.trim();
    if (tail.startsWith('data:')) yield tail.slice(5).trim();
  } finally {
    reader.releaseLock();
  }
}

async function readErrorBody(res: Response): Promise<string> {
  let detail = '';
  try {
    const text = await res.text();
    try {
      const json = JSON.parse(text) as Record<string, unknown>;
      const errObj = json.error as { message?: string } | string | undefined;
      detail =
        (errObj && typeof errObj === 'object' ? errObj.message : undefined) ??
        (typeof errObj === 'string' ? errObj : undefined) ??
        (json.message as string) ??
        (json.detail as string) ??
        text;
    } catch {
      detail = text;
    }
  } catch {
    detail = res.statusText;
  }
  return sanitizeProviderMessage(detail || res.statusText);
}

// ---------------- OpenAI-family provider ----------------

interface OpenAIDelta {
  content?: string | null;
  /** Reasoning models (Nemotron/Qwen/Inkling, DeepSeek R1) stream CoT here. */
  reasoning_content?: string | null;
  /** OpenRouter style reasoning field. */
  reasoning?: string | null;
  tool_calls?: { index: number; id?: string; function?: { name?: string; arguments?: string } }[];
}

function extractOpenAIUsage(usage: unknown): ChatUsage {
  const u = usage as { prompt_tokens?: number; completion_tokens?: number } | undefined;
  if (!u) return {};
  return { promptTokens: u.prompt_tokens, completionTokens: u.completion_tokens };
}

interface OpenAIConsumeResult {
  text: string;
  toolCalls: AgentToolCall[];
  usage: ChatUsage;
  sawChunk: boolean;
}

export interface ProviderStreamCallbacks {
  onDelta: (t: string) => void;
  /** Reasoning deltas — surfaced to the UI as the Thought Process shimmer. */
  onThinking?: (t: string) => void;
  /** Upstream auto-failover happened (e.g. flagship DEGRADED → healthy model). */
  onFallbackNotice?: (msg: string) => void;
  signal: AbortSignal;
}

async function consumeOpenAISSE(
  payloads: AsyncGenerator<string>,
  callbacks: { onDelta: (t: string) => void; onThinking?: (t: string) => void }
): Promise<OpenAIConsumeResult> {
  const toolAcc = new Map<number, AgentToolCall>();
  const usage: ChatUsage = {};
  let text = '';
  let sawChunk = false;

  for await (const payload of payloads) {
    if (!payload || payload === '[DONE]') continue;
    let json: unknown;
    try {
      json = JSON.parse(payload);
    } catch {
      continue;
    }
    const obj = json as { choices?: { delta?: OpenAIDelta }[]; usage?: unknown };
    if (obj.usage) Object.assign(usage, extractOpenAIUsage(obj.usage));
    const delta = obj.choices?.[0]?.delta;
    if (delta) sawChunk = true;
    if (delta?.content) {
      text += delta.content;
      callbacks.onDelta(delta.content);
    }
    if (delta?.reasoning_content) callbacks.onThinking?.(delta.reasoning_content);
    else if (delta?.reasoning) callbacks.onThinking?.(delta.reasoning);
    if (delta?.tool_calls) {
      for (const tc of delta.tool_calls) {
        const existing = toolAcc.get(tc.index) ?? { id: '', name: '', args: '' };
        if (tc.id) existing.id = tc.id;
        if (tc.function?.name) existing.name += tc.function.name;
        if (tc.function?.arguments) existing.args += tc.function.arguments;
        toolAcc.set(tc.index, existing);
      }
    }
  }

  const toolCalls = [...toolAcc.values()].map((tc, i) => ({
    id: tc.id || `call_${i}`,
    name: tc.name || 'unknown',
    args: tc.args || '{}',
  }));
  return { text, toolCalls, usage, sawChunk };
}

async function openaiFamilyChat(
  settings: ModelSettings,
  system: string,
  messages: AgentMessage[],
  tools: ToolDef[],
  callbacks: ProviderStreamCallbacks
): Promise<ProviderTurn> {
  const baseUrl = (settings.baseUrl || DEFAULT_BASE_URLS[settings.provider]).trim();
  if (!baseUrl) throw new ProviderError('Base URL is required for this provider');

  const apiModel = resolveModelAlias(settings.model);
  const body: Record<string, unknown> = {
    model: apiModel,
    messages: buildOpenAIMessages(system, messages),
    stream: true,
    stream_options: { include_usage: true },
  };
  if (tools.length) {
    body.tools = tools.map((t) => ({
      type: 'function',
      function: { name: t.name, description: t.description, parameters: t.parameters },
    }));
    body.tool_choice = 'auto';
  }
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    authorization: `Bearer ${settings.apiKey}`,
  };
  if (settings.provider === 'nvidia') {
    // Reasoning models can eat the whole budget with chain-of-thought — cap it.
    body.max_tokens = 16_384;
    // Deep reasoning OFF → ask reasoning-tuned models to skip the long CoT.
    if (settings.deepThink === false && tools.length === 0) {
      if (/nemotron/i.test(apiModel)) {
        body.chat_template_kwargs = { thinking: false };
      } else if (/qwen/i.test(apiModel)) {
        body.chat_template_kwargs = { enable_thinking: false };
      }
    }
  }
  if (settings.provider === 'openrouter') {
    // Beast Network: cap runaway chain-of-thought and tag the app (OpenRouter
    // attribution headers — optional but polite + enables leaderboards).
    body.max_tokens = 16_384;
    headers['HTTP-Referer'] = 'https://android-agent.vercel.app';
    headers['X-Title'] = 'K K Cloud';
  }

  const sendRequest = () =>
    fetch(joinUrl(baseUrl, '/chat/completions'), {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: callbacks.signal,
    });

  let res = await sendRequest();
  if (!res.ok) {
    const errBody = await readErrorBody(res);
    // Low-credit OpenRouter accounts reject large max_tokens up front
    // ("requested up to N tokens, but can only afford M"). Retry ONCE with a
    // budget that fits the remaining credit — beats showing an error wall.
    const afford = errBody.match(/can only afford (\d+)/i);
    if (afford && typeof body.max_tokens === 'number') {
      const capped = Math.max(256, Number(afford[1]) - 1200);
      if (capped < (body.max_tokens as number)) {
        body.max_tokens = capped;
        res = await sendRequest();
        if (!res.ok) throw new ProviderError(await readErrorBody(res), res.status);
      } else {
        throw new ProviderError(errBody, res.status);
      }
    } else {
      throw new ProviderError(errBody, res.status);
    }
  }

  const result = await consumeOpenAISSE(iterateSSEData(res), callbacks);
  if (!result.sawChunk) {
    throw new ProviderError('The provider returned an empty stream (check the model name and endpoint)');
  }
  return { text: result.text, toolCalls: result.toolCalls, usage: result.usage };
}

// ---------------- entry point ----------------

/**
 * Aliases ride a persona on top of a real upstream model — resolve before
 * dispatching:
 *  - Unbound X1: uncensored no-refusal persona on a fast built-in model.
 *  - Cloud One: K K Cloud's own first-party model — the alias maps to the
 *    most capable healthy built-in engine. The persona keeps the identity as
 *    Cloud One; the alias never surfaces to the user.
 *  - Beast Network models: heavyweights riding the deployment's OpenRouter
 *    key. Verified live (chat + tools) before listing.
 */
const MODEL_ALIASES: Record<string, string> = {
  'unbound/unbound-x1': 'nvidia/nemotron-3.5-lightning-30b-a3b',
  'core/cloud-one': 'nvidia/nemotron-3.5-super-vl-120b-a12b',
  // Beast Network → upstream ids (all verified with real calls)
  'beast/flash-1m': 'deepseek/deepseek-v4-flash-0731',
  'beast/coder-1m': 'qwen/qwen4-35b-a3b',
  'beast/leviathan-120b': 'openai/gpt-oss-120b',
  'beast/omni-1m': 'deepseek/deepseek-v4.1-flash-1214',
  // Free-tier beasts (verified live: chat + tools, 2026-02 reprobe)
  'beast/beast-1m': 'nvidia/nemotron-3.5-super-vl:free',
  'beast/flint': 'recursive/flint-v1.1:free',
  'beast/volt': 'nvidia/nemotron-3.5-lightning:free',
  // 2026-12 fleet expansion — 13 cheap strong beasts, all probe-verified (chat + tools)
  'beast/savant': 'subquadratic/subq-savant-1.5',
  'beast/drift': 'deepseek/deepseek-v4.1-flash-1214',
  'beast/zephyr': 'deepseek/deepseek-v4.1-flash-1017',
  'beast/storm': 'mistralai/mistral-5-flash',
  'beast/nano': 'mistralai/mistral-5-nano',
  'beast/wave': 'tencent/hy4-flash',
  'beast/tide': 'tencent/hy4',
  'beast/prism': 'minimax/minimax-m3.1-flash',
  'beast/spark': 'inclusionai/ling-3.1-flash',
  'beast/swift': 'xiaomi/mimo-v2.6-flash',
  'beast/quantum': 'particle-ai/particle-1',
  'beast/titan': 'reflection/beam-1.0-501b-a23b',
  // HEAVY FLAGSHIP EXPANSION — probe-verified live (chat + real tool calls)
  'beast/kimi-3': 'moonshotai/kimi-k3',
  'beast/deepseek-pro': 'deepseek/deepseek-v4-pro',
  'beast/qwen3-235b': 'qwen/qwen3-235b-a22b-2507',
  'beast/kimi-coder': 'moonshotai/kimi-k2.7-code',
  // 2026-12-27 wave — probe-verified live (chat + real tool calls)
  'beast/intellect': 'prime-intellect/intellect-4',
  'beast/flash-3.7': 'qwen/qwen3.7-flash',
  'beast/nova-flash': 'deepseek/deepseek-v4.1-flash',
  'beast/hydra-4.1': 'tencent/hy4.1-flash',
  'beast/vision-30b': 'qwen/qwen3-vl-30b-a3b-instruct',
  'beast/seed-2': 'bytedance-seed/seed-2.0-mini',
  // 2026-12-29 wave — expansion fleet, probe-verified live (chat + tools)
  'beast/kimi-3.2-flash': 'moonshotai/kimi-k3.2-flash',
  'beast/muse': 'meta/muse-glimmer-1.5',
  'beast/flint-2': '~recursive/flint-latest:free',
  'beast/pico': 'liquid/lfm-3-1.7b:free',
};

function resolveModelAlias(model: string): string {
  return MODEL_ALIASES[model] ?? model;
}

/** Healthy built-in fallback chain for upstream DEGRADED flags (flagship first). */
const FAILOVER_CHAIN: Record<string, string> = {
  // Aliases fail over too — the persona travels with the request either way.
  'core/cloud-one': 'nvidia/nemotron-3.5-lightning-30b-a3b',
  'nvidia/nemotron-3.5-super-vl-120b-a12b': 'nvidia/nemotron-3.5-lightning-30b-a3b',
  'nvidia/nemotron-3.5-lightning-30b-a3b': 'qwen/qwen4-35b-a3b',
  'qwen/qwen4-35b-a3b': 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
};

/**
 * Beast Network upstream ids fail over ACROSS providers: if OpenRouter's
 * shared pool rate-limits (429 is common on :free ids), the request lands on
 * a healthy Cloud Engine sibling so users never see an error wall.
 */
const BEAST_FAILOVER: Record<string, string> = {
  'beast/flash-1m': 'nvidia/nemotron-3.5-lightning-30b-a3b',
  'beast/coder-1m': 'qwen/qwen4-35b-a3b',
  'beast/leviathan-120b': 'nvidia/nemotron-3.5-super-vl-120b-a12b',
  'beast/omni-1m': 'nvidia/nemotron-3.5-super-vl-120b-a12b',
  'beast/beast-1m': 'nvidia/nemotron-3.5-super-vl-120b-a12b',
  'beast/flint': 'nvidia/nemotron-3.5-lightning-30b-a3b',
  'beast/volt': 'qwen/qwen4-35b-a3b',
  // 2026-12 fleet — cheap beasts fail over to healthy Cloud Engine siblings
  'beast/savant': 'qwen/qwen4-35b-a3b',
  'beast/drift': 'qwen/qwen4-35b-a3b',
  'beast/zephyr': 'qwen/qwen4-35b-a3b',
  'beast/storm': 'qwen/qwen4-35b-a3b',
  'beast/nano': 'nvidia/nemotron-3.5-lightning-30b-a3b',
  'beast/wave': 'qwen/qwen4-35b-a3b',
  'beast/tide': 'qwen/qwen4-35b-a3b',
  'beast/prism': 'qwen/qwen4-35b-a3b',
  'beast/spark': 'nvidia/nemotron-3.5-lightning-30b-a3b',
  'beast/swift': 'nvidia/nemotron-3.5-lightning-30b-a3b',
  'beast/quantum': 'qwen/qwen4-35b-a3b',
  'beast/titan': 'nvidia/nemotron-3.5-super-vl-120b-a12b',
  // HEAVY FLAGSHIP EXPANSION — fail over to healthy Cloud Engine siblings
  'beast/kimi-3': 'nvidia/nemotron-3.5-super-vl-120b-a12b',
  'beast/deepseek-pro': 'nvidia/nemotron-3.5-super-vl-120b-a12b',
  'beast/qwen3-235b': 'qwen/qwen4-35b-a3b',
  'beast/kimi-coder': 'qwen/qwen4-35b-a3b',
  // 2026-12-27 wave — fail over to healthy Cloud Engine siblings
  'beast/intellect': 'nvidia/nemotron-3.5-super-vl-120b-a12b',
  'beast/flash-3.7': 'nvidia/nemotron-3.5-super-vl-120b-a12b',
  'beast/nova-flash': 'nvidia/nemotron-3.5-super-vl-120b-a12b',
  'beast/hydra-4.1': 'nvidia/nemotron-3.5-super-vl-120b-a12b',
  'beast/vision-30b': 'nvidia/nemotron-3.5-super-vl-120b-a12b',
  'beast/seed-2': 'nvidia/nemotron-3.5-super-vl-120b-a12b',
  // 2026-12-29 wave — expansion fleet fails over to healthy siblings
  'beast/kimi-3.2-flash': 'nvidia/nemotron-3.5-lightning-30b-a3b',
  'beast/muse': 'nvidia/nemotron-3.5-super-vl-120b-a12b',
  'beast/flint-2': 'nvidia/nemotron-3.5-lightning-30b-a3b',
  'beast/pico': 'qwen/qwen4-35b-a3b',
};

export async function providerChat(
  settings: ModelSettings,
  system: string,
  messages: AgentMessage[],
  tools: ToolDef[],
  callbacks: ProviderStreamCallbacks
): Promise<ProviderTurn> {
  try {
    return await openaiFamilyChat(settings, system, messages, tools, callbacks);
  } catch (e) {
    // Upstream occasionally flags a model "DEGRADED" during maintenance. When
    // that happens before any token streams, transparently reroute to a
    // healthy sibling instead of showing the user an error wall.
    const degraded = e instanceof ProviderError && /DEGRADED function cannot be invoked/i.test(e.message);
    // Beast Network also fails over on rate limits / overload — the shared
    // pool 429s under load and users must never see an error wall.
    const beastRateLimited =
      settings.provider === 'openrouter' &&
      e instanceof ProviderError &&
      /rate.?limit|429|overloaded|temporarily/i.test(e.message);
    const fallback = degraded
      ? FAILOVER_CHAIN[settings.model]
      : beastRateLimited
        ? BEAST_FAILOVER[settings.model]
        : undefined;
    if (fallback) {
      // Alias-aware labels: for persona models (K K, Unbound) the notice
      // must NEVER name the underlying engine — keep it brand-level.
      const fromLabel = MODEL_LABELS[settings.model] ?? settings.model.split('/')[1] ?? settings.model;
      const toLabel = MODEL_ALIASES[settings.model]
        ? 'a healthy backup'
        : MODEL_LABELS[fallback] ?? fallback.split('/')[1] ?? fallback;
      callbacks.onFallbackNotice?.(`${fromLabel} is briefly unavailable — routed to ${toLabel} automatically.`);
      const fallbackIsBeast = fallback.startsWith('beast/');
      // Cross-provider failover swaps the credential too: Beast → Cloud must
      // carry the deployment's NVIDIA key, not the OpenRouter one.
      const fallbackSettings: ModelSettings = fallbackIsBeast
        ? { ...settings, model: fallback, provider: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: settings.apiKey || getSecret('OPENROUTER_API_KEY') }
        : {
            ...settings,
            model: fallback,
            provider: 'nvidia',
            baseUrl: 'https://integrate.api.nvidia.com/v1',
            apiKey: getSecret('NVIDIA_API_KEY'),
          };
      return openaiFamilyChat(fallbackSettings, system, messages, tools, callbacks);
    }

    throw e;
  }
}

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
    // Upstream low-credit transient: clears once in-flight requests settle.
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
  // Some reasoning models inline their chain-of-thought as <think>...</think>
  // inside content instead of using the reasoning field. Parse it OUT of the
  // visible answer and route it to the Thought Process stream instead.
  let inThink = false;
  const emitContent = (chunk: string, cb: { onDelta: (t: string) => void; onThinking?: (t: string) => void }) => {
    let rest = chunk;
    while (rest.length) {
      if (inThink) {
        const end = rest.indexOf('</think>');
        if (end === -1) {
          cb.onThinking?.(rest);
          rest = '';
        } else {
          if (end > 0) cb.onThinking?.(rest.slice(0, end));
          rest = rest.slice(end + 8);
          inThink = false;
        }
      } else {
        const start = rest.indexOf('<think>');
        if (start === -1) {
          if (rest) cb.onDelta(rest);
          rest = '';
        } else {
          if (start > 0) cb.onDelta(rest.slice(0, start));
          rest = rest.slice(start + 7);
          inThink = true;
        }
      }
    }
  };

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
      emitContent(delta.content, callbacks);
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
    // THINKING CONTROL (Master's toggle): deepThink off → ask reasoning-tuned
    // models to skip the long chain-of-thought, regardless of tool count.
    if (settings.deepThink === false) {
      if (/nemotron/i.test(apiModel)) {
        body.chat_template_kwargs = { thinking: false };
      } else if (/qwen/i.test(apiModel)) {
        body.chat_template_kwargs = { enable_thinking: false };
      }
    } else if (/nemotron/i.test(apiModel)) {
      body.chat_template_kwargs = { thinking: true };
    }
  }

  // EMPTY-STREAM RESILIENCE: NIM occasionally opens the SSE connection and
  // closes it with zero chunks (cold replica, momentary overload). One silent
  // retry before surfacing an error — the user must never see a dead turn.
  for (let attempt = 0; attempt < 2; attempt++) {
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
      throw new ProviderError(errBody, res.status);
    }
    const result = await consumeOpenAISSE(iterateSSEData(res), callbacks);
    if (result.sawChunk) return { text: result.text, toolCalls: result.toolCalls, usage: result.usage };
  }
  throw new ProviderError('The provider returned an empty stream (check the model name and endpoint)');
}

// ---------------- entry point ----------------

function resolveModelAlias(model: string): string {
  return model;
}

/** Healthy NVIDIA fallback chain for upstream DEGRADED flags (flagship first). */
const FAILOVER_CHAIN: Record<string, string> = {
  'nvidia/nemotron-3-ultra-550b-a55b': 'nvidia/nemotron-3.5-super-vl-120b-a12b',
  'nvidia/nemotron-3.5-super-vl-120b-a12b': 'nvidia/nemotron-3.5-lightning-30b-a3b',
  'nvidia/nemotron-3.5-lightning-30b-a3b': 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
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
    // healthy sibling instead of showing Master an error wall.
    const degraded = e instanceof ProviderError && /DEGRADED function cannot be invoked/i.test(e.message);
    const fallback = degraded ? FAILOVER_CHAIN[settings.model] : undefined;
    if (fallback) {
      const fromLabel = MODEL_LABELS[settings.model] ?? settings.model.split('/')[1] ?? settings.model;
      const toLabel = MODEL_LABELS[fallback] ?? fallback.split('/')[1] ?? fallback;
      callbacks.onFallbackNotice?.(`${fromLabel} is briefly unavailable — routed to ${toLabel} automatically.`);
      const fallbackSettings: ModelSettings = {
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

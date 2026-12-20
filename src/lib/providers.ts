import { createZai } from '@/lib/zai';
import type {
  AgentMessage,
  AgentToolCall,
  ChatUsage,
  ModelSettings,
  ProviderFamily,
  ProviderId,
  ProviderTurn,
  ToolDef,
} from './types';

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
    return /fetch failed|ENOTFOUND|ECONNREFUSED|EAI_AGAIN|getaddrinfo|connect timeout|UND_ERR|ETIMEDOUT|ECONNRESET|EHOSTUNREACH|ENETUNREACH|socket hang up|network|empty stream/i.test(
      e.message,
    );
  }
  const msg = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  // SDK errors carry "API request failed with status 502 ..." — retry those too.
  return /API request failed with status (408|409|425|429|500|502|503|504)\b/i.test(msg) ||
    /fetch failed|ENOTFOUND|ECONNREFUSED|EAI_AGAIN|getaddrinfo|UND_ERR|ETIMEDOUT|ECONNRESET|socket hang up|network error/i.test(msg);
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
      console.warn(`[${opts.label ?? 'provider'}] transient failure (${i + 1}/${attempts}), retrying in ${Math.round(backoff)}ms`);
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
  zai: '',
  zai_api: 'https://api.z.ai/api/paas/v4',
  nvidia: 'https://integrate.api.nvidia.com/v1',
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com',
  openrouter: 'https://openrouter.ai/api/v1',
  groq: 'https://api.groq.com/openai/v1',
  deepseek: 'https://api.deepseek.com/v1',
  custom: '',
};

export function providerFamily(provider: ProviderId): ProviderFamily {
  if (provider === 'anthropic') return 'anthropic';
  if (provider === 'zai') return 'zai';
  return 'openai';
}

function joinUrl(base: string, path: string): string {
  const b = base.replace(/\/+$/, '');
  return `${b}${path}`;
}

// ---------------- OpenAI-format message building (also used by Z.ai) ----------------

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

// ---------------- Anthropic-format message building ----------------

type AnthropicBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; tool_use_id: string; content: string };

interface AnthropicMessage {
  role: 'user' | 'assistant';
  content: AnthropicBlock[];
}

export function buildAnthropicMessages(messages: AgentMessage[]): AnthropicMessage[] {
  const out: AnthropicMessage[] = [];
  let pendingToolResults: AnthropicBlock[] = [];

  const flushToolResults = () => {
    if (pendingToolResults.length) {
      out.push({ role: 'user', content: pendingToolResults });
      pendingToolResults = [];
    }
  };

  for (const m of messages) {
    if (m.role === 'tool') {
      pendingToolResults.push({
        type: 'tool_result',
        tool_use_id: m.toolCallId ?? '',
        content: m.text ?? '',
      });
      continue;
    }
    flushToolResults();
    if (m.role === 'user') {
      const blocks: AnthropicBlock[] = [];
      if (m.text?.trim()) blocks.push({ type: 'text', text: m.text });
      for (const img of m.images ?? []) {
        blocks.push({
          type: 'image',
          source: { type: 'base64', media_type: img.mime, data: img.base64 },
        });
      }
      if (blocks.length) out.push({ role: 'user', content: blocks });
    } else if (m.role === 'assistant') {
      const blocks: AnthropicBlock[] = [];
      if (m.text?.trim()) blocks.push({ type: 'text', text: m.text });
      for (const tc of m.toolCalls ?? []) {
        let input: unknown = {};
        try {
          input = tc.args ? JSON.parse(tc.args) : {};
        } catch {
          input = {};
        }
        blocks.push({ type: 'tool_use', id: tc.id, name: tc.name, input });
      }
      if (blocks.length) out.push({ role: 'assistant', content: blocks });
    }
  }
  flushToolResults();
  // Anthropic requires the first message to be from the user
  while (out.length && out[0].role !== 'user') out.shift();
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

/** The Z.ai SDK resolves to a ReadableStream of RAW SSE bytes — decode and split frames ourselves. */
async function* dataPayloadsFromBytes(stream: AsyncIterable<unknown>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of stream) {
    const s = typeof chunk === 'string' ? chunk : decoder.decode(chunk as Uint8Array, { stream: true });
    buffer += s;
    let idx: number;
    while ((idx = buffer.indexOf('\n\n')) !== -1) {
      const rawEvent = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      for (const line of rawEvent.split('\n')) {
        const trimmed = line.trim();
        if (trimmed.startsWith('data:')) yield trimmed.slice(5).trim();
      }
    }
  }
  const tail = buffer.trim();
  if (tail.startsWith('data:')) yield tail.slice(5).trim();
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
  /** GLM-4.x (Deep Think) and DeepSeek reasoner stream their chain of thought here. */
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
  /** Reasoning deltas (GLM Deep Think, DeepSeek R1, Claude thinking) — surfaced to the UI as a shimmer. */
  onThinking?: (t: string) => void;
  /** Upstream auto-failover happened (e.g. NVIDIA flagship DEGRADED → healthy NIM model). */
  onFallbackNotice?: (msg: string) => void;
  signal: AbortSignal;
}

/** Shared consumer for OpenAI-format SSE payloads (used by fetch streams and the Z.ai SDK stream). */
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

  const body: Record<string, unknown> = {
    model: settings.model,
    messages: buildOpenAIMessages(system, messages),
    stream: true,
    stream_options: { include_usage: true },
  };
  if (tools.length) {
    body.tools = tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
    body.tool_choice = 'auto';
  }

  const headers: Record<string, string> = {
    'content-type': 'application/json',
    authorization: `Bearer ${settings.apiKey}`,
  };
  if (settings.provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://android-agent.vercel.app';
    headers['X-Title'] = 'Android Agent';
  }
  // NVIDIA NIM reasoning models (nemotron / GLM / qwen) put chain-of-thought in
  // `reasoning_content` — cap it so reasoning never eats the whole budget.
  if (settings.provider === 'nvidia') {
    body.max_tokens = 16_384;
  }

  const res = await fetch(joinUrl(baseUrl, '/chat/completions'), {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: callbacks.signal,
  });
  if (!res.ok) throw new ProviderError(await readErrorBody(res), res.status);

  const result = await consumeOpenAISSE(iterateSSEData(res), callbacks);
  if (!result.sawChunk) {
    throw new ProviderError('The provider returned an empty stream (check the model name and endpoint)');
  }
  return { text: result.text, toolCalls: result.toolCalls, usage: result.usage };
}

// ---------------- Anthropic provider ----------------

async function anthropicChat(
  settings: ModelSettings,
  system: string,
  messages: AgentMessage[],
  tools: ToolDef[],
  callbacks: ProviderStreamCallbacks
): Promise<ProviderTurn> {
  const baseUrl = (settings.baseUrl || DEFAULT_BASE_URLS.anthropic).trim();
  const body: Record<string, unknown> = {
    model: settings.model,
    max_tokens: 8192,
    system,
    messages: buildAnthropicMessages(messages),
    stream: true,
  };
  if (tools.length) {
    body.tools = tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
  }

  const res = await fetch(joinUrl(baseUrl, '/v1/messages'), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': settings.apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify(body),
    signal: callbacks.signal,
  });
  if (!res.ok) throw new ProviderError(await readErrorBody(res), res.status);

  let text = '';
  const usage: ChatUsage = {};
  // index -> tool accumulation
  const blocks = new Map<number, { id: string; name: string; args: string }>();
  let blockIdx = 0;

  for await (const payload of iterateSSEData(res)) {
    let json: unknown;
    try {
      json = JSON.parse(payload);
    } catch {
      continue;
    }
    const evt = json as {
      type: string;
      index?: number;
      content_block?: { type: string; id?: string; name?: string };
      delta?: { type: string; text?: string; partial_json?: string; thinking?: string };
      message?: { usage?: { input_tokens?: number } };
      usage?: { output_tokens?: number; input_tokens?: number };
      error?: { message?: string };
    };
    if (evt.type === 'error') {
      throw new ProviderError(evt.error?.message ?? 'Anthropic stream error');
    }
    if (evt.type === 'message_start' && evt.message?.usage) {
      usage.promptTokens = evt.message.usage.input_tokens;
    }
    if (evt.type === 'content_block_start' && evt.content_block?.type === 'tool_use') {
      blockIdx = evt.index ?? blockIdx;
      blocks.set(blockIdx, { id: evt.content_block.id ?? '', name: evt.content_block.name ?? '', args: '' });
    }
    if (evt.type === 'content_block_delta') {
      if (evt.delta?.type === 'text_delta' && evt.delta.text) {
        text += evt.delta.text;
        callbacks.onDelta(evt.delta.text);
      } else if (evt.delta?.type === 'thinking_delta' && evt.delta.thinking) {
        callbacks.onThinking?.(evt.delta.thinking);
      } else if (evt.delta?.type === 'input_json_delta' && evt.delta.partial_json) {
        const b = blocks.get(evt.index ?? blockIdx);
        if (b) b.args += evt.delta.partial_json;
      }
    }
    if (evt.type === 'message_delta' && evt.usage) {
      usage.completionTokens = evt.usage.output_tokens;
    }
  }

  const toolCalls: AgentToolCall[] = [...blocks.values()].map((b) => ({
    id: b.id || `toolu_${Math.random().toString(36).slice(2, 10)}`,
    name: b.name,
    args: b.args || '{}',
  }));
  return { text, toolCalls, usage };
}

// ---------------- Z.ai (built-in, no key) ----------------

const ZAI_DEFAULT_MODEL = 'glm-4.6'; // flagship — always pin a real model, never the SDK's fast default
const ZAI_DEFAULT_VISION_MODEL = 'glm-4.6v';
/** Models that accept image input — anything else silently gets swapped when the user attaches images. */
const ZAI_VISION_MODELS = new Set(['glm-4.6v', 'glm-4.5v', 'glm-4.1v-thinking-flash']);

async function zaiChat(
  settings: ModelSettings,
  system: string,
  messages: AgentMessage[],
  tools: ToolDef[],
  callbacks: ProviderStreamCallbacks
): Promise<ProviderTurn> {
  const zai = await createZai();
  const hasImages = messages.some((m) => m.images?.length);
  // Deep Think: enable GLM reasoning for much stronger planning & research.
  const thinkingType = settings.deepThink ? 'enabled' : 'disabled';

  let body: Record<string, unknown>;
  if (hasImages) {
    // Text-only models reject image input — route attachments to a vision model.
    const visionModel = ZAI_VISION_MODELS.has(settings.model) ? settings.model : ZAI_DEFAULT_VISION_MODEL;
    const visionMessages = buildOpenAIMessages(system, messages).map((m) => ({
      role: m.role as 'system' | 'user' | 'assistant',
      content: Array.isArray(m.content) ? m.content : (m.content ?? ''),
    }));
    body = {
      model: visionModel,
      messages: visionMessages,
      stream: true,
      thinking: { type: thinkingType },
    };
    const res = (await withProviderRetries(
      () => withFriendlyFetchError(() => zai.chat.completions.createVision(body as never)),
      { signal: callbacks.signal, label: 'zai-vision' },
    )) as unknown;
    return finishZaiTurn(res, callbacks);
  }

  body = {
    model: settings.model || ZAI_DEFAULT_MODEL,
    messages: buildOpenAIMessages(system, messages),
    stream: true,
    thinking: { type: thinkingType },
  };
  if (tools.length) {
    body.tools = tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
    body.tool_choice = 'auto';
  }

  const res = (await withProviderRetries(
    () => withFriendlyFetchError(() => zai.chat.completions.create(body as never)),
    { signal: callbacks.signal, label: 'zai-chat' },
  )) as unknown;
  return finishZaiTurn(res, callbacks);
}

/**
 * The built-in engine's endpoint is only reachable inside the Android Agent sandbox
 * network. On external deployments (e.g. Vercel) a fetch to it fails at the
 * network level — surface an actionable message instead of "fetch failed".
 */
async function withFriendlyFetchError<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const msg = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    const cause = e instanceof Error && e.cause instanceof Error ? `${e.cause.name}: ${e.cause.message}` : '';
    const all = `${msg} ${cause}`;
    if (
      /fetch failed|ENOTFOUND|ECONNREFUSED|EAI_AGAIN|getaddrinfo|connect timeout|UND_ERR|ETIMEDOUT|ECONNRESET|EHOSTUNREACH|ENETUNREACH|socket hang up|network/i.test(
        all,
      )
    ) {
      throw new ProviderError(
        "The built-in engine is only available inside the Android Agent preview environment. On this deployment, open Settings → Model → provider and connect your own API key to chat.",
      );
    }
    // The SDK surfaces upstream failures as plain Errors whose message contains
    // the raw response body — often a full HTML gateway page. Normalize those
    // into a ProviderError with the HTTP status so retries kick in and the
    // chat never sees a wall of markup.
    const statusMatch = /API request failed with status (\d{3})/.exec(msg);
    if (statusMatch) {
      const status = Number(statusMatch[1]);
      const rawBody = e instanceof Error ? e.message : String(e);
      throw new ProviderError(sanitizeProviderMessage(rawBody), status);
    }
    if (e instanceof ProviderError) {
      throw new ProviderError(sanitizeProviderMessage(e.message), e.status);
    }
    throw e;
  }
}

async function finishZaiTurn(
  res: unknown,
  callbacks: ProviderStreamCallbacks
): Promise<ProviderTurn> {
  const isAsyncIterable = (v: unknown): v is AsyncIterable<unknown> =>
    Boolean(v) && typeof (v as { [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator] === 'function';

  let text = '';
  let usageAcc: ChatUsage = {};
  let toolCalls: AgentToolCall[] = [];

  if (isAsyncIterable(res)) {
    const result = await consumeOpenAISSE(dataPayloadsFromBytes(res), callbacks);
    text = result.text;
    usageAcc = result.usage;
    toolCalls = result.toolCalls;
    if (!result.sawChunk) {
      throw new ProviderError('The built-in engine returned an empty stream. Please try again.');
    }
  } else {
    const obj = res as {
      choices?: { message?: { content?: string; tool_calls?: { id?: string; function?: { name?: string; arguments?: string } }[] } }[];
      usage?: unknown;
    };
    text = obj?.choices?.[0]?.message?.content ?? '';
    if (text) callbacks.onDelta(text);
    toolCalls = (obj?.choices?.[0]?.message?.tool_calls ?? []).map((tc, i) => ({
      id: tc.id ?? `call_${i}`,
      name: tc.function?.name ?? 'unknown',
      args: tc.function?.arguments ?? '{}',
    }));
    usageAcc = extractOpenAIUsage(obj?.usage);
  }

  return { text, toolCalls, usage: usageAcc };
}

// ---------------- entry point ----------------

/**
 * Cached reachability probe for the built-in engine (internal-api.z.ai lives on
 * the preview network's private range). Any HTTP response proves the network
 * path; DNS/connection failures mean external deployments cannot use it.
 * Cached for 60s so chat requests don't pay the probe on every message.
 */
let engineProbeCache: { at: number; online: boolean } | null = null;
export async function builtInEngineOnline(): Promise<boolean> {
  if (engineProbeCache && Date.now() - engineProbeCache.at < 60_000) return engineProbeCache.online;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2_500);
  let online = false;
  try {
    const res = await fetch('https://internal-api.z.ai/v1/models', {
      method: 'GET',
      signal: controller.signal,
      headers: { authorization: 'Bearer ping' },
      cache: 'no-store',
    });
    void res.body?.cancel().catch(() => {});
    online = true;
  } catch {
    online = false;
  }
  clearTimeout(timer);
  engineProbeCache = { at: Date.now(), online };
  return online;
}

export async function providerChat(
  settings: ModelSettings,
  system: string,
  messages: AgentMessage[],
  tools: ToolDef[],
  callbacks: ProviderStreamCallbacks
): Promise<ProviderTurn> {
  const family = providerFamily(settings.provider);
  switch (family) {
    case 'zai':
      return zaiChat(settings, system, messages, tools, callbacks);
    case 'anthropic':
      return anthropicChat(settings, system, messages, tools, callbacks);
    default:
      // NVIDIA NIM occasionally marks a flagship "DEGRADED" during upstream
      // maintenance (HTTP 400 "DEGRADED function cannot be invoked"). The
      // failure surfaces before any token streams, so transparently re-route
      // to a healthy NIM model instead of showing the user an error wall.
      if (settings.provider === 'nvidia') {
        try {
          return await openaiFamilyChat(settings, system, messages, tools, callbacks);
        } catch (e) {
          const degraded = e instanceof ProviderError && /DEGRADED function cannot be invoked/i.test(e.message);
          const fallback = /nemotron-3-ultra/i.test(settings.model)
            ? 'nvidia/nemotron-3.5-super-vl-120b-a12b'
            : /super-vl/i.test(settings.model)
              ? 'nvidia/nemotron-3.5-lightning-30b-a3b'
              : '';
          if (degraded && fallback) {
            callbacks.onFallbackNotice?.(
              `${settings.model.split('/')[1]} is temporarily degraded upstream — routed to ${fallback.split('/')[1]}.`,
            );
            return openaiFamilyChat(
              { ...settings, model: fallback },
              system,
              messages,
              tools,
              callbacks,
            );
          }
        }
      }
      return openaiFamilyChat(settings, system, messages, tools, callbacks);
  }
}

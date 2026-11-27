import ZAI from 'z-ai-web-dev-sdk';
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

export const DEFAULT_BASE_URLS: Record<ProviderId, string> = {
  zai: '',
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
        text.slice(0, 300);
    } catch {
      detail = text.slice(0, 300);
    }
  } catch {
    detail = res.statusText;
  }
  return detail || res.statusText;
}

// ---------------- OpenAI-family provider ----------------

interface OpenAIDelta {
  content?: string | null;
  tool_calls?: { index: number; id?: string; function?: { name?: string; arguments?: string } }[];
}

function extractOpenAIUsage(usage: unknown): ChatUsage {
  const u = usage as { prompt_tokens?: number; completion_tokens?: number } | undefined;
  if (!u) return {};
  return { promptTokens: u.prompt_tokens, completionTokens: u.completion_tokens };
}

async function openaiFamilyChat(
  settings: ModelSettings,
  system: string,
  messages: AgentMessage[],
  tools: ToolDef[],
  callbacks: { onDelta: (t: string) => void; signal: AbortSignal }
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
    headers['HTTP-Referer'] = 'https://z.ai';
    headers['X-Title'] = 'AI Agent Studio';
  }

  const res = await fetch(joinUrl(baseUrl, '/chat/completions'), {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: callbacks.signal,
  });
  if (!res.ok) throw new ProviderError(await readErrorBody(res), res.status);

  const toolAcc = new Map<number, AgentToolCall>();
  const usageAcc: ChatUsage = {};
  let text = '';
  for await (const payload of iterateSSEData(res)) {
    if (payload === '[DONE]') break;
    let json: unknown;
    try {
      json = JSON.parse(payload);
    } catch {
      continue;
    }
    const obj = json as { choices?: { delta?: OpenAIDelta }[]; usage?: unknown };
    if (obj.usage) Object.assign(usageAcc, extractOpenAIUsage(obj.usage));
    const delta = obj.choices?.[0]?.delta;
    if (delta?.content) {
      text += delta.content;
      callbacks.onDelta(delta.content);
    }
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
  return { text, toolCalls, usage: usageAcc };
}

// ---------------- Anthropic provider ----------------

async function anthropicChat(
  settings: ModelSettings,
  system: string,
  messages: AgentMessage[],
  tools: ToolDef[],
  callbacks: { onDelta: (t: string) => void; signal: AbortSignal }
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
      delta?: { type: string; text?: string; partial_json?: string };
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

async function zaiChat(
  settings: ModelSettings,
  system: string,
  messages: AgentMessage[],
  tools: ToolDef[],
  callbacks: { onDelta: (t: string) => void; signal: AbortSignal }
): Promise<ProviderTurn> {
  const zai = await ZAI.create();
  const body: Record<string, unknown> = {
    messages: buildOpenAIMessages(system, messages),
    stream: true,
    thinking: { type: 'disabled' },
  };
  if (tools.length) {
    body.tools = tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
    body.tool_choice = 'auto';
  }
  if (settings.model) body.model = settings.model;

  const res = (await zai.chat.completions.create(body as never)) as unknown;

  const toolAcc = new Map<number, AgentToolCall>();
  const usageAcc: ChatUsage = {};

  const isAsyncIterable = (v: unknown): v is AsyncIterable<unknown> =>
    Boolean(v) && typeof (v as { [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator] === 'function';

  let text = '';
  if (isAsyncIterable(res)) {
    for await (const raw of res) {
      const chunk = raw as { choices?: { delta?: OpenAIDelta }[]; usage?: unknown };
      if (chunk?.usage) Object.assign(usageAcc, extractOpenAIUsage(chunk.usage));
      const delta = chunk?.choices?.[0]?.delta;
      if (delta?.content) {
        text += delta.content;
        callbacks.onDelta(delta.content);
      }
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
  } else {
    const obj = res as {
      choices?: { message?: { content?: string; tool_calls?: { id?: string; function?: { name?: string; arguments?: string } }[] } }[];
      usage?: unknown;
    };
    text = obj?.choices?.[0]?.message?.content ?? '';
    if (text) callbacks.onDelta(text);
    for (const [i, tc] of (obj?.choices?.[0]?.message?.tool_calls ?? []).entries()) {
      toolAcc.set(i, {
        id: tc.id ?? `call_${i}`,
        name: tc.function?.name ?? 'unknown',
        args: tc.function?.arguments ?? '{}',
      });
    }
    Object.assign(usageAcc, extractOpenAIUsage(obj?.usage));
  }

  const toolCalls = [...toolAcc.values()].map((tc, i) => ({
    id: tc.id || `call_${i}`,
    name: tc.name || 'unknown',
    args: tc.args || '{}',
  }));
  return { text, toolCalls, usage: usageAcc };
}

// ---------------- entry point ----------------

export async function providerChat(
  settings: ModelSettings,
  system: string,
  messages: AgentMessage[],
  tools: ToolDef[],
  callbacks: { onDelta: (t: string) => void; signal: AbortSignal }
): Promise<ProviderTurn> {
  const family = providerFamily(settings.provider);
  switch (family) {
    case 'zai':
      return zaiChat(settings, system, messages, tools, callbacks);
    case 'anthropic':
      return anthropicChat(settings, system, messages, tools, callbacks);
    default:
      return openaiFamilyChat(settings, system, messages, tools, callbacks);
  }
}

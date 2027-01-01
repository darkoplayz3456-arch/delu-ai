// Shared types between client and server for the Agent app.

export type ProviderId = 'nvidia' | 'custom';

export interface ModelSettings {
  provider: ProviderId;
  apiKey: string;
  baseUrl: string;
  model: string;
  /** Deep reasoning — off = ask the model to skip its long chain-of-thought (faster). */
  deepThink?: boolean;
}

// ---- User-defined providers (people connect ANY OpenAI-compatible API) ----

export interface CustomProvider {
  id: string;
  label: string;
  baseUrl: string;
  apiKey: string;
  /** Model ids offered by this provider, e.g. ["llama-3.3-70b", "my-fine-tune"]. */
  models: string[];
}

export type FileKind = 'image' | 'zip' | 'text' | 'video' | 'audio' | 'other';

export interface ZipEntryInfo {
  path: string;
  size: number;
  isText: boolean;
}

export interface AttachmentRef {
  fileId: string;
  name: string;
  kind: FileKind;
  mime: string;
  size: number;
  /** Legacy: full entry tree (small archives). Large archives stay empty — the UI lazily fetches /api/files/<id>/zip-list. */
  entries?: ZipEntryInfo[];
  /** Cheap metadata for lazy archives: number of file entries (set at upload, best-effort). */
  entryCount?: number;
}

export interface ToolCallInfo {
  id: string;
  name: string;
  args: string; // raw JSON string
  result?: string;
  ok?: boolean;
}

// ---- Work plan (Manus-style live todo list from the update_plan tool) ----

export type PlanTaskStatus = 'planned' | 'in_progress' | 'completed';

export interface PlanTask {
  title: string;
  status: PlanTaskStatus;
}

/** Extracts the current work plan from a conversation's stored messages. */
export function derivePlanFromMessages(
  messages: { role: string; toolCalls?: ToolCallInfo[] }[],
): { tasks: PlanTask[]; running: boolean } | null {
  let last: ToolCallInfo | null = null;
  for (const m of messages) {
    for (const tc of m.toolCalls ?? []) {
      if (tc.name === 'update_plan') last = tc;
    }
  }
  if (!last) return null;
  try {
    const parsed = JSON.parse(last.args) as { tasks?: { title?: unknown; status?: unknown }[] };
    const tasks: PlanTask[] = (parsed.tasks ?? [])
      .map((t) => ({
        title: typeof t.title === 'string' ? t.title : '',
        status: (['planned', 'in_progress', 'completed'].includes(String(t.status))
          ? String(t.status)
          : 'planned') as PlanTaskStatus,
      }))
      .filter((t) => t.title);
    if (!tasks.length) return null;
    return { tasks, running: last.result === undefined };
  } catch {
    return null;
  }
}

export type ChatRole = 'user' | 'assistant' | 'system' | 'tool';

export interface StoredMessage {
  id: string;
  role: ChatRole;
  content: string;
  /** Persisted Deep Think reasoning — rendered as the z.ai-style Thought Process block. */
  thinking?: string;
  attachments?: AttachmentRef[];
  toolCalls?: ToolCallInfo[];
  createdAt: string;
}

export interface ConversationSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface ConversationDetail extends ConversationSummary {
  messages: StoredMessage[];
}

// ---- SSE events streamed by POST /api/chat ----

export interface ChatUsage {
  promptTokens?: number;
  completionTokens?: number;
}

export type ChatStreamEvent =
  | { type: 'meta'; conversationId: string; userMessageId: string; assistantMessageId: string }
  | { type: 'delta'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'thinking_end' }
  | { type: 'tool_start'; id: string; name: string; args: string }
  /** Streaming activity while a tool runs (live terminal chunks, URLs browsed, files written) — powers the K K Cloud Computer screen. */
  | { type: 'tool_delta'; id: string; chunk: string }
  | { type: 'tool_end'; id: string; ok: boolean; output: string }
  | { type: 'error'; message: string }
  /** The run ended early (connection hiccup) but the partial reply is saved — the UI shows a one-tap Continue. */
  | { type: 'stream_interrupted' }
  | { type: 'notice'; message: string }
  | { type: 'title'; title: string }
  | { type: 'usage'; messages: number; tokens: number }
  | { type: 'done'; usage?: ChatUsage };

// ---- Scheduled agent runs ----

export type ScheduleKind = 'one_time' | 'recurring';

export interface ScheduledTaskView {
  id: string;
  title: string;
  prompt: string;
  scheduleKind: ScheduleKind;
  runAt: string | null;
  intervalMinutes: number | null;
  status: 'active' | 'paused' | 'done';
  lastRunAt: string | null;
  nextRunAt: string | null;
  lastResult: string | null;
  lastStatus: 'ok' | 'error' | null;
  createdAt: string;
}

// ---- Sandbox ----

export type SandboxLanguage = 'javascript' | 'python';

export interface SandboxResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut?: boolean;
  truncated?: boolean;
  error?: string;
}

// ---- Agent internals (server side) ----

export interface AgentImage {
  mime: string;
  base64: string;
  name?: string;
}

export interface AgentToolCall {
  id: string;
  name: string;
  args: string;
}

export interface AgentMessage {
  role: 'user' | 'assistant' | 'tool';
  text?: string;
  images?: AgentImage[];
  toolCalls?: AgentToolCall[]; // assistant message issuing tool calls
  toolCallId?: string; // tool result message
  toolName?: string;
}

export interface ToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>; // JSON schema
}

export interface ProviderTurn {
  text: string;
  toolCalls: AgentToolCall[];
  usage?: ChatUsage;
}

export interface ProviderCallbacks {
  onDelta: (text: string) => void;
  signal: AbortSignal;
}

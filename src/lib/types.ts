// Shared types between client and server for the Agent app.

export type ProviderId =
  | 'zai'
  | 'openai'
  | 'anthropic'
  | 'openrouter'
  | 'groq'
  | 'deepseek'
  | 'custom';

export type ProviderFamily = 'zai' | 'openai' | 'anthropic';

export interface ModelSettings {
  provider: ProviderId;
  apiKey: string;
  baseUrl: string;
  model: string;
}

export type FileKind = 'image' | 'zip' | 'text' | 'other';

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
  entries?: ZipEntryInfo[];
}

export interface ToolCallInfo {
  id: string;
  name: string;
  args: string; // raw JSON string
  result?: string;
  ok?: boolean;
}

export type ChatRole = 'user' | 'assistant' | 'system' | 'tool';

export interface StoredMessage {
  id: string;
  role: ChatRole;
  content: string;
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
  | { type: 'tool_start'; id: string; name: string; args: string }
  | { type: 'tool_end'; id: string; ok: boolean; output: string }
  | { type: 'error'; message: string }
  | { type: 'title'; title: string }
  | { type: 'done'; usage?: ChatUsage };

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

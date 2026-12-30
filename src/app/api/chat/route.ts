import { NextRequest } from 'next/server';
import { db, forceRefreshDb, flushDbNow } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';
import { runAgent } from '@/lib/agent';
import { toAttachmentRef } from '@/lib/files';
import { ProviderError, sanitizeProviderMessage } from '@/lib/providers';
import { DEFAULT_MODEL_ID } from '@/lib/models';
import { recordUsage } from '@/lib/usage';
import { globalQuotaLimit, modelQuotaLimit, nextMidnightIso } from '@/lib/usage-constants';
import { getSecret } from '@/lib/secrets';
import { parsePersonalization } from '@/lib/me-personalization';
import { detectJailbreak, rateLimit, recordSecurityEvent, clientIpHash } from '@/lib/security';
import type { AttachmentRef, ChatStreamEvent, ModelSettings, StoredMessage, ToolCallInfo } from '@/lib/types';

export const runtime = 'nodejs';
// Vercel hobby plan caps serverless functions at 300s.
export const maxDuration = 300;

interface ChatRequestBody {
  conversationId?: string;
  message?: string;
  attachmentIds?: string[];
  settings?: Partial<ModelSettings>;
  projectId?: string | null;
}

function jsonError(message: string, status: number) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export async function POST(req: NextRequest) {
  let body: ChatRequestBody;
  try {
    body = (await req.json()) as ChatRequestBody;
  } catch {
    return jsonError('Invalid JSON body', 400);
  }

  const conversationId = body.conversationId;
  const message = (body.message ?? '').slice(0, 50_000);
  const attachmentIds = Array.isArray(body.attachmentIds) ? body.attachmentIds.slice(0, 12) : [];

  if (!conversationId) return jsonError('conversationId is required', 400);
  if (!message.trim() && !attachmentIds.length) return jsonError('Message is empty', 400);

  const user = await getSessionUser(req);
  if (!user) return jsonError('Not signed in', 401);

  // Fresh DB row first — role/plan never ride stateless session tokens.
  const userRow = await db.user.findUnique({ where: { id: user.id }, select: { systemInstructions: true, personalization: true, suspended: true, suspendedReason: true, role: true, plan: true } });
  if (userRow?.suspended) {
    return jsonError(`Your account is suspended: ${userRow.suspendedReason ?? 'contact the administrator'}`, 403);
  }

  // Burst guard only — this is the owner's private, personal deployment.
  // The super admin (role ADMIN) is UNLIMITED: no rate limit, no usage meter.
  // MAX gets a huge ceiling; everyone else keeps a sane burst cap.
  if (userRow?.role !== 'ADMIN') {
    const limit = (userRow?.plan ?? user.plan) === 'MAX' ? 600 : 120;
    const rl = rateLimit(req, `chat:${user.id}`, limit, 60_000);
    if (!rl.ok) {
      void recordSecurityEvent({ userId: user.id, ipHash: clientIpHash(req), kind: 'rate_limit', detail: `chat runs: ${limit}/min exceeded` });
      return jsonError('You are sending messages too fast — wait a few seconds and try again.', 429);
    }
  }

  const settingsRaw = body.settings ?? {};
  const NVIDIA_ENV_KEY = getSecret('NVIDIA_API_KEY');
  const OPENROUTER_ENV_KEY = getSecret('OPENROUTER_API_KEY');
  let settings: ModelSettings = {
    provider: (['nvidia', 'openrouter', 'custom'] as string[]).includes(settingsRaw.provider as string)
      ? (settingsRaw.provider as ModelSettings['provider'])
      : 'nvidia',
    apiKey: settingsRaw.apiKey || '',
    baseUrl: settingsRaw.baseUrl || '',
    model: settingsRaw.model || '',
    deepThink: settingsRaw.deepThink !== false,
  };

  // Built-in cloud engine — the server-side deployment key powers it when the
  // user hasn't connected their own (Settings → Model still overrides per user).
  if (settings.provider === 'nvidia' && !settings.apiKey) {
    if (!NVIDIA_ENV_KEY) {
      return jsonError('The built-in cloud engine is not configured on this deployment — connect your own provider in Settings', 400);
    }
    settings = { ...settings, apiKey: NVIDIA_ENV_KEY, baseUrl: settings.baseUrl || 'https://integrate.api.nvidia.com/v1' };
  }

  // Beast Network — the deployment key powers plan-gated models; users never
  // paste a key for them.
  if (settings.provider === 'openrouter') {
    if (!OPENROUTER_ENV_KEY) {
      return jsonError('The Beast Network is not configured on this deployment', 400);
    }
    settings = { ...settings, apiKey: settings.apiKey || OPENROUTER_ENV_KEY, baseUrl: settings.baseUrl || 'https://openrouter.ai/api/v1' };
  }

  // QUOTA GATE — every model is FREE for everyone (owner directive). Usage is
  // metered with daily quotas instead of plan gates: flagship 60/day,
  // power 150/day, fast 400/day (multiplied by the plan), plus a global daily
  // cap. The super admin (role ADMIN) is UNLIMITED — no quota, no rate limit.
  if (userRow?.role !== 'ADMIN') {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const plan = userRow?.plan ?? user.plan;
    const [globalUsed, modelUsed] = await Promise.all([
      db.usageEvent.count({ where: { userId: user.id, kind: 'message', createdAt: { gte: startOfToday } } }),
      db.usageEvent.count({ where: { userId: user.id, kind: 'message', model: settings.model, createdAt: { gte: startOfToday } } }),
    ]);
    const gLimit = globalQuotaLimit(plan);
    const mLimit = modelQuotaLimit(settings.model, plan);
    if (globalUsed >= gLimit || modelUsed >= mLimit) {
      const isGlobal = globalUsed >= gLimit;
      return new Response(
        JSON.stringify({
          error: isGlobal
            ? `Daily quota reached: ${globalUsed}/${gLimit} messages today across all models. Quotas reset at midnight${plan === 'FREE' ? ' — Plans offer 3-8x quotas.' : ''}`
            : `Daily quota reached for ${settings.model}: ${modelUsed}/${mLimit} today. Switch to a faster model for a higher quota, or wait for the midnight reset.`,
          quota: { globalLimit: gLimit, globalUsed, modelLimit: mLimit, modelUsed, resetAt: nextMidnightIso() },
        }),
        { status: 429, headers: { 'content-type': 'application/json' } },
      );
    }
  }

  if (settings.provider === 'custom' && !settings.baseUrl) {
    return jsonError('Base URL is required for custom providers', 400);
  }
  if (settings.provider !== 'nvidia' && settings.provider !== 'openrouter' && !settings.apiKey) {
    return jsonError('API key is required for this provider (or switch back to the built-in engine)', 400);
  }
  if (!settings.model) {
    settings = { ...settings, model: DEFAULT_MODEL_ID };
  }

  const findConversation = () =>
    db.conversation.findFirst({
      where: { id: conversationId, userId: user.id },
      include: { project: { select: { name: true, instructions: true } } },
    });
  // Multi-instance race: the conversation may have been created seconds ago on
  // another instance whose durable snapshot this lambda hasn't merged yet.
  // With the GitHub transport a merge takes a few seconds — retry the
  // force-refresh loop up to 4 times (≈10s) before giving up. This was the
  // "conversation not found" error on large/first prompts.
  let conversation = await findConversation().catch(() => null);
  if (!conversation) {
    for (let attempt = 0; attempt < 4 && !conversation; attempt++) {
      await forceRefreshDb();
      await new Promise((r) => setTimeout(r, 700 + attempt * 900));
      conversation = await findConversation().catch(() => null);
    }
  }
  const resolved = conversation;
  if (!resolved) return jsonError('Conversation not found — please start a new chat', 404);

  // Legacy clients may still send removed providers (groq / deepseek / local
  // self-hosted) — map them onto the built-in cloud engine instead of erroring.
  const legacy = settingsRaw.provider as string;
  if (legacy && !['nvidia', 'openrouter', 'custom'].includes(legacy)) {
    settings = { ...settings, provider: 'nvidia', apiKey: settings.apiKey || NVIDIA_ENV_KEY, baseUrl: '', model: settings.model || DEFAULT_MODEL_ID };
  }

  // Load attachment records
  const storedFiles = attachmentIds.length ? await db.storedFile.findMany({ where: { id: { in: attachmentIds } } }) : [];
  const attachments: AttachmentRef[] = storedFiles.map((f) => toAttachmentRef({ ...f, kind: f.kind as AttachmentRef['kind'], entries: safeParseEntries(f.entries) ?? [] }));

  // Persist the user message
  const userMessage = await db.message.create({
    data: {
      conversationId,
      role: 'user',
      content: message,
      attachments: JSON.stringify(attachments),
    },
  });

  // Security telemetry: obvious jailbreak attempts are logged for the super
  // admin BEFORE the run — never blocks the run itself (the owner's agent is
  // intentionally unfiltered; this is telemetry, not censorship).
  if (detectJailbreak(message)) {
    void recordSecurityEvent({
      userId: user.id,
      ipHash: clientIpHash(req),
      kind: 'jailbreak',
      detail: 'Prompt-injection/jailbreak pattern matched in chat message',
      excerpt: message.slice(0, 240),
    });
  }

  // Durable-before-freeze: make the user's message + placeholder survive even
  // if this instance dies mid-run (the end-of-run flush covers the rest).
  await flushDbNow();

  // Auto-title from the first user message
  let titleUpdated: string | undefined;
  if (resolved.title === 'New chat') {
    const base =
      message.trim().slice(0, 60) ||
      attachments[0]?.name ||
      'New chat';
    titleUpdated = base.length >= 60 ? `${base}…` : base;
    await db.conversation.update({ where: { id: conversationId }, data: { title: titleUpdated } });
  }

  // Persist an assistant placeholder (filled at the end of the run)
  const assistantMessage = await db.message.create({
    data: { conversationId, role: 'assistant', content: '' },
  });

  // History excluding the two messages we just created
  const historyRows = await db.message.findMany({
    where: { conversationId, id: { notIn: [userMessage.id, assistantMessage.id] } },
    orderBy: { createdAt: 'asc' },
  });
  const history: StoredMessage[] = historyRows.map(mapStoredMessage);

  const encoder = new TextEncoder();
  const state = {
    text: '',
    thinking: '' as string | undefined,
    toolCalls: [] as ToolCallInfo[],
    usage: {} as { promptTokens?: number; completionTokens?: number },
  };

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (event: ChatStreamEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          closed = true;
        }
      };

      send({
        type: 'meta',
        conversationId,
        userMessageId: userMessage.id,
        assistantMessageId: assistantMessage.id,
      });
      if (titleUpdated) send({ type: 'title', title: titleUpdated });

      // SSE heartbeat: comment frames every 15s keep proxies/browsers from
      // killing the connection during long silent tool runs (installs, builds).
      const heartbeat = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`: hb ${Date.now()}\n\n`));
        } catch {
          closed = true;
        }
      }, 15_000);

      const persistAssistantMessage = async (): Promise<void> => {
        // SQLITE LOCK SAFETY: parallel requests on the same instance (usage
        // heartbeats, sidebar GETs, session writes) can hold SQLite's write
        // lock — a single UPDATE here would throw SQLITE_BUSY and, because the
        // catch swallowed it, leave the placeholder EMPTY forever (the "my
        // reply vanished" bug). Persist with retries, and only when the write
        // VERIFIED, tell the client we are done.
        const toolCalls = state.toolCalls.length ? JSON.stringify(state.toolCalls) : null;
        const thinking = state.thinking?.trim() ? state.thinking.slice(0, 60_000) : null;
        let persisted = false;
        let lastErr: unknown;
        for (let attempt = 0; attempt < 5 && !persisted; attempt++) {
          try {
            if (attempt > 0) await new Promise((r) => setTimeout(r, 350 * attempt));
            await db.message.update({
              where: { id: assistantMessage.id },
              data: { content: state.text, thinking, toolCalls },
            });
            if (!state.text && !state.toolCalls.length) {
              await db.message.delete({ where: { id: assistantMessage.id } });
            }
            persisted = true;
          } catch (e) {
            lastErr = e;
          }
        }
        if (!persisted) {
          console.error('[chat] assistant message persistence FAILED after retries:', lastErr instanceof Error ? lastErr.message.slice(0, 200) : lastErr);
        }
        return;
      };

      try {
        await runAgent({
          settings,
          history,
          userText: message,
          fileIds: storedFiles.map((f) => f.id),
          signal: req.signal,
          state,
          emit: send,
          userId: user.id,
          // The super admin gets the heaviest engine budget (sub-agents, turns,
          // hosting quota) — role is the owner key, plan just follows it.
          userPlan: userRow?.role === 'ADMIN' ? 'MAX' : (userRow?.plan ?? user.plan),
          userInstructions: userRow?.systemInstructions ?? undefined,
          personalization: parsePersonalization(userRow?.personalization) ?? undefined,
          projectInstructions: resolved.project?.instructions ?? undefined,
          projectName: resolved.project?.name ?? undefined,
          conversationId,
          onToolUsed: (toolName) => {
            void recordUsage({ userId: user.id, kind: 'tool', tool: toolName, model: settings.model || undefined });
          },
        });
        // DURABLE BEFORE DONE: persist + flush FIRST — 'usage'/'done' are only
        // sent after the assistant message is safely in the durable store. If
        // persistence fails, the client gets an error event instead of a fake
        // success (no more silently vanishing replies).
        await persistAssistantMessage();
        await db.conversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() } }).catch(() => {});
        try {
          const msgCount = await db.message.count({ where: { conversationId } });
          await db.appSetting.upsert({
            where: { key: 'chat_flush_probe' },
            create: { key: 'chat_flush_probe', value: `${new Date().toISOString()} conv=${conversationId} msgs=${msgCount}` },
            update: { value: `${new Date().toISOString()} conv=${conversationId} msgs=${msgCount}` },
          });
        } catch { /* probe is best-effort */ }
        await flushDbNow();
        send({ type: 'usage', messages: 1 + state.toolCalls.length, tokens: (state.usage.promptTokens ?? 0) + (state.usage.completionTokens ?? 0) });
        send({ type: 'done', usage: state.usage });
      } catch (e) {
        const aborted = req.signal.aborted;
        if (!aborted) {
          const rawMsg =
            e instanceof ProviderError
              ? `Provider error: ${e.message}`
              : `Error: ${e instanceof Error ? e.message : String(e)}`;
          // Upstream gateways occasionally return full HTML pages as error
          // bodies — strip them so the chat shows one clean sentence.
          const msg = sanitizeProviderMessage(rawMsg);
          // Persist the failure into the assistant message so the chat shows a
          // visible, durable error bubble — not just a transient toast.
          if (!state.text) {
            state.text = `Error: ${msg}`;
          }
          send({ type: 'error', message: msg });
        }
        // Same durability contract on the error path.
        await persistAssistantMessage();
        await db.conversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() } }).catch(() => {});
        await flushDbNow();
        send({ type: 'done', usage: state.usage });
      } finally {
        // record usage (message run) — best-effort
        void recordUsage({
          userId: user.id,
          kind: 'message',
          model: settings.model || undefined,
          tokensIn: state.usage.promptTokens,
          tokensOut: state.usage.completionTokens,
        });
        clearInterval(heartbeat);
        closed = true;
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    },
  });
}

function safeParseEntries(raw: string | null) {
  try {
    return raw ? (JSON.parse(raw) as AttachmentRef['entries']) : undefined;
  } catch {
    return undefined;
  }
}

function mapStoredMessage(row: {
  id: string;
  role: string;
  content: string;
  thinking: string | null;
  attachments: string | null;
  toolCalls: string | null;
  createdAt: Date;
}): StoredMessage {
  let attachments: AttachmentRef[] | undefined;
  try {
    attachments = row.attachments ? (JSON.parse(row.attachments) as AttachmentRef[]) : undefined;
  } catch {
    attachments = undefined;
  }
  let toolCalls: ToolCallInfo[] | undefined;
  try {
    toolCalls = row.toolCalls ? (JSON.parse(row.toolCalls) as ToolCallInfo[]) : undefined;
  } catch {
    toolCalls = undefined;
  }
  return {
    id: row.id,
    role: row.role as StoredMessage['role'],
    content: row.content,
    thinking: row.thinking ?? undefined,
    attachments,
    toolCalls,
    createdAt: row.createdAt.toISOString(),
  };
}


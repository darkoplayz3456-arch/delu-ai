import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';
import { runAgent } from '@/lib/agent';
import { toAttachmentRef } from '@/lib/files';
import { ProviderError } from '@/lib/providers';
import { COSTS, spendCredits, maybeGrantMercyVoucher } from '@/lib/credits';
import type { AttachmentRef, ChatStreamEvent, ModelSettings, StoredMessage, ToolCallInfo } from '@/lib/types';

export const runtime = 'nodejs';
// Vercel hobby plan caps serverless functions at 300s; the sandbox runtime has no cap.
export const maxDuration = Number(process.env.AGENT_MAX_DURATION) || 300;

interface ChatRequestBody {
  conversationId?: string;
  message?: string;
  attachmentIds?: string[];
  settings?: Partial<ModelSettings>;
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

  const settingsRaw = body.settings ?? {};
  const settings: ModelSettings = {
    provider: (settingsRaw.provider as ModelSettings['provider']) || 'zai',
    apiKey: settingsRaw.apiKey || '',
    baseUrl: settingsRaw.baseUrl || '',
    model: settingsRaw.model || '',
    deepThink: settingsRaw.deepThink === true,
  };
  if (settings.provider === 'custom' && !settings.baseUrl) {
    return jsonError('Base URL is required for custom providers', 400);
  }
  if (settings.provider !== 'zai' && !settings.apiKey) {
    return jsonError('API key is required for this provider (or switch back to the built-in engine)', 400);
  }

  const conversation = await db.conversation.findFirst({
    where: { id: conversationId, userId: user.id },
  });
  if (!conversation) return jsonError('Conversation not found', 404);

  // Credit gate: every agent run costs base credits upfront (Deep Think runs cost a bit more).
  const runCost = COSTS.CHAT_MESSAGE + (settings.deepThink ? COSTS.DEEP_THINK_EXTRA : 0);
  const pre = await spendCredits(user.id, 'chat', runCost, settings.deepThink ? 'Agent run (Deep Think)' : 'Agent run');
  if (!pre.ok) {
    const res = jsonError(pre.error ?? 'Not enough credits', 402);
    return res;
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

  // Auto-title from the first user message
  let titleUpdated: string | undefined;
  if (conversation.title === 'New chat') {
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
          userPlan: user.plan,
          spendTool: async (toolName) => {
            const cost = COSTS.TOOL[toolName] ?? COSTS.TOOL_DEFAULT;
            if (cost <= 0) return { ok: true };
            const r = await spendCredits(user.id, 'tool', cost, `Tool: ${toolName}`);
            return r.ok ? { ok: true } : { ok: false, error: r.error };
          },
        });
        const fresh = await db.user.findUnique({ where: { id: user.id }, select: { credits: true } });
        if (fresh) send({ type: 'credits', balance: fresh.credits });
        // Running low? Gift a personal mercy voucher (max 1/24h).
        const mercy = await maybeGrantMercyVoucher(user.id).catch(() => null);
        if (mercy) send({ type: 'voucher', code: mercy.code, credits: mercy.credits });
        send({ type: 'done', usage: state.usage });
      } catch (e) {
        const aborted = req.signal.aborted;
        if (!aborted) {
          const msg =
            e instanceof ProviderError
              ? `Provider error: ${e.message}`
              : `Error: ${e instanceof Error ? e.message : String(e)}`;
          send({ type: 'error', message: msg });
        }
        const fresh = await db.user.findUnique({ where: { id: user.id }, select: { credits: true } }).catch(() => null);
        if (fresh) send({ type: 'credits', balance: fresh.credits });
        const mercy = await maybeGrantMercyVoucher(user.id).catch(() => null);
        if (mercy) send({ type: 'voucher', code: mercy.code, credits: mercy.credits });
        send({ type: 'done', usage: state.usage });
      } finally {
        // persist assistant message (partial text on abort/error is kept)
        const toolCalls = state.toolCalls.length ? JSON.stringify(state.toolCalls) : null;
        try {
          await db.message.update({
            where: { id: assistantMessage.id },
            data: { content: state.text, toolCalls },
          });
          if (!state.text && !state.toolCalls.length) {
            // nothing was produced: remove the empty placeholder
            await db.message.delete({ where: { id: assistantMessage.id } }).catch(() => {});
          }
        } catch {
          /* ignore persistence errors */
        }
        await db.conversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() } }).catch(() => {});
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
    attachments,
    toolCalls,
    createdAt: row.createdAt.toISOString(),
  };
}


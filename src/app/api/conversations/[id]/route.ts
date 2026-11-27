import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import type { AttachmentRef, ConversationDetail, StoredMessage, ToolCallInfo } from '@/lib/types';

export const runtime = 'nodejs';

function parseJsonArray<T>(raw: string | null): T[] | undefined {
  try {
    return raw ? (JSON.parse(raw) as T[]) : undefined;
  } catch {
    return undefined;
  }
}

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const conversation = await db.conversation.findUnique({
    where: { id },
    include: { messages: { orderBy: { createdAt: 'asc' } } },
  });
  if (!conversation) {
    return new Response(JSON.stringify({ error: 'Conversation not found' }), {
      status: 404,
      headers: { 'content-type': 'application/json' },
    });
  }
  const messages: StoredMessage[] = conversation.messages.map((m) => ({
    id: m.id,
    role: m.role as StoredMessage['role'],
    content: m.content,
    attachments: parseJsonArray<AttachmentRef>(m.attachments),
    toolCalls: parseJsonArray<ToolCallInfo>(m.toolCalls),
    createdAt: m.createdAt.toISOString(),
  }));
  const detail: ConversationDetail = {
    id: conversation.id,
    title: conversation.title,
    createdAt: conversation.createdAt.toISOString(),
    updatedAt: conversation.updatedAt.toISOString(),
    messages,
  };
  return new Response(JSON.stringify({ conversation: detail }), {
    headers: { 'content-type': 'application/json' },
  });
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  try {
    const body = (await req.json()) as { title?: string };
    if (!body.title?.trim()) {
      return new Response(JSON.stringify({ error: 'title is required' }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      });
    }
    const conversation = await db.conversation.update({
      where: { id },
      data: { title: body.title.trim().slice(0, 120) },
    });
    return new Response(JSON.stringify({ conversation }), {
      headers: { 'content-type': 'application/json' },
    });
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid request' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
  }
}

export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  try {
    await db.conversation.delete({ where: { id } });
    return new Response(JSON.stringify({ ok: true }), {
      headers: { 'content-type': 'application/json' },
    });
  } catch {
    return new Response(JSON.stringify({ error: 'Conversation not found' }), {
      status: 404,
      headers: { 'content-type': 'application/json' },
    });
  }
}

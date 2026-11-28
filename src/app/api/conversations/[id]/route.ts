import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';
import type { AttachmentRef, ConversationDetail, StoredMessage, ToolCallInfo } from '@/lib/types';

export const runtime = 'nodejs';

function parseJsonArray<T>(raw: string | null): T[] | undefined {
  try {
    return raw ? (JSON.parse(raw) as T[]) : undefined;
  } catch {
    return undefined;
  }
}

function unauthorized() {
  return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser(req);
  if (!user) return unauthorized();
  const { id } = await ctx.params;
  const conversation = await db.conversation.findFirst({
    where: { id, userId: user.id },
    include: { messages: { orderBy: { createdAt: 'asc' } } },
  });
  if (!conversation) {
    return NextResponse.json({ error: 'Conversation not found' }, { status: 404 });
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
  return NextResponse.json({ conversation: detail });
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser(req);
  if (!user) return unauthorized();
  const { id } = await ctx.params;
  try {
    const body = (await req.json()) as { title?: string };
    if (!body.title?.trim()) {
      return NextResponse.json({ error: 'title is required' }, { status: 400 });
    }
    const existing = await db.conversation.findFirst({ where: { id, userId: user.id } });
    if (!existing) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 });
    }
    const conversation = await db.conversation.update({
      where: { id },
      data: { title: body.title.trim().slice(0, 120) },
    });
    return NextResponse.json({ conversation });
  } catch {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  }
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser(req);
  if (!user) return unauthorized();
  const { id } = await ctx.params;
  try {
    const existing = await db.conversation.findFirst({ where: { id, userId: user.id } });
    if (!existing) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 });
    }
    await db.conversation.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: 'Conversation not found' }, { status: 404 });
  }
}

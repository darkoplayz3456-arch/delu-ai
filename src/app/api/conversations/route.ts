import { NextRequest } from 'next/server';
import { db } from '@/lib/db';

export const runtime = 'nodejs';

export async function GET() {
  const conversations = await db.conversation.findMany({
    orderBy: { updatedAt: 'desc' },
    take: 200,
    select: { id: true, title: true, createdAt: true, updatedAt: true },
  });
  return new Response(JSON.stringify({ conversations }), {
    headers: { 'content-type': 'application/json' },
  });
}

export async function POST(req: NextRequest) {
  let title = 'New chat';
  try {
    const body = (await req.json()) as { title?: string };
    if (body.title && body.title.trim()) title = body.title.trim().slice(0, 80);
  } catch {
    /* empty body is fine */
  }
  const conversation = await db.conversation.create({ data: { title } });
  return new Response(JSON.stringify({ conversation: { ...conversation, messages: [] } }), {
    status: 201,
    headers: { 'content-type': 'application/json' },
  });
}

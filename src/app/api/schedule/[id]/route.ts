import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';

export const runtime = 'nodejs';

/** Pauses / resumes / edits a scheduled task (owner only). */
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const { id } = await params;
  const task = await db.scheduledTask.findFirst({ where: { id, userId: user.id } });
  if (!task) return NextResponse.json({ error: 'Task not found' }, { status: 404 });

  let body: { status?: string; title?: string; prompt?: string };
  try {
    body = (await req.json()) as { status?: string; title?: string; prompt?: string };
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const data: Record<string, unknown> = {};
  if (body.status === 'paused' || body.status === 'active') {
    data.status = body.status;
    // Resuming a one-time task whose time already passed: push it forward so
    // it fires on the next tick rather than instantly.
    if (body.status === 'active' && task.scheduleKind === 'one_time') {
      const next = task.runAt && task.runAt.getTime() > Date.now() ? task.runAt : new Date(Date.now() + 60_000);
      data.runAt = next;
      data.nextRunAt = next;
    }
  }
  if (typeof body.title === 'string' && body.title.trim()) data.title = body.title.trim().slice(0, 120);
  if (typeof body.prompt === 'string' && body.prompt.trim()) data.prompt = body.prompt.trim().slice(0, 8000);

  const updated = await db.scheduledTask.update({ where: { id }, data });
  return NextResponse.json({ ok: true, status: updated.status });
}

/** Deletes a scheduled task (owner only). */
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const { id } = await params;
  const task = await db.scheduledTask.findFirst({ where: { id, userId: user.id } });
  if (!task) return NextResponse.json({ error: 'Task not found' }, { status: 404 });

  await db.scheduledTask.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}

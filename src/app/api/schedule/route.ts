import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';
import type { ScheduleKind, ScheduledTaskView } from '@/lib/types';

export const runtime = 'nodejs';

interface TaskRow {
  id: string;
  title: string;
  prompt: string;
  scheduleKind: string;
  runAt: Date | null;
  intervalMinutes: number | null;
  status: string;
  lastRunAt: Date | null;
  nextRunAt: Date | null;
  lastResult: string | null;
  lastStatus: string | null;
  createdAt: Date;
}

function toView(t: TaskRow): ScheduledTaskView {
  return {
    id: t.id,
    title: t.title,
    prompt: t.prompt,
    scheduleKind: (t.scheduleKind === 'recurring' ? 'recurring' : 'one_time') as ScheduleKind,
    runAt: t.runAt?.toISOString() ?? null,
    intervalMinutes: t.intervalMinutes ?? null,
    status: (['active', 'paused', 'done'].includes(t.status) ? t.status : 'active') as ScheduledTaskView['status'],
    lastRunAt: t.lastRunAt?.toISOString() ?? null,
    nextRunAt: t.nextRunAt?.toISOString() ?? null,
    lastResult: t.lastResult,
    lastStatus: (t.lastStatus === 'ok' || t.lastStatus === 'error' ? t.lastStatus : null),
    createdAt: t.createdAt.toISOString(),
  };
}

/** Lists the signed-in user's scheduled agent runs. */
export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const tasks = await db.scheduledTask.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
  return NextResponse.json({ tasks: tasks.map(toView) });
}

interface CreateBody {
  title?: string;
  prompt?: string;
  scheduleKind?: ScheduleKind;
  /** ISO datetime for one-time runs. */
  runAt?: string;
  /** Minutes between runs for recurring schedules (min 10). */
  intervalMinutes?: number;
}

/** Creates a scheduled agent run. */
export async function POST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  let body: CreateBody;
  try {
    body = (await req.json()) as CreateBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const title = (body.title ?? '').trim().slice(0, 120);
  const prompt = (body.prompt ?? '').trim().slice(0, 8000);
  if (!title) return NextResponse.json({ error: 'Title is required' }, { status: 400 });
  if (!prompt) return NextResponse.json({ error: 'Prompt is required' }, { status: 400 });

  const kind: ScheduleKind = body.scheduleKind === 'recurring' ? 'recurring' : 'one_time';
  let runAt: Date | null = null;
  let intervalMinutes: number | null = null;

  if (kind === 'one_time') {
    if (!body.runAt) return NextResponse.json({ error: 'Pick a date and time' }, { status: 400 });
    runAt = new Date(body.runAt);
    if (Number.isNaN(runAt.getTime())) {
      return NextResponse.json({ error: 'Invalid date/time' }, { status: 400 });
    }
  } else {
    intervalMinutes = Math.max(10, Math.min(60 * 24 * 7, Math.round(body.intervalMinutes ?? 60)));
    runAt = new Date(Date.now() + intervalMinutes * 60_000);
  }

  const active = await db.scheduledTask.count({ where: { userId: user.id, status: 'active' } });
  if (active >= 20) {
    return NextResponse.json(
      { error: 'Schedule limit reached (20 active tasks) — pause or delete some first.' },
      { status: 400 },
    );
  }

  const task = await db.scheduledTask.create({
    data: {
      userId: user.id,
      title,
      prompt,
      scheduleKind: kind,
      runAt,
      intervalMinutes,
      status: 'active',
      nextRunAt: runAt,
    },
  });

  return NextResponse.json({ task: toView(task) }, { status: 201 });
}

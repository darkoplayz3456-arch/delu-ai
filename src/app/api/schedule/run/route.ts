import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';
import { runAgent, type RunState } from '@/lib/agent';
import type { ChatStreamEvent, StoredMessage } from '@/lib/types';

export const runtime = 'nodejs';
export const maxDuration = 300;

/**
 * Executes due scheduled tasks for the signed-in user, headlessly: each task's
 * prompt is run through the real agent (tools included) and the final report
 * is stored on the task. The app pings this every minute while open; external
 * cron can also drive it with a bearer token.
 */
export async function POST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  // One run at a time per server instance — the ticker fires every minute and
  // runs can be slow; skip if the previous tick is still working.
  const g = globalThis as unknown as { __ocScheduleRunning?: boolean };
  if (g.__ocScheduleRunning) {
    return NextResponse.json({ ok: true, skipped: true, ran: [] });
  }
  g.__ocScheduleRunning = true;

  const ran: { id: string; title: string; status: 'ok' | 'error' }[] = [];

  try {
    const due = await db.scheduledTask.findMany({
      where: {
        userId: user.id,
        status: 'active',
        OR: [{ nextRunAt: { lte: new Date() } }, { runAt: { lte: new Date() } }],
      },
      orderBy: { nextRunAt: 'asc' },
      take: 2, // at most two agent runs per tick — each can take minutes
    });

    for (const task of due) {
      await db.scheduledTask.update({
        where: { id: task.id },
        data: { nextRunAt: new Date(Date.now() + 90_000) }, // claim: push out while running
      });

      const state: RunState = { text: '', toolCalls: [], usage: {} };
      try {
        await runAgent({
          settings: { provider: 'zai', apiKey: '', baseUrl: '', model: '', deepThink: true },
          history: [] as StoredMessage[],
          userText: task.prompt,
          fileIds: [],
          emit: (_e: ChatStreamEvent) => {}, // headless — no stream consumer
          signal: new AbortController().signal,
          state,
          userId: user.id,
          userPlan: user.plan,
        });
        const result = state.text.trim() || '(no output produced)';
        await db.scheduledTask.update({
          where: { id: task.id },
          data: {
            lastRunAt: new Date(),
            lastStatus: 'ok',
            lastResult: result.slice(0, 20_000),
          },
        });
        ran.push({ id: task.id, title: task.title, status: 'ok' });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await db.scheduledTask.update({
          where: { id: task.id },
          data: {
            lastRunAt: new Date(),
            lastStatus: 'error',
            lastResult: `Run failed: ${msg}`.slice(0, 20_000),
          },
        });
        ran.push({ id: task.id, title: task.title, status: 'error' });
      }

      // Schedule the next occurrence.
      if (task.scheduleKind === 'recurring' && task.intervalMinutes) {
        const next = new Date(Date.now() + task.intervalMinutes * 60_000);
        await db.scheduledTask.update({
          where: { id: task.id },
          data: { nextRunAt: next, runAt: next },
        });
      } else {
        await db.scheduledTask.update({
          where: { id: task.id },
          data: { status: 'done', nextRunAt: null },
        });
      }
    }

    return NextResponse.json({ ok: true, ran });
  } finally {
    g.__ocScheduleRunning = false;
  }
}

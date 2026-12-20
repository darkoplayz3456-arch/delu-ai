import { db } from './db';

/**
 * Usage system (replaces the old credits economy).
 * Android Agent is free to use — instead of gating runs behind a balance, every
 * message / tool call / token is recorded so the user can see exactly
 * how much they have used, like Claude Code's /usage.
 */

export interface RecordUsageArgs {
  userId: string;
  kind: 'message' | 'tool';
  tool?: string;
  model?: string;
  tokensIn?: number;
  tokensOut?: number;
}

export async function recordUsage(args: RecordUsageArgs): Promise<void> {
  try {
    await db.usageEvent.create({
      data: {
        userId: args.userId,
        kind: args.kind,
        tool: args.tool ?? null,
        model: args.model ?? null,
        tokensIn: Math.max(0, Math.round(args.tokensIn ?? 0)),
        tokensOut: Math.max(0, Math.round(args.tokensOut ?? 0)),
      },
    });
  } catch {
    // usage recording must never break a chat run
  }
}

export interface UsageBucket {
  messages: number;
  toolCalls: number;
  tokensIn: number;
  tokensOut: number;
  tokens: number;
}

export interface UsageDay {
  date: string; // YYYY-MM-DD
  messages: number;
  toolCalls: number;
  tokens: number;
}

export interface UsageToolStat {
  tool: string;
  calls: number;
}

export interface UsageSummary {
  today: UsageBucket;
  month: UsageBucket;
  allTime: UsageBucket;
  daily: UsageDay[]; // last 14 days, oldest first
  topTools: UsageToolStat[];
  recent: {
    id: string;
    kind: string;
    tool: string | null;
    model: string | null;
    tokensIn: number;
    tokensOut: number;
    createdAt: string;
  }[];
}

function emptyBucket(): UsageBucket {
  return { messages: 0, toolCalls: 0, tokensIn: 0, tokensOut: 0, tokens: 0 };
}

function dayKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export async function getUsageSummary(userId: string): Promise<UsageSummary | null> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { id: true } });
  if (!user) return null;

  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const monthAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const fourteenDaysAgo = new Date(startOfToday.getTime() - 13 * 24 * 60 * 60 * 1000);

  // SQLite has no easy "sum with where" grouping in one query for multiple
  // windows; run small aggregate queries (indexed, fast at this scale).
  const agg = (gte: Date) =>
    db.usageEvent
      .aggregate({
        where: { userId, createdAt: { gte } },
        _count: { _all: true },
        _sum: { tokensIn: true, tokensOut: true },
      })
      .catch(() => null);

  const [todayAgg, monthAgg, allAgg] = await Promise.all([
    agg(startOfToday),
    agg(monthAgo),
    db.usageEvent
      .aggregate({
        where: { userId },
        _count: { _all: true },
        _sum: { tokensIn: true, tokensOut: true },
      })
      .catch(() => null),
  ]);

  const bucketFrom = (a: { _count?: { _all?: number }; _sum?: { tokensIn: number | null; tokensOut: number | null } } | null) => {
    const b = emptyBucket();
    if (!a) return b;
    b.tokensIn = a._sum?.tokensIn ?? 0;
    b.tokensOut = a._sum?.tokensOut ?? 0;
    b.tokens = b.tokensIn + b.tokensOut;
    return b; // messages/toolCalls filled separately
  };

  const today = bucketFrom(todayAgg);
  const month = bucketFrom(monthAgg);
  const allTime = bucketFrom(allAgg);

  // counts by kind for each window
  const kindCount = async (gte: Date | null) => {
    const rows = await db.usageEvent.groupBy({
      by: ['kind'],
      where: gte ? { userId, createdAt: { gte } } : { userId },
      _count: { _all: true },
    }).catch(() => [] as { kind: string; _count: { _all: number } }[]);
    const out = { message: 0, tool: 0 };
    for (const r of rows) {
      if (r.kind === 'message') out.message = r._count._all;
      if (r.kind === 'tool') out.tool = r._count._all;
    }
    return out;
  };

  const [cToday, cMonth, cAll] = await Promise.all([kindCount(startOfToday), kindCount(monthAgo), kindCount(null)]);
  today.messages = cToday.message;
  today.toolCalls = cToday.tool;
  month.messages = cMonth.message;
  month.toolCalls = cMonth.tool;
  allTime.messages = cAll.message;
  allTime.toolCalls = cAll.tool;

  // last 14 days chart
  const dailyRows = await db.usageEvent
    .groupBy({
      by: ['kind'],
      where: { userId, createdAt: { gte: fourteenDaysAgo } },
      _count: { _all: true },
      _sum: { tokensIn: true, tokensOut: true },
    })
    .catch(() => []);
  // groupBy by kind only loses day granularity — fetch rows instead (small dataset)
  void dailyRows;
  const recentRows = await db.usageEvent.findMany({
    where: { userId, createdAt: { gte: fourteenDaysAgo } },
    select: { createdAt: true, kind: true, tokensIn: true, tokensOut: true },
  });
  const dailyMap = new Map<string, UsageDay>();
  for (let i = 13; i >= 0; i--) {
    const d = new Date(startOfToday.getTime() - i * 24 * 60 * 60 * 1000);
    dailyMap.set(dayKey(d), { date: dayKey(d), messages: 0, toolCalls: 0, tokens: 0 });
  }
  for (const r of recentRows) {
    const k = dayKey(r.createdAt);
    const bucket = dailyMap.get(k);
    if (!bucket) continue;
    if (r.kind === 'message') bucket.messages += 1;
    else bucket.toolCalls += 1;
    bucket.tokens += (r.tokensIn ?? 0) + (r.tokensOut ?? 0);
  }

  const topToolRows = await db.usageEvent
    .groupBy({
      by: ['tool'],
      where: { userId, kind: 'tool', createdAt: { gte: monthAgo } },
      _count: { _all: true },
    })
    .catch(() => [] as { tool: string | null; _count: { _all: number } }[]);
  const topTools: UsageToolStat[] = [];
  for (const r of topToolRows) {
    if (typeof r.tool === 'string' && r.tool) {
      topTools.push({ tool: r.tool, calls: r._count._all });
    }
  }
  topTools.sort((a, b) => b.calls - a.calls);
  topTools.length = Math.min(topTools.length, 8);

  const recent = await db.usageEvent.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    take: 30,
  });

  return {
    today,
    month,
    allTime,
    daily: Array.from(dailyMap.values()),
    topTools,
    recent: recent.map((r) => ({
      id: r.id,
      kind: r.kind,
      tool: r.tool,
      model: r.model,
      tokensIn: r.tokensIn,
      tokensOut: r.tokensOut,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

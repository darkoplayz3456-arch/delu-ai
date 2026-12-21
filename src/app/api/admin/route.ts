import { NextRequest, NextResponse } from 'next/server';
import { dbx } from '@/lib/security';
import { adminForbidden, ensureSuperAdmin, requireAdmin } from '@/lib/admin';

export const runtime = 'nodejs';

function startOfUtcDay(): Date {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

/** Every query degrades gracefully — a partial failure never 500s the panel. */
async function safe<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

/* GET /api/admin — super-admin overview: stats, users, security feed,
 * announcements. Awaiting ensureSuperAdmin() here guarantees the super-admin
 * account + welcome announcement exist by the first panel load. */
export async function GET(req: NextRequest) {
  await ensureSuperAdmin();

  const admin = await requireAdmin(req);
  if (!admin) return adminForbidden();

  const dayStart = startOfUtcDay();

  // ---- stats ----
  const tokensAgg = await safe(
    () =>
      dbx.usageEvent.aggregate({
        where: { createdAt: { gte: dayStart } },
        _sum: { tokensIn: true, tokensOut: true },
      }),
    null,
  );
  const stats = {
    users: await safe(() => dbx.user.count(), 0),
    admins: await safe(() => dbx.user.count({ where: { role: 'ADMIN' } }), 0),
    suspended: await safe(() => dbx.user.count({ where: { suspended: true } }), 0),
    conversations: await safe(() => dbx.conversation.count(), 0),
    messages: await safe(() => dbx.message.count(), 0),
    activeToday: await safe(() => dbx.user.count({ where: { lastSeenAt: { gte: dayStart } } }), 0),
    tokensToday: (tokensAgg?._sum.tokensIn ?? 0) + (tokensAgg?._sum.tokensOut ?? 0),
  };

  // ---- users (latest 100, newest first, with per-user counts) ----
  const userRows = await safe(
    () =>
      dbx.user.findMany({
        orderBy: { createdAt: 'desc' },
        take: 100,
        select: {
          id: true,
          email: true,
          name: true,
          plan: true,
          role: true,
          suspended: true,
          suspendedReason: true,
          warnedCount: true,
          createdAt: true,
          lastSeenAt: true,
        },
      }),
    [],
  );

  const messageCounts = await safe(
    () =>
      dbx.conversation.findMany({
        select: { userId: true, _count: { select: { messages: true } } },
      }),
    [],
  );
  const messagesByUser = new Map<string, number>();
  for (const c of messageCounts) {
    if (!c.userId) continue;
    messagesByUser.set(c.userId, (messagesByUser.get(c.userId) ?? 0) + c._count.messages);
  }

  const usageRows = await safe(
    () =>
      dbx.usageEvent.groupBy({
        by: ['userId'],
        where: { createdAt: { gte: dayStart } },
        _sum: { tokensIn: true, tokensOut: true },
      }),
    [],
  );
  const tokensByUser = new Map<string, number>();
  for (const u of usageRows) {
    tokensByUser.set(u.userId, (u._sum.tokensIn ?? 0) + (u._sum.tokensOut ?? 0));
  }

  const users = userRows.map((u) => ({
    id: u.id,
    email: u.email,
    name: u.name,
    plan: u.plan,
    role: u.role,
    suspended: u.suspended,
    suspendedReason: u.suspendedReason,
    warnedCount: u.warnedCount,
    createdAt: u.createdAt.toISOString(),
    lastSeenAt: u.lastSeenAt ? u.lastSeenAt.toISOString() : null,
    messages: messagesByUser.get(u.id) ?? 0,
    tokensToday: tokensByUser.get(u.id) ?? 0,
  }));

  // ---- security feed (jailbreak + abuse) ----
  const jailbreakRows = await safe(
    () =>
      dbx.securityEvent.findMany({
        where: { kind: { in: ['jailbreak', 'abuse'] } },
        orderBy: { createdAt: 'desc' },
        take: 50,
        include: { user: { select: { email: true } } },
      }),
    [],
  );
  const jailbreaks = jailbreakRows.map((e) => ({
    id: e.id,
    kind: e.kind,
    detail: e.detail,
    excerpt: e.excerpt,
    createdAt: e.createdAt.toISOString(),
    userEmail: e.user?.email ?? null,
  }));

  // ---- announcements (all, newest first) ----
  const announcementRows = await safe(
    () => dbx.announcement.findMany({ orderBy: { createdAt: 'desc' } }),
    [],
  );
  const announcements = announcementRows.map((a) => ({
    id: a.id,
    title: a.title,
    body: a.body,
    level: a.level,
    active: a.active,
    createdAt: a.createdAt.toISOString(),
  }));

  return NextResponse.json({
    me: {
      id: admin.id,
      email: admin.email,
      name: admin.name,
      plan: admin.plan,
      role: admin.role,
    },
    stats,
    users,
    jailbreaks,
    announcements,
  });
}

import { db } from './db';

/**
 * PROJECT CONTINUITY — the agent's bridge across VM/sandbox recycles.
 *
 * When the Daytona pool recycles a user's sandbox (idle TTL, cap eviction,
 * unhealthy state), the workspace FILES are restored from durable storage on
 * the next assignment — but the agent previously had zero knowledge that
 * anything happened: installed packages, running dev servers and build state
 * silently vanished, and the "why" behind the files (what was being built in
 * previous chats) was lost with the machine.
 *
 * This module closes that gap with two primitives:
 *
 *  1. RECYCLE NOTICE — vm-recycler records a per-user notice the moment a
 *     sandbox the user was working in is destroyed. The next agent run
 *     consumes it (read-and-delete) and the system prompt grows a RECYCLE
 *     RECOVERY section: what happened, what survived, what to re-verify.
 *
 *  2. WORKSPACE RECAP — a deterministic (no LLM call, no latency) summary of
 *     the user's recent conversations + workspace file inventory + installed
 *     packages, injected when the VM was recycled OR when a brand-new
 *     conversation starts. The agent "reads the room" and continues building
 *     instead of asking the user to re-explain their project.
 *
 * Everything is best-effort: any DB hiccup degrades to "no continuity data",
 * never to a failed chat.
 */

export interface RecycleNotice {
  /** ISO timestamp of when the recycle happened. */
  at: string;
  /** Human-readable reason from the recycler (idle TTL, cap evict, ...). */
  detail: string;
}

export interface ContinuityContext {
  recycled: RecycleNotice | null;
  recap: string | null;
}

const NOTICE_PREFIX = 'vm_recycle_notice:';

/** Called by the recycler — fire-and-forget safe, never throws. */
export async function recordRecycleForUser(userId: string, detail: string): Promise<void> {
  try {
    const key = NOTICE_PREFIX + userId;
    const value = JSON.stringify({ at: new Date().toISOString(), detail: detail.slice(0, 200) });
    await db.appSetting.upsert({
      where: { key },
      create: { key, value },
      update: { value },
    });
  } catch {
    /* continuity is an optimization — never break the recycle path */
  }
}

/** Read-and-delete: the notice is injected into exactly one agent run. */
export async function consumeRecycleNotice(userId: string): Promise<RecycleNotice | null> {
  try {
    const key = NOTICE_PREFIX + userId;
    const row = await db.appSetting.findUnique({ where: { key } }).catch(() => null);
    if (!row) return null;
    await db.appSetting.delete({ where: { key } }).catch(() => {});
    try {
      const parsed = JSON.parse(row.value) as { at?: string; detail?: string };
      return { at: parsed.at ?? new Date().toISOString(), detail: parsed.detail ?? '' };
    } catch {
      return { at: new Date().toISOString(), detail: '' };
    }
  } catch {
    return null;
  }
}

/** The agent runs in one turn per message; a small helper keeps it explicit. */
export function peekRecycleNotice(userId: string): Promise<RecycleNotice | null> {
  return consumeRecycleNotice(userId);
}

// ---------------------------------------------------------------------------
// Deterministic recap builder — no model call, ~50ms, capped output.
// ---------------------------------------------------------------------------

const RECAP_CONVERSATIONS = 6;
const RECAP_MSGS_PER_CONV = 8;
const MAX_RECAP_CHARS = 6_200;

interface RecapMessageRow {
  role: string;
  content: string;
  toolCalls: string | null;
  createdAt: Date;
}

function clean(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function toolNamesFrom(toolCallsJson: string | null): string[] {
  if (!toolCallsJson) return [];
  try {
    const parsed = JSON.parse(toolCallsJson) as Array<{ name?: string }>;
    return parsed
      .map((t) => (typeof t?.name === 'string' ? t.name : ''))
      .filter(Boolean)
      .slice(0, 12);
  } catch {
    return [];
  }
}

function relTime(iso: string): string {
  const diff = Date.now() - Date.parse(iso);
  if (!Number.isFinite(diff)) return iso;
  const mins = Math.round(diff / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return `${days}d ago`;
}

/**
 * Builds a compact, factual summary of what the user has been building:
 * recent conversations (goal + outcome + tools used), the workspace file
 * inventory (most-recently-touched first) and installed packages. Deterministic
 * so it costs zero latency and zero tokens beyond its own size.
 */
export async function buildWorkspaceRecap(
  userId: string,
  opts: { excludeConversationId?: string } = {},
): Promise<string | null> {
  try {
    const convs = await db.conversation.findMany({
      where: {
        userId,
        ...(opts.excludeConversationId ? { id: { not: opts.excludeConversationId } } : {}),
      },
      orderBy: { updatedAt: 'desc' },
      take: RECAP_CONVERSATIONS,
      select: { id: true, title: true, updatedAt: true },
    });
    if (!convs.length) return null;

    const parts: string[] = [];

    // 1) Recent conversations — what was asked and what the agent did.
    const convLines: string[] = [];
    for (const conv of convs) {
      const msgs = await db.message.findMany({
        where: { conversationId: conv.id },
        orderBy: { createdAt: 'desc' },
        take: RECAP_MSGS_PER_CONV,
        select: { role: true, content: true, toolCalls: true, createdAt: true },
      });
      const rows = [...msgs].reverse() as RecapMessageRow[];
      const lastUser = [...rows].reverse().find((m) => m.role === 'user' && m.content.trim());
      const lastAssistant = [...rows].reverse().find((m) => m.role === 'assistant' && m.content.trim());
      const tools = [...new Set(rows.flatMap((m) => toolNamesFrom(m.toolCalls)))].slice(0, 8);
      if (!lastUser && !lastAssistant) continue;
      const bits: string[] = [];
      if (lastUser) bits.push(`asked: "${clean(lastUser.content, 220)}"`);
      if (lastAssistant) bits.push(`outcome: ${clean(lastAssistant.content, 340)}`);
      if (tools.length) bits.push(`tools: ${tools.join(', ')}`);
      convLines.push(`- "${clean(conv.title, 80)}" (${relTime(conv.updatedAt.toISOString())}) — ${bits.join('; ')}`);
    }
    if (convLines.length) {
      parts.push(
        `RECENT SESSIONS (newest first):\n${convLines.join('\n')}`,
      );
    }

    // 2) Workspace inventory — the file state the agent is walking back into.
    try {
      const [fileCount, recentFiles] = await Promise.all([
        db.vmFile.count({ where: { userId, isDir: false } }),
        db.vmFile.findMany({
          where: { userId, isDir: false },
          orderBy: { updatedAt: 'desc' },
          take: 18,
          select: { path: true, size: true, updatedAt: true },
        }),
      ]);
      if (fileCount > 0) {
        const lines = recentFiles.map(
          (f) => `- ${f.path} (${f.size}B, ${relTime(f.updatedAt.toISOString())})`,
        );
        parts.push(
          `WORKSPACE (${fileCount} restored file${fileCount === 1 ? '' : 's'} — most recent first):\n${lines.join('\n')}${fileCount > recentFiles.length ? `\n- …and ${fileCount - recentFiles.length} more` : ''}`,
        );
      }
    } catch {
      /* workspace inventory is optional */
    }

    // 3) Installed packages — what the recycle wiped from the VM.
    try {
      const vmState = await db.vmState.findUnique({ where: { userId }, select: { pkgsJson: true } });
      if (vmState?.pkgsJson) {
        const pkgs = JSON.parse(vmState.pkgsJson) as Record<string, string[]>;
        const groups = Object.entries(pkgs)
          .filter(([, list]) => Array.isArray(list) && list.length)
          .map(([mgr, list]) => `${mgr}: ${list.slice(0, 14).join(', ')}${list.length > 14 ? ` (+${list.length - 14} more)` : ''}`);
        if (groups.length) parts.push(`PACKAGES PREVIOUSLY INSTALLED IN THE OLD VM (now GONE and must be reinstalled if needed):\n${groups.join('\n')}`);
      }
    } catch {
      /* package inventory is optional */
    }

    const body = parts.join('\n\n');
    if (!body.trim()) return null;
    return body.length > MAX_RECAP_CHARS ? `${body.slice(0, MAX_RECAP_CHARS)}…` : body;
  } catch {
    return null;
  }
}

/**
 * Single entry point for the agent run: consumes a pending recycle notice and
 * (when the VM was recycled OR this is a brand-new conversation) builds the
 * workspace recap so the agent understands the project and keeps building.
 */
export async function loadContinuityContext(opts: {
  userId?: string;
  hasHistory: boolean;
  excludeConversationId?: string;
}): Promise<ContinuityContext> {
  if (!opts.userId) return { recycled: null, recap: null };
  const recycled = await consumeRecycleNotice(opts.userId);
  const needRecap = Boolean(recycled) || !opts.hasHistory;
  const recap = needRecap ? await buildWorkspaceRecap(opts.userId, { excludeConversationId: opts.excludeConversationId }) : null;
  return { recycled, recap };
}

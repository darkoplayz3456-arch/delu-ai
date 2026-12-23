"use client";

/**
 * AdminDialog — the super-admin command center.
 * Tabs: Overview (animated count-up stats), Users (search / warn / suspend /
 * set plan), Announcements (compose + deactivate), Security (filterable event
 * feed). All data comes from the /api/admin endpoints (403 for non-admins).
 *
 * framer-motion rule: the dialog content lives in a Radix portal, so every
 * animated element is self-driven (own initial/animate + computed delay).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  BadgeCheck,
  Ban,
  Check,
  Copy,
  Hourglass,
  Loader2,
  Megaphone,
  MessageSquare,
  MessagesSquare,
  Search,
  SendHorizontal,
  ShieldAlert,
  ShieldCheck,
  Siren,
  Trash2,
  TriangleAlert,
  UserRound,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { AnimatedNumber, EASE, LiveDot, selfReveal, springPop, springSnappy } from "@/lib/motion";
import { authHeaders } from "@/lib/auth-token";
import { cn } from "@/lib/utils";

// ---------------------------------------------------------------------------
// Types (mirror the /api/admin contracts — do not reshape the payloads)
// ---------------------------------------------------------------------------

interface AdminStats {
  users: number;
  admins: number;
  suspended: number;
  conversations: number;
  messages: number;
  tokensToday: number;
  activeToday: number;
}

interface AdminUser {
  id: string;
  email: string;
  name: string | null;
  plan: string;
  role: string;
  suspended: boolean;
  suspendedReason: string | null;
  warnedCount: number;
  createdAt: string;
  lastSeenAt: string | null;
  messages: number;
  tokensToday: number;
}

interface AdminEvent {
  id: string;
  kind: string;
  detail: string;
  excerpt: string | null;
  userEmail: string | null;
  ipHash: string | null;
  createdAt: string;
}

interface AdminAnnouncement {
  id: string;
  title: string;
  body: string;
  level: "info" | "warning" | "critical";
  active: boolean;
  createdAt: string;
}

interface AdminData {
  me: { id: string; email: string; name: string | null; plan: string; role: string };
  stats: AdminStats;
  users: AdminUser[];
  jailbreaks: { id: string; kind: string; detail: string; excerpt: string | null; userEmail: string | null; createdAt: string }[];
  announcements: AdminAnnouncement[];
}

// Shared palette (same design language as Settings/Docs)
const TEXT = "text-[var(--foreground)]";
const TEXT_SECONDARY = "text-[var(--muted-foreground)]";
const TEXT_MUTED = "text-[var(--faint)]";
const CARD = "border border-[var(--border)] bg-[var(--accent)]";

const PLAN_PILL: Record<string, string> = {
  FREE: "border-[var(--ring)] bg-[var(--border)] text-[var(--muted-foreground)]",
  PRO: "border-[var(--brand)]/40 bg-[var(--brand)]/15 text-[var(--brand)]",
  MAX: "border-emerald-500/40 bg-emerald-500/15 text-emerald-400",
};

const KIND_PILL: Record<string, { label: string; cls: string }> = {
  jailbreak: { label: "Jailbreak", cls: "border-red-500/40 bg-red-500/10 text-red-400" },
  rate_limit: { label: "Rate limit", cls: "border-amber-500/40 bg-amber-500/10 text-amber-400" },
  auth_fail: { label: "Auth fail", cls: "border-orange-500/40 bg-orange-500/10 text-orange-400" },
  abuse: { label: "Abuse", cls: "border-fuchsia-500/40 bg-fuchsia-500/10 text-fuchsia-400" },
  admin_action: { label: "Admin", cls: "border-sky-500/40 bg-sky-500/10 text-sky-400" },
};

/** Announcement level pill — info / warning / critical (no kind confusion). */
function LevelPill({ level }: { level: "info" | "warning" | "critical" }) {
  const meta = {
    info: { label: "Info", cls: "border-[var(--ring)] bg-[var(--border)] text-[var(--muted-foreground)]" },
    warning: { label: "Warning", cls: "border-amber-500/40 bg-amber-500/10 text-amber-400" },
    critical: { label: "Critical", cls: "border-red-500/40 bg-red-500/10 text-red-400" },
  }[level];
  return (
    <span className={cn("inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold", meta.cls)}>
      {meta.label}
    </span>
  );
}

const EVENT_KINDS = ["jailbreak", "rate_limit", "auth_fail", "abuse", "admin_action"] as const;

function timeAgo(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const diff = Math.max(0, Date.now() - then);
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return Math.round(n).toLocaleString();
}

// ---------------------------------------------------------------------------
// Small self-animated building blocks (portal-safe)
// ---------------------------------------------------------------------------

function StatCard({
  icon: Icon,
  label,
  value,
  format,
  delay,
  accent,
}: {
  icon: typeof Users;
  label: string;
  value: number;
  format?: (n: number) => string;
  delay: number;
  accent?: string;
}) {
  return (
    <motion.div
      {...selfReveal(delay, 14)}
      whileHover={{ y: -3, transition: springSnappy }}
      className={cn("rounded-2xl p-3.5", CARD)}
    >
      <p className={cn("flex items-center gap-1.5 text-[11px] font-medium", TEXT_MUTED)}>
        <Icon className={cn("size-3.5", accent ?? TEXT_SECONDARY)} aria-hidden />
        {label}
      </p>
      <p className={cn("mt-1.5 font-mono text-2xl font-semibold tabular-nums", TEXT)}>
        <AnimatedNumber value={value} format={format} />
      </p>
    </motion.div>
  );
}

function PlanPill({ plan }: { plan: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide",
        PLAN_PILL[plan] ?? PLAN_PILL.FREE,
      )}
    >
      {plan}
    </span>
  );
}

function KindPill({ kind }: { kind: string }) {
  const meta = KIND_PILL[kind] ?? { label: kind, cls: "border-[var(--ring)] bg-[var(--border)] text-[var(--muted-foreground)]" };
  return (
    <span className={cn("inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold", meta.cls)}>
      {meta.label}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Per-user action dialogs (warn / suspend) — nested Radix dialogs
// ---------------------------------------------------------------------------

function WarnUserDialog({
  user,
  onClose,
  onDone,
}: {
  user: AdminUser | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (user) setMessage("");
  }, [user]);

  const submit = async () => {
    if (!user || !message.trim()) {
      toast.error("Write a warning message first");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/admin/warn", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ userId: user.id, message: message.trim() }),
      });
      const data = (await res.json().catch(() => null)) as { warning?: unknown; error?: string } | null;
      if (!res.ok || !data?.warning) throw new Error(data?.error ?? "Could not send the warning");
      toast.success(`Warning sent to ${user.name || user.email}`);
      onDone();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not send the warning");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={!!user} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="rounded-2xl border-[var(--border)] bg-[var(--muted)] text-[var(--foreground)] sm:max-w-md">
        <DialogHeader>
          <DialogTitle className={cn("flex items-center gap-2", TEXT)}>
            <TriangleAlert className="size-4 text-amber-400" aria-hidden />
            Warn {user?.name || user?.email}
          </DialogTitle>
          <DialogDescription className={TEXT_MUTED}>
            The user sees this as a toast on their next load, and it is recorded on their account.
          </DialogDescription>
        </DialogHeader>
        <Textarea
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="e.g. Repeated jailbreak attempts — this is a final notice."
          aria-label="Warning message"
          maxLength={1000}
          className="min-h-24 resize-none border-[var(--border)] bg-[var(--accent)] text-[13px] text-[var(--foreground)] placeholder:text-[var(--faint)] focus-visible:border-[var(--ring)]"
        />
        <DialogFooter>
          <Button variant="outline" onClick={onClose} className="rounded-full border-[var(--border)] bg-transparent text-[var(--foreground)] hover:bg-[var(--accent)]">
            Cancel
          </Button>
          <Button onClick={() => void submit()} disabled={busy || !message.trim()} className="gap-1.5 rounded-full">
            {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <SendHorizontal className="size-4" aria-hidden />}
            Send warning
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SuspendUserDialog({
  user,
  onClose,
  onDone,
}: {
  user: (AdminUser & { next: boolean }) | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (user) setReason("");
  }, [user]);

  const submit = async () => {
    if (!user) return;
    if (user.next && !reason.trim()) {
      toast.error("Give a reason for the suspension");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/admin/suspend", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({
          userId: user.id,
          suspended: user.next,
          ...(user.next ? { reason: reason.trim() } : {}),
        }),
      });
      const data = (await res.json().catch(() => null)) as { user?: AdminUser; error?: string } | null;
      if (!res.ok || !data?.user) throw new Error(data?.error ?? "Could not update the user");
      toast.success(user.next ? `${user.name || user.email} suspended` : `${user.name || user.email} unsuspended`);
      onDone();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update the user");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={!!user} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="rounded-2xl border-[var(--border)] bg-[var(--muted)] text-[var(--foreground)] sm:max-w-md">
        <DialogHeader>
          <DialogTitle className={cn("flex items-center gap-2", TEXT)}>
            <Ban className={cn("size-4", user?.next ? "text-red-400" : "text-emerald-400")} aria-hidden />
            {user?.next ? "Suspend" : "Unsuspend"} {user?.name || user?.email}
          </DialogTitle>
          <DialogDescription className={TEXT_MUTED}>
            {user?.next
              ? "The user is locked out immediately and sees a suspension screen with your reason."
              : "The user regains access right away and their workspace is untouched."}
          </DialogDescription>
        </DialogHeader>
        {user?.next && (
          <Input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Reason shown to the user (required)"
            aria-label="Suspension reason"
            maxLength={300}
            className="h-10 border-[var(--border)] bg-[var(--accent)] text-[13px] text-[var(--foreground)] placeholder:text-[var(--faint)] focus-visible:border-[var(--ring)]"
          />
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} className="rounded-full border-[var(--border)] bg-transparent text-[var(--foreground)] hover:bg-[var(--accent)]">
            Cancel
          </Button>
          <Button
            onClick={() => void submit()}
            disabled={busy}
            className={cn("gap-1.5 rounded-full", !user?.next && "bg-emerald-600 text-white hover:bg-emerald-500")}
          >
            {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Ban className="size-4" aria-hidden />}
            {user?.next ? "Suspend account" : "Unsuspend account"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Users tab
// ---------------------------------------------------------------------------

function UsersTab({
  users,
  loading,
  onChanged,
}: {
  users: AdminUser[];
  loading: boolean;
  onChanged: () => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<AdminUser[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [warnTarget, setWarnTarget] = useState<AdminUser | null>(null);
  const [suspendTarget, setSuspendTarget] = useState<(AdminUser & { next: boolean }) | null>(null);
  const [planBusyId, setPlanBusyId] = useState<string | null>(null);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Server-backed search (GET /api/admin/users?q=), debounced.
  useEffect(() => {
    if (debounce.current) clearTimeout(debounce.current);
    const q = query.trim();
    if (!q) {
      setResults(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    debounce.current = setTimeout(() => {
      void (async () => {
        try {
          const res = await fetch(`/api/admin/users?q=${encodeURIComponent(q)}`, {
            cache: "no-store",
            headers: authHeaders(),
          });
          if (!res.ok) throw new Error("Search failed");
          const data = (await res.json()) as { users?: AdminUser[] };
          setResults(Array.isArray(data.users) ? data.users : []);
        } catch {
          toast.error("User search failed");
          setResults([]);
        } finally {
          setSearching(false);
        }
      })();
    }, 280);
    return () => {
      if (debounce.current) clearTimeout(debounce.current);
    };
  }, [query]);

  const setPlan = async (user: AdminUser, plan: "FREE" | "PRO" | "MAX") => {
    setPlanBusyId(user.id);
    try {
      const res = await fetch("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ userId: user.id, plan }),
      });
      const data = (await res.json().catch(() => null)) as { user?: AdminUser; error?: string } | null;
      if (!res.ok || !data?.user) throw new Error(data?.error ?? "Could not set the plan");
      toast.success(`${user.name || user.email} → ${plan}`);
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not set the plan");
    } finally {
      setPlanBusyId(null);
    }
  };

  const list = results ?? users;

  return (
    <div className="space-y-3">
      <WarnUserDialog user={warnTarget} onClose={() => setWarnTarget(null)} onDone={onChanged} />
      <SuspendUserDialog user={suspendTarget} onClose={() => setSuspendTarget(null)} onDone={onChanged} />

      <motion.div {...selfReveal(0.05, 8)} className="relative">
        <Search className={cn("pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2", TEXT_MUTED)} aria-hidden />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search users by name or email…"
          aria-label="Search users"
          className="h-10 rounded-xl border-[var(--border)] bg-[var(--accent)] pl-9 text-[13px] text-[var(--foreground)] placeholder:text-[var(--faint)] focus-visible:border-[var(--ring)]"
        />
        {searching && (
          <Loader2 className="absolute right-3 top-1/2 size-4 -translate-y-1/2 animate-spin text-[var(--muted-foreground)]" aria-hidden />
        )}
      </motion.div>

      {loading ? (
        <div className="space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-14 w-full rounded-xl bg-[var(--border)]" />
          ))}
        </div>
      ) : list.length === 0 ? (
        <motion.p {...selfReveal(0.1, 6)} className={cn("rounded-xl px-3 py-8 text-center text-xs", CARD, TEXT_MUTED)}>
          {query ? `No users match “${query}”.` : "No users yet."}
        </motion.p>
      ) : (
        <div className="space-y-1.5">
          <AnimatePresence initial={false}>
            {list.map((u, i) => (
              <motion.div
                key={u.id}
                layout
                {...selfReveal(Math.min(i * 0.035, 0.3), 10)}
                exit={{ opacity: 0, x: -16, transition: { duration: 0.2, ease: EASE } }}
                whileHover={{ y: -1, transition: springSnappy }}
                className={cn("flex flex-col gap-2 rounded-xl p-2.5 sm:flex-row sm:items-center", CARD)}
              >
                {/* identity */}
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-full border border-[var(--ring)] bg-[var(--border)] text-xs font-semibold", TEXT)} aria-hidden>
                    {(u.name || u.email).charAt(0).toUpperCase()}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={cn("flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[13px] font-medium", TEXT)}>
                      <span className="max-w-[16rem] truncate">{u.name || u.email.split("@")[0]}</span>
                      {u.role === "ADMIN" && (
                        <span className="inline-flex items-center gap-0.5 rounded-full border border-sky-500/40 bg-sky-500/10 px-1.5 text-[9px] font-semibold uppercase text-sky-400">
                          <ShieldCheck className="size-2.5" aria-hidden />
                          Admin
                        </span>
                      )}
                      {u.suspended && (
                        <span className="inline-flex items-center gap-0.5 rounded-full border border-red-500/40 bg-red-500/10 px-1.5 text-[9px] font-semibold uppercase text-red-400">
                          <Ban className="size-2.5" aria-hidden />
                          Suspended
                        </span>
                      )}
                      {u.warnedCount > 0 && (
                        <span className="inline-flex items-center gap-0.5 rounded-full border border-amber-500/40 bg-amber-500/10 px-1.5 text-[9px] font-semibold uppercase text-amber-400">
                          <TriangleAlert className="size-2.5" aria-hidden />
                          {u.warnedCount} warned
                        </span>
                      )}
                    </span>
                    <span className={cn("block truncate text-[11px]", TEXT_MUTED)}>
                      {u.email} · {u.messages} msgs · {fmtTokens(u.tokensToday)} tok today
                      {u.lastSeenAt ? ` · seen ${timeAgo(u.lastSeenAt)}` : " · never seen"}
                    </span>
                  </span>
                </div>

                {/* plan + actions */}
                <div className="flex shrink-0 items-center gap-1.5 self-start sm:self-center">
                  <PlanPill plan={u.plan} />
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 rounded-full border-[var(--border)] bg-transparent px-2.5 text-[11px] text-[var(--muted-foreground)] hover:bg-[var(--border)] hover:text-[var(--foreground)]"
                        aria-label={`Manage ${u.name || u.email}`}
                      >
                        Manage
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-52 rounded-xl border-[var(--border)] bg-[var(--accent)] text-[var(--foreground)]">
                      <DropdownMenuLabel className={cn("text-[10px] uppercase tracking-wide", TEXT_MUTED)}>
                        {u.name || u.email}
                      </DropdownMenuLabel>
                      <DropdownMenuItem onClick={() => setWarnTarget(u)} className="gap-2 rounded-lg focus:bg-[var(--accent)] focus:text-[var(--foreground)]">
                        <TriangleAlert className="size-3.5 text-amber-400" aria-hidden />
                        Warn…
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onClick={() => setSuspendTarget({ ...u, next: !u.suspended })}
                        className="gap-2 rounded-lg focus:bg-[var(--accent)] focus:text-[var(--foreground)]"
                      >
                        {u.suspended ? (
                          <>
                            <BadgeCheck className="size-3.5 text-emerald-400" aria-hidden />
                            Unsuspend
                          </>
                        ) : (
                          <>
                            <Ban className="size-3.5 text-red-400" aria-hidden />
                            Suspend…
                          </>
                        )}
                      </DropdownMenuItem>
                      <DropdownMenuSeparator className="bg-[var(--border)]" />
                      <DropdownMenuLabel className={cn("text-[10px] uppercase tracking-wide", TEXT_MUTED)}>
                        Set plan
                      </DropdownMenuLabel>
                      {(["FREE", "PRO", "MAX"] as const).map((p) => (
                        <DropdownMenuItem
                          key={p}
                          disabled={planBusyId === u.id}
                          onClick={() => void setPlan(u, p)}
                          className="gap-2 rounded-lg focus:bg-[var(--accent)] focus:text-[var(--foreground)]"
                        >
                          {planBusyId === u.id ? (
                            <Loader2 className="size-3.5 animate-spin" aria-hidden />
                          ) : (
                            <span className="size-3.5" aria-hidden />
                          )}
                          {p}
                          {u.plan === p && <Check className="ml-auto size-3.5 text-emerald-400" aria-hidden />}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Announcements tab
// ---------------------------------------------------------------------------

function AnnouncementsTab({
  announcements,
  onChanged,
}: {
  announcements: AdminAnnouncement[];
  onChanged: () => void;
}) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [level, setLevel] = useState<"info" | "warning" | "critical">("info");
  const [busy, setBusy] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const publish = async () => {
    if (!title.trim() || !body.trim()) {
      toast.error("Title and body are both required");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/admin/announce", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ title: title.trim(), body: body.trim(), level }),
      });
      const data = (await res.json().catch(() => null)) as { announcement?: AdminAnnouncement; error?: string } | null;
      if (!res.ok || !data?.announcement) throw new Error(data?.error ?? "Could not publish the announcement");
      toast.success("Announcement published — every user sees it on their next load");
      setTitle("");
      setBody("");
      setLevel("info");
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not publish the announcement");
    } finally {
      setBusy(false);
    }
  };

  const deactivate = async (a: AdminAnnouncement) => {
    setRemovingId(a.id);
    try {
      const res = await fetch("/api/admin/announce", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ deleteId: a.id }),
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !data?.ok) throw new Error(data?.error ?? "Could not remove the announcement");
      toast.success(`“${a.title}” deactivated`);
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not remove the announcement");
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Compose */}
      <motion.div {...selfReveal(0.05, 10)} className={cn("space-y-2.5 rounded-2xl p-3.5", CARD)}>
        <div className="flex items-center gap-2">
          <Megaphone className={cn("size-4", TEXT_SECONDARY)} aria-hidden />
          <p className={cn("text-[13px] font-semibold", TEXT)}>Compose an announcement</p>
        </div>
        <Input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Title — e.g. Scheduled maintenance tonight"
          aria-label="Announcement title"
          maxLength={120}
          className="h-9 rounded-xl border-[var(--border)] bg-[var(--muted)] text-[13px] text-[var(--foreground)] placeholder:text-[var(--faint)] focus-visible:border-[var(--ring)]"
        />
        <Textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Body — what should every user know? (max 2000 chars)"
          aria-label="Announcement body"
          maxLength={2000}
          className="min-h-20 resize-none rounded-xl border-[var(--border)] bg-[var(--muted)] text-[13px] text-[var(--foreground)] placeholder:text-[var(--faint)] focus-visible:border-[var(--ring)]"
        />
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex gap-1" role="radiogroup" aria-label="Announcement level">
            {(["info", "warning", "critical"] as const).map((lv) => (
              <motion.button
                key={lv}
                type="button"
                role="radio"
                aria-checked={level === lv}
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.94 }}
                transition={springSnappy}
                onClick={() => setLevel(lv)}
                className={cn(
                  "h-7 rounded-full border px-2.5 text-[11px] font-medium capitalize outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  level === lv
                    ? lv === "info"
                      ? "border-[var(--ring)] bg-[var(--border)] text-[var(--foreground)]"
                      : lv === "warning"
                        ? "border-amber-500/50 bg-amber-500/15 text-amber-400"
                        : "border-red-500/50 bg-red-500/15 text-red-400"
                    : "border-[var(--border)] bg-transparent text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
                )}
              >
                {lv}
              </motion.button>
            ))}
          </div>
          <motion.div whileHover={{ scale: 1.02 }} whileTap={{ scale: 0.96 }} transition={springSnappy} className="ml-auto">
            <Button onClick={() => void publish()} disabled={busy || !title.trim() || !body.trim()} className="h-8 gap-1.5 rounded-full text-[12px]">
              {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <SendHorizontal className="size-3.5" aria-hidden />}
              Publish
            </Button>
          </motion.div>
        </div>
      </motion.div>

      {/* List */}
      {announcements.length === 0 ? (
        <motion.p {...selfReveal(0.15, 6)} className={cn("rounded-xl px-3 py-8 text-center text-xs", CARD, TEXT_MUTED)}>
          No announcements yet — the first one you publish appears above every user&apos;s chat.
        </motion.p>
      ) : (
        <div className="space-y-1.5">
          <AnimatePresence initial={false}>
            {announcements.map((a, i) => (
              <motion.div
                key={a.id}
                layout
                {...selfReveal(0.1 + Math.min(i * 0.04, 0.25), 10)}
                exit={{ opacity: 0, x: -16, transition: { duration: 0.2, ease: EASE } }}
                className={cn("flex items-start gap-2.5 rounded-xl p-3", CARD)}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className={cn("text-[13px] font-semibold", TEXT)}>{a.title}</span>
                    <LevelPill level={a.level} />
                    {!a.active && (
                      <span className={cn("text-[10px] uppercase tracking-wide", TEXT_MUTED)}>inactive</span>
                    )}
                    <span className={cn("text-[10px]", TEXT_MUTED)}>{timeAgo(a.createdAt)}</span>
                  </div>
                  <p className={cn("mt-1 whitespace-pre-wrap break-words text-xs leading-relaxed", TEXT_SECONDARY)}>
                    {a.body}
                  </p>
                </div>
                <motion.div whileHover={{ scale: 1.08 }} whileTap={{ scale: 0.9 }} transition={springSnappy} className="shrink-0">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7 rounded-full text-[var(--muted-foreground)] hover:bg-[var(--border)] hover:text-red-400"
                    onClick={() => void deactivate(a)}
                    disabled={removingId === a.id}
                    aria-label={`Deactivate announcement: ${a.title}`}
                  >
                    {removingId === a.id ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Trash2 className="size-3.5" aria-hidden />}
                  </Button>
                </motion.div>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Security tab
// ---------------------------------------------------------------------------

function SecurityTab() {
  const [kind, setKind] = useState<string | null>(null);
  const [events, setEvents] = useState<AdminEvent[] | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (k: string | null) => {
    setLoading(true);
    try {
      const url = k ? `/api/admin/security?kind=${encodeURIComponent(k)}&limit=80` : "/api/admin/security?limit=80";
      const res = await fetch(url, { cache: "no-store", headers: authHeaders() });
      if (!res.ok) throw new Error("Could not load security events");
      const data = (await res.json()) as { events?: AdminEvent[] };
      setEvents(Array.isArray(data.events) ? data.events : []);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not load security events");
      setEvents([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(kind);
  }, [kind, load]);

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copyExcerpt = async (e: AdminEvent) => {
    try {
      await navigator.clipboard.writeText(e.excerpt || e.detail || "");
      setCopiedId(e.id);
      setTimeout(() => setCopiedId(null), 1400);
    } catch {
      toast.error("Could not copy");
    }
  };

  return (
    <div className="space-y-3">
      {/* kind filter chips */}
      <motion.div {...selfReveal(0.05, 8)} className="flex flex-wrap gap-1.5" role="group" aria-label="Filter security events by kind">
        <motion.button
          type="button"
          whileHover={{ scale: 1.05, y: -1 }}
          whileTap={{ scale: 0.95 }}
          transition={springSnappy}
          onClick={() => setKind(null)}
          aria-pressed={kind === null}
          className={cn(
            "h-7 rounded-full border px-2.5 text-[11px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
            kind === null ? "border-[var(--ring)] bg-[var(--border)] text-[var(--foreground)]" : "border-[var(--border)] bg-transparent text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
          )}
        >
          All
        </motion.button>
        {EVENT_KINDS.map((k) => (
          <motion.button
            key={k}
            type="button"
            whileHover={{ scale: 1.05, y: -1 }}
            whileTap={{ scale: 0.95 }}
            transition={springSnappy}
            onClick={() => setKind(k)}
            aria-pressed={kind === k}
            className={cn(
              "h-7 rounded-full border px-2.5 text-[11px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
              kind === k ? KIND_PILL[k].cls : "border-[var(--border)] bg-transparent text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
            )}
          >
            {KIND_PILL[k].label}
          </motion.button>
        ))}
      </motion.div>

      {loading ? (
        <div className="space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-16 w-full rounded-xl bg-[var(--border)]" />
          ))}
        </div>
      ) : (events ?? []).length === 0 ? (
        <motion.p {...selfReveal(0.1, 6)} className={cn("rounded-xl px-3 py-8 text-center text-xs", CARD, TEXT_MUTED)}>
          No security events recorded{kind ? ` for ${KIND_PILL[kind].label.toLowerCase()}` : ""} — a quiet deployment is a healthy deployment.
        </motion.p>
      ) : (
        <ScrollArea className="h-[52dvh] rounded-xl oc-scroll">
          <div className="space-y-1.5 pr-2">
            <AnimatePresence initial={false}>
              {events!.map((e, i) => (
                <motion.div
                  key={e.id}
                  layout
                  {...selfReveal(Math.min(i * 0.03, 0.3), 10)}
                  exit={{ opacity: 0, x: -12, transition: { duration: 0.18, ease: EASE } }}
                  className={cn("rounded-xl p-3", CARD)}
                >
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <KindPill kind={e.kind} />
                    <span className={cn("min-w-0 flex-1 truncate text-[12.5px] font-medium", TEXT)}>{e.detail}</span>
                    <span className={cn("shrink-0 text-[10px]", TEXT_MUTED)}>{timeAgo(e.createdAt)}</span>
                  </div>
                  {e.excerpt && (
                    <motion.button
                      type="button"
                      onClick={() => void copyExcerpt(e)}
                      whileHover={{ scale: 1.005 }}
                      className={cn(
                        "mt-1.5 flex w-full items-start gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--muted)] px-2 py-1.5 text-left font-mono text-[11px] leading-relaxed",
                        TEXT_SECONDARY,
                      )}
                      aria-label="Copy event excerpt"
                    >
                      <span className="min-w-0 flex-1 whitespace-pre-wrap break-words line-clamp-3">{e.excerpt}</span>
                      {copiedId === e.id ? (
                        <Check className="mt-0.5 size-3 shrink-0 text-emerald-400" aria-hidden />
                      ) : (
                        <Copy className="mt-0.5 size-3 shrink-0 opacity-60" aria-hidden />
                      )}
                    </motion.button>
                  )}
                  <p className={cn("mt-1.5 flex flex-wrap gap-x-2 text-[10px]", TEXT_MUTED)}>
                    {e.userEmail && <span className="truncate">{e.userEmail}</span>}
                    {e.ipHash && <span className="font-mono">ip·{e.ipHash.slice(0, 10)}</span>}
                  </p>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        </ScrollArea>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The dialog
// ---------------------------------------------------------------------------

export function AdminDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [data, setData] = useState<AdminData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState("overview");

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch("/api/admin", { cache: "no-store", headers: authHeaders() });
      if (res.status === 403) throw new Error("Super admin access required");
      if (!res.ok) throw new Error(`Could not load admin data (HTTP ${res.status})`);
      const payload = (await res.json()) as AdminData;
      setData(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load admin data");
    }
  }, []);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const stats = data?.stats;
  const statCards = useMemo(
    () =>
      stats
        ? [
            { icon: Users, label: "Users", value: stats.users, accent: "text-[var(--brand)]" },
            { icon: Activity, label: "Active today", value: stats.activeToday, accent: "text-emerald-400" },
            { icon: MessagesSquare, label: "Conversations", value: stats.conversations },
            { icon: MessageSquare, label: "Messages", value: stats.messages },
            { icon: Hourglass, label: "Tokens today", value: stats.tokensToday, format: fmtTokens, accent: "text-[var(--brand)]" },
            { icon: ShieldCheck, label: "Admins", value: stats.admins, accent: "text-sky-400" },
            { icon: Ban, label: "Suspended", value: stats.suspended, accent: "text-red-400" },
          ]
        : [],
    [stats],
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] gap-0 overflow-hidden rounded-2xl border-[var(--border)] bg-[var(--muted)] p-0 text-[var(--foreground)] sm:max-w-4xl">
        {open && (
          <div className="flex max-h-[92dvh] flex-col">
            {/* Header */}
            <motion.div
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, ease: EASE }}
              className="shrink-0 border-b border-[var(--border)] px-5 pb-3 pt-5"
            >
              <div className="flex items-center gap-2.5">
                <motion.span
                  initial={{ scale: 0.6, opacity: 0, rotate: -8 }}
                  animate={{ scale: 1, opacity: 1, rotate: 0 }}
                  transition={springPop}
                  className="flex size-9 items-center justify-center rounded-xl bg-gradient-to-br from-[var(--brand)] to-[var(--brand-deep)] shadow-sm"
                >
                  <ShieldCheck className="size-5 text-black" aria-hidden />
                </motion.span>
                <div className="min-w-0 flex-1">
                  <h2 className={cn("flex items-center gap-2 text-base font-semibold", TEXT)}>
                    Super Admin
                    <LiveDot tone={data ? "green" : "amber"} />
                  </h2>
                  <p className={cn("text-xs", TEXT_MUTED)}>
                    {data ? `PhysiX Cloud command center — signed in as ${data.me.name || data.me.email}` : "Loading the deployment overview…"}
                  </p>
                </div>
              </div>
            </motion.div>

            {/* Body */}
            <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col">
              <div className="shrink-0 border-b border-[var(--border)] px-3 pt-2">
                <TabsList className="h-9 w-full justify-start gap-0.5 overflow-x-auto rounded-none border-0 bg-transparent p-0 oc-scroll">
                  {[
                    { id: "overview", label: "Overview", icon: Activity },
                    { id: "users", label: "Users", icon: UserRound },
                    { id: "announcements", label: "Announcements", icon: Megaphone },
                    { id: "security", label: "Security", icon: Siren },
                  ].map(({ id, label, icon: Icon }) => (
                    <TabsTrigger
                      key={id}
                      value={id}
                      className="h-9 shrink-0 gap-1.5 rounded-none border-0 border-b-2 border-transparent bg-transparent px-3 text-[12.5px] font-medium text-[var(--muted-foreground)] shadow-none transition-colors hover:text-[var(--foreground)] data-[state=active]:border-[var(--brand)] data-[state=active]:bg-transparent data-[state=active]:text-[var(--foreground)] data-[state=active]:shadow-none"
                      aria-label={`${label} tab`}
                    >
                      <Icon className="size-3.5 shrink-0" aria-hidden />
                      <span className="whitespace-nowrap">{label}</span>
                    </TabsTrigger>
                  ))}
                </TabsList>
              </div>

              <div className="oc-scroll min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">
                {error ? (
                  <motion.div {...selfReveal(0.05, 8)} className="mx-auto mt-8 max-w-md rounded-2xl border border-red-500/40 bg-red-500/10 p-5 text-center">
                    <ShieldAlert className="mx-auto size-8 text-red-400" aria-hidden />
                    <p className="mt-2 text-sm font-semibold text-red-300">{error}</p>
                    <Button variant="outline" onClick={() => void load()} className="mt-3 rounded-full border-[var(--border)] bg-transparent text-[var(--foreground)] hover:bg-[var(--accent)]">
                      Try again
                    </Button>
                  </motion.div>
                ) : !data ? (
                  <div className="space-y-3" aria-label="Loading admin data">
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {Array.from({ length: 4 }).map((_, i) => (
                        <Skeleton key={i} className="h-20 rounded-2xl bg-[var(--border)]" />
                      ))}
                    </div>
                    <Skeleton className="h-40 rounded-2xl bg-[var(--border)]" />
                  </div>
                ) : (
                  <>
                    <TabsContent value="overview" className="mt-0 space-y-4">
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        {statCards.map((s, i) => (
                          <StatCard key={s.label} icon={s.icon} label={s.label} value={s.value} format={s.format} accent={s.accent} delay={i * 0.05} />
                        ))}
                      </div>
                      <motion.div {...selfReveal(0.35, 10)} className={cn("rounded-2xl p-3.5", CARD)}>
                        <p className={cn("text-[13px] font-semibold", TEXT)}>Recent jailbreak signals</p>
                        {data.jailbreaks.length === 0 ? (
                          <p className={cn("mt-1.5 text-xs", TEXT_MUTED)}>None recorded — the persona lock is holding.</p>
                        ) : (
                          <div className="mt-2 space-y-1.5">
                            {data.jailbreaks.slice(0, 4).map((j, i) => (
                              <motion.div
                                key={j.id}
                                {...selfReveal(0.4 + i * 0.05, 8)}
                                className="flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--muted)] px-2.5 py-1.5"
                              >
                                <KindPill kind={j.kind} />
                                <span className={cn("min-w-0 flex-1 truncate text-xs", TEXT_SECONDARY)}>{j.detail}</span>
                                <span className={cn("shrink-0 text-[10px]", TEXT_MUTED)}>{timeAgo(j.createdAt)}</span>
                              </motion.div>
                            ))}
                          </div>
                        )}
                        <p className={cn("mt-2.5 text-[11px]", TEXT_MUTED)}>
                          {stats?.users ?? 0} accounts, {stats?.conversations ?? 0} conversations and counting.
                        </p>
                      </motion.div>
                    </TabsContent>

                    <TabsContent value="users" className="mt-0">
                      <UsersTab users={data.users} loading={false} onChanged={() => void load()} />
                    </TabsContent>

                    <TabsContent value="announcements" className="mt-0">
                      <AnnouncementsTab announcements={data.announcements} onChanged={() => void load()} />
                    </TabsContent>

                    <TabsContent value="security" className="mt-0">
                      <SecurityTab />
                    </TabsContent>
                  </>
                )}
              </div>
            </Tabs>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default AdminDialog;

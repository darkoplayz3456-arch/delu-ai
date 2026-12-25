"use client";

import { useEffect } from "react";
import { motion } from "framer-motion";
import { Activity, Clock, Cpu, Gauge, MessageSquare, Terminal, Zap } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { AnimatedNumber, EASE, ProgressBar, springSoft } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { useUsageStore, useUiStore, useAuthStore, type UsageDay } from "@/lib/store";
import { DAILY_GLOBAL_QUOTA, quotaMultiplierFor } from "@/lib/usage-constants";

function fmtInt(n: number): string {
  return Math.round(n).toLocaleString("en-US");
}

function fmtTokens(n: number): string {
  const v = Math.round(n);
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}k`;
  return fmtInt(v);
}

/** Daily-quota bar — all models are free; plans multiply the limit. */
function QuotaCard({ used }: { used: number }) {
  const user = useAuthStore((s) => s.user);
  const isAdmin = (user as (typeof user & { role?: string }) | null)?.role === "ADMIN";
  const plan = (user as (typeof user & { plan?: string }) | null)?.plan ?? "FREE";
  const limit = isAdmin ? Number.POSITIVE_INFINITY : DAILY_GLOBAL_QUOTA * quotaMultiplierFor(plan);
  const pct = isAdmin ? 0 : Math.min(100, Math.round((used / limit) * 100));

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, delay: 0.12, ease: EASE }}
      className="rounded-xl border bg-card p-3"
    >
      <p className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
        <Gauge className="size-3.5" aria-hidden />
        Daily quota — every model is free
      </p>
      {isAdmin ? (
        <p className="mt-2 text-sm font-medium text-foreground">
          Unlimited <span className="text-xs font-normal text-muted-foreground">— super admin bypass</span>
        </p>
      ) : (
        <>
          <div
            className="mt-2 h-2 overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-valuenow={pct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Daily message quota used"
          >
            <motion.div
              className={cn("h-full rounded-full", pct >= 100 ? "bg-destructive" : pct >= 80 ? "bg-amber-500" : "bg-primary")}
              initial={{ width: 0 }}
              animate={{ width: `${Math.max(pct, used > 0 ? 3 : 0)}%` }}
              transition={{ duration: 0.5, ease: EASE }}
            />
          </div>
          <div className="mt-1 flex justify-between text-[10px] text-muted-foreground">
            <span>
              {fmtInt(used)} / {fmtInt(limit)} messages today · {plan}
            </span>
            <span>resets at midnight</span>
          </div>
        </>
      )}
    </motion.div>
  );
}

function Stat({
  icon,
  label,
  value,
  format,
  sub,
  statIndex = 0,
}: {
  icon: React.ReactNode;
  label: string;
  value: number;
  format: (n: number) => string;
  sub?: string;
  statIndex?: number;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...springSoft, delay: statIndex * 0.06 }}
      whileHover={{ y: -2, scale: 1.008 }}
      whileTap={{ scale: 0.985 }}
      className="hover-glow rounded-xl border bg-card p-3"
    >
      <p className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
        {icon}
        {label}
      </p>
      <p className="mt-1 font-mono text-xl font-semibold tabular-nums">
        <AnimatedNumber value={value} format={format} />
      </p>
      {sub && <p className="text-[10px] text-muted-foreground">{sub}</p>}
    </motion.div>
  );
}

function DailyChart({ days }: { days: UsageDay[] }) {
  const max = Math.max(1, ...days.map((d) => d.messages + d.toolCalls));
  return (
    <div className="flex h-20 items-end gap-1" aria-label="Activity for the last 14 days">
      {days.map((d) => {
        const total = d.messages + d.toolCalls;
        const h = Math.max(4, Math.round((total / max) * 100));
        const isToday = d.date === days[days.length - 1]?.date;
        return (
          <motion.div
            key={d.date}
            initial={{ height: 4 }}
            animate={{ height: `${h}%` }}
            transition={{ duration: 0.35, ease: "easeOut" }}
            whileHover={{ scaleY: 1.15 }}
            style={{ transformOrigin: "bottom" }}
            className="group relative flex-1 rounded-t-sm bg-primary/35 hover:bg-primary/60"
            title={`${d.date}: ${d.messages} runs · ${d.toolCalls} tools · ${fmtTokens(d.tokens)} tokens`}
          >
            {isToday && <div className="absolute inset-x-0 -top-1 mx-auto h-1 w-1 rounded-full bg-primary" />}
          </motion.div>
        );
      })}
    </div>
  );
}

const KIND_LABELS: Record<string, string> = {
  message: "Agent run",
  tool: "Tool call",
};

export function UsageDialog() {
  const open = useUiStore((s) => s.creditsOpen);
  const setOpen = useUiStore((s) => s.setCreditsOpen);
  const summary = useUsageStore((s) => s.summary);
  const load = useUsageStore((s) => s.load);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const today = summary?.today;
  const month = summary?.month;
  const all = summary?.allTime;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Activity className="size-5 text-primary" aria-hidden />
            Usage
          </DialogTitle>
          <DialogDescription>
            Android Agent is free to use — this dashboard shows exactly how much you have
            used, like a local agent&apos;s token meter. No credits, no gating.
          </DialogDescription>
        </DialogHeader>

        {/* Today */}
        <div
          className="grid grid-cols-2 gap-2 sm:grid-cols-4"
        >
          <Stat
            statIndex={0}
            icon={<MessageSquare className="size-3.5" aria-hidden />}
            label="Runs today"
            value={today?.messages ?? 0}
            format={fmtInt}
          />
          <Stat
            statIndex={1}
            icon={<Terminal className="size-3.5" aria-hidden />}
            label="Tools today"
            value={today?.toolCalls ?? 0}
            format={fmtInt}
          />
          <Stat
            statIndex={2}
            icon={<Cpu className="size-3.5" aria-hidden />}
            label="Tokens today"
            value={today?.tokens ?? 0}
            format={fmtTokens}
            sub={today?.tokensIn ? `${fmtTokens(today.tokensIn)} in · ${fmtTokens(today.tokensOut)} out` : undefined}
          />
          <Stat
            statIndex={3}
            icon={<Zap className="size-3.5" aria-hidden />}
            label="All-time tokens"
            value={all?.tokens ?? 0}
            format={fmtTokens}
            sub={`${fmtInt(all?.messages ?? 0)} runs total`}
          />
        </div>

        {/* Daily quota — every model is free, usage is metered */}
        <QuotaCard used={today?.messages ?? 0} />

        {/* 14-day chart */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.2, ease: EASE }}
          className="rounded-xl border bg-card p-3"
        >
          <p className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
            <Clock className="size-3.5" aria-hidden />
            Last 14 days — agent activity
          </p>
          <div className="mt-3">
            {summary?.daily?.length ? (
              <DailyChart days={summary.daily} />
            ) : (
              <motion.p
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.4, delay: 0.3 }}
                className="py-6 text-center text-xs text-muted-foreground"
              >
                No activity yet — send your first message.
              </motion.p>
            )}
          </div>
          <div className="mt-1 flex justify-between text-[10px] text-muted-foreground">
            <span>{summary?.daily?.[0]?.date.slice(5) ?? ""}</span>
            <span>today</span>
          </div>
        </motion.div>

        {/* This month summary */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.28, ease: EASE }}
          whileHover={{ y: -2 }}
          className="flex items-center justify-between rounded-xl border bg-muted/40 px-3 py-2.5"
        >
          <div>
            <p className="text-xs font-medium">This month</p>
            <p className="text-[10px] text-muted-foreground">
              <AnimatedNumber value={month?.messages ?? 0} format={fmtInt} /> runs ·{" "}
              <AnimatedNumber value={month?.toolCalls ?? 0} format={fmtInt} /> tool calls
            </p>
          </div>
          <p className="font-mono text-sm font-semibold tabular-nums">
            <AnimatedNumber value={month?.tokens ?? 0} format={fmtTokens} /> tokens
          </p>
        </motion.div>

        {/* Top tools */}
        {!!summary?.topTools?.length && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, delay: 0.34, ease: EASE }}
            className="space-y-1.5"
          >
            <p className="text-xs font-medium">Most-used tools (30 days)</p>
            {summary.topTools.slice(0, 5).map((t, i) => {
              const max = summary.topTools[0].calls || 1;
              return (
                <motion.div
                  key={t.tool}
                  initial={{ opacity: 0, x: -10 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ duration: 0.3, delay: Math.min(i * 0.05, 0.4), ease: EASE }}
                  className="flex items-center gap-2"
                >
                  <span className="w-28 shrink-0 truncate font-mono text-[11px] text-muted-foreground">
                    {t.tool}
                  </span>
                  <ProgressBar percent={Math.max(8, (t.calls / max) * 100)} className="h-2 flex-1" />
                  <span className="w-8 shrink-0 text-right font-mono text-[11px] tabular-nums">
                    {t.calls}
                  </span>
                </motion.div>
              );
            })}
          </motion.div>
        )}

        {/* Recent events */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.4, ease: EASE }}
          className="space-y-1"
        >
          <p className="text-xs font-medium">Recent activity</p>
          <ScrollArea className="max-h-40 rounded-xl border bg-card">
            <div className="divide-y">
              {(summary?.recent ?? []).map((r, i) => (
                <motion.div
                  key={r.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.3, delay: Math.min(i * 0.04, 0.5), ease: EASE }}
                  whileHover={{ x: 2 }}
                  className="flex items-center justify-between gap-2 px-3 py-1.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium">
                      {KIND_LABELS[r.kind] ?? r.kind}
                      {r.tool ? ` — ${r.tool}` : ""}
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      {new Date(r.createdAt).toLocaleString()}
                    </p>
                  </div>
                  <span
                    className={cn(
                      "shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground",
                      r.tokensIn + r.tokensOut > 0 && "text-foreground",
                    )}
                  >
                    {r.tokensIn + r.tokensOut > 0 ? fmtTokens(r.tokensIn + r.tokensOut) : "—"}
                  </span>
                </motion.div>
              ))}
              {!summary?.recent?.length && (
                <motion.p
                  initial={{ opacity: 0, scale: 0.96 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.35, delay: 0.2, ease: EASE }}
                  className="py-4 text-center text-xs text-muted-foreground"
                >
                  No usage recorded yet.
                </motion.p>
              )}
            </div>
          </ScrollArea>
        </motion.div>
      </DialogContent>
    </Dialog>
  );
}

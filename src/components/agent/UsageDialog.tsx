"use client";

import { useEffect } from "react";
import { motion } from "framer-motion";
import { Activity, Clock, Cpu, MessageSquare, Terminal, Zap } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { useUsageStore, useUiStore, type UsageDay } from "@/lib/store";

function fmtInt(n: number): string {
  return n.toLocaleString("en-US");
}

function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return fmtInt(n);
}

function Stat({
  icon,
  label,
  value,
  sub,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  sub?: string;
}) {
  return (
    <div className="rounded-xl border bg-card p-3">
      <p className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
        {icon}
        {label}
      </p>
      <p className="mt-1 font-mono text-xl font-semibold tabular-nums">{value}</p>
      {sub && <p className="text-[10px] text-muted-foreground">{sub}</p>}
    </div>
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
            Open Claude is free to use — this dashboard shows exactly how much you have
            used, like a local agent&apos;s token meter. No credits, no gating.
          </DialogDescription>
        </DialogHeader>

        {/* Today */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat
            icon={<MessageSquare className="size-3.5" aria-hidden />}
            label="Runs today"
            value={fmtInt(today?.messages ?? 0)}
          />
          <Stat
            icon={<Terminal className="size-3.5" aria-hidden />}
            label="Tools today"
            value={fmtInt(today?.toolCalls ?? 0)}
          />
          <Stat
            icon={<Cpu className="size-3.5" aria-hidden />}
            label="Tokens today"
            value={fmtTokens(today?.tokens ?? 0)}
            sub={today?.tokensIn ? `${fmtTokens(today.tokensIn)} in · ${fmtTokens(today.tokensOut)} out` : undefined}
          />
          <Stat
            icon={<Zap className="size-3.5" aria-hidden />}
            label="All-time tokens"
            value={fmtTokens(all?.tokens ?? 0)}
            sub={`${fmtInt(all?.messages ?? 0)} runs total`}
          />
        </div>

        {/* 14-day chart */}
        <div className="rounded-xl border bg-card p-3">
          <p className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
            <Clock className="size-3.5" aria-hidden />
            Last 14 days — agent activity
          </p>
          <div className="mt-3">
            {summary?.daily?.length ? (
              <DailyChart days={summary.daily} />
            ) : (
              <p className="py-6 text-center text-xs text-muted-foreground">
                No activity yet — send your first message.
              </p>
            )}
          </div>
          <div className="mt-1 flex justify-between text-[10px] text-muted-foreground">
            <span>{summary?.daily?.[0]?.date.slice(5) ?? ""}</span>
            <span>today</span>
          </div>
        </div>

        {/* This month summary */}
        <div className="flex items-center justify-between rounded-xl border bg-muted/40 px-3 py-2.5">
          <div>
            <p className="text-xs font-medium">This month</p>
            <p className="text-[10px] text-muted-foreground">
              {fmtInt(month?.messages ?? 0)} runs · {fmtInt(month?.toolCalls ?? 0)} tool calls
            </p>
          </div>
          <p className="font-mono text-sm font-semibold tabular-nums">
            {fmtTokens(month?.tokens ?? 0)} tokens
          </p>
        </div>

        {/* Top tools */}
        {!!summary?.topTools?.length && (
          <div className="space-y-1.5">
            <p className="text-xs font-medium">Most-used tools (30 days)</p>
            {summary.topTools.slice(0, 5).map((t) => {
              const max = summary.topTools[0].calls || 1;
              return (
                <div key={t.tool} className="flex items-center gap-2">
                  <span className="w-28 shrink-0 truncate font-mono text-[11px] text-muted-foreground">
                    {t.tool}
                  </span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                    <motion.div
                      initial={{ width: 0 }}
                      animate={{ width: `${Math.max(8, (t.calls / max) * 100)}%` }}
                      transition={{ duration: 0.4, ease: "easeOut" }}
                      className="h-full rounded-full bg-primary/70"
                    />
                  </div>
                  <span className="w-8 shrink-0 text-right font-mono text-[11px] tabular-nums">
                    {t.calls}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {/* Recent events */}
        <div className="space-y-1">
          <p className="text-xs font-medium">Recent activity</p>
          <ScrollArea className="max-h-40 rounded-xl border bg-card">
            <div className="divide-y">
              {(summary?.recent ?? []).map((r) => (
                <div key={r.id} className="flex items-center justify-between gap-2 px-3 py-1.5">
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
                </div>
              ))}
              {!summary?.recent?.length && (
                <p className="py-4 text-center text-xs text-muted-foreground">
                  No usage recorded yet.
                </p>
              )}
            </div>
          </ScrollArea>
        </div>
      </DialogContent>
    </Dialog>
  );
}

"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  CalendarClock,
  ChevronDown,
  Clock,
  Loader2,
  Pause,
  Play,
  Plus,
  Repeat,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { EASE, fadeIn, LiveDot, Reveal, springPop, springSnappy, staggerContainer } from "@/lib/motion";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { authHeaders } from "@/lib/auth-token";
import { useAuthStore } from "@/lib/store";
import type { ScheduleKind, ScheduledTaskView } from "@/lib/types";

function fmtDateTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function fmtInterval(min: number): string {
  if (min < 60) return `every ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `every ${h} hour${h === 1 ? "" : "s"}`;
  const d = Math.round(min / (60 * 24));
  return `every ${d} day${d === 1 ? "" : "s"}`;
}

/** Local datetime-local value for "in N minutes". */
function localValueIn(minutes: number): string {
  const d = new Date(Date.now() + minutes * 60_000);
  d.setSeconds(0, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function CreateTaskForm({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [kind, setKind] = useState<ScheduleKind>("one_time");
  const [when, setWhen] = useState(localValueIn(15));
  const [interval, setIntervalMin] = useState("60");

  const create = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/schedule", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({
          title,
          prompt,
          scheduleKind: kind,
          ...(kind === "one_time"
            ? { runAt: new Date(when).toISOString() }
            : { intervalMinutes: Number(interval) }),
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Could not schedule the task");
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["scheduled-tasks"] });
      toast.success("Task scheduled — Android Agent will run it autonomously");
      onDone();
    },
    onError: (err) => toast.error(err.message),
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !prompt.trim()) {
      toast.error("Give the task a title and a prompt");
      return;
    }
    create.mutate();
  };

  return (
    <motion.form
      onSubmit={onSubmit}
      variants={staggerContainer(0.05, 0.02)}
      initial="hidden"
      animate="show"
      className="space-y-3"
    >
      <motion.div variants={fadeIn} className="space-y-1.5">
        <Label htmlFor="sched-title">Title</Label>
        <Input
          id="sched-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Morning news digest"
          maxLength={120}
        />
      </motion.div>

      <motion.div variants={fadeIn} className="space-y-1.5">
        <Label htmlFor="sched-prompt">What should Android Agent do?</Label>
        <Textarea
          id="sched-prompt"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Search the web for today's AI headlines and write a 5-bullet summary into the workspace…"
          className="min-h-20 resize-none"
          maxLength={8000}
        />
      </motion.div>

      <motion.div variants={fadeIn} className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label>Schedule</Label>
          <Select value={kind} onValueChange={(v) => setKind(v as ScheduleKind)}>
            <SelectTrigger aria-label="Schedule type">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="one_time">
                <span className="flex items-center gap-2">
                  <Clock className="size-3.5" aria-hidden /> One time
                </span>
              </SelectItem>
              <SelectItem value="recurring">
                <span className="flex items-center gap-2">
                  <Repeat className="size-3.5" aria-hidden /> Recurring
                </span>
              </SelectItem>
            </SelectContent>
          </Select>
        </div>

        {kind === "one_time" ? (
          <div className="space-y-1.5">
            <Label htmlFor="sched-when">Run at</Label>
            <Input
              id="sched-when"
              type="datetime-local"
              value={when}
              onChange={(e) => setWhen(e.target.value)}
            />
          </div>
        ) : (
          <div className="space-y-1.5">
            <Label>Interval</Label>
            <Select value={interval} onValueChange={(v) => setIntervalMin(v)}>
              <SelectTrigger aria-label="Interval">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="15">Every 15 minutes</SelectItem>
                <SelectItem value="30">Every 30 minutes</SelectItem>
                <SelectItem value="60">Every hour</SelectItem>
                <SelectItem value="360">Every 6 hours</SelectItem>
                <SelectItem value="720">Every 12 hours</SelectItem>
                <SelectItem value="1440">Every day</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}
      </motion.div>

      <motion.div variants={fadeIn} className="flex justify-end gap-2 pt-1">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <Plus className="size-4" aria-hidden />
          )}
          Schedule
        </Button>
      </motion.div>
    </motion.form>
  );
}

function TaskCard({ task, index = 0 }: { task: ScheduledTaskView; index?: number }) {
  const queryClient = useQueryClient();
  const [showResult, setShowResult] = useState(false);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["scheduled-tasks"] });
  };

  const patch = useMutation({
    mutationFn: async (status: string) => {
      const res = await fetch(`/api/schedule/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) throw new Error("Update failed");
    },
    onSuccess: invalidate,
    onError: () => toast.error("Could not update the task"),
  });

  const del = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/schedule/${task.id}`, {
        method: "DELETE",
        headers: authHeaders(),
      });
      if (!res.ok) throw new Error("Delete failed");
    },
    onSuccess: () => {
      invalidate();
      toast.success("Task deleted");
    },
    onError: () => toast.error("Could not delete the task"),
  });

  const scheduleLabel =
    task.scheduleKind === "recurring"
      ? fmtInterval(task.intervalMinutes ?? 60)
      : `at ${fmtDateTime(task.runAt)}`;

  return (
    <motion.div
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: "spring", stiffness: 260, damping: 26, delay: Math.min(index * 0.05, 0.4) }}
      whileHover={{ x: 2 }}
      className="rounded-xl border bg-card p-3.5"
    >
      <div className="flex items-start gap-2.5">
        <span
          className={cn(
            "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg",
            task.status === "active"
              ? "bg-primary/10 text-primary"
              : task.status === "done"
                ? "bg-emerald-500/10 text-emerald-500"
                : "bg-muted text-muted-foreground",
          )}
        >
          {task.scheduleKind === "recurring" ? (
            <Repeat className="size-4" aria-hidden />
          ) : (
            <CalendarClock className="size-4" aria-hidden />
          )}
        </span>

        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{task.title}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {scheduleLabel}
            {" · "}
            <span
              className={cn(
                task.status === "active"
                  ? "text-primary"
                  : task.status === "done"
                    ? "text-emerald-500"
                    : "text-muted-foreground",
              )}
            >
              <LiveDot tone={task.status === "done" ? "green" : "amber"} className="mr-1" />
              {task.status}
            </span>
            {task.lastRunAt && ` · last ran ${fmtDateTime(task.lastRunAt)}`}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {task.status !== "done" && (
            <Button
              variant="ghost"
              size="icon"
              className="size-8 text-muted-foreground hover:text-foreground"
              onClick={() => patch.mutate(task.status === "active" ? "paused" : "active")}
              disabled={patch.isPending}
              aria-label={task.status === "active" ? "Pause task" : "Resume task"}
            >
              <AnimatePresence mode="wait" initial={false}>
                {task.status === "active" ? (
                  <motion.span
                    key="pause"
                    initial={{ scale: 0.4, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    exit={{ scale: 0.4, opacity: 0 }}
                    transition={springPop}
                    className="flex"
                  >
                    <Pause className="size-4" aria-hidden />
                  </motion.span>
                ) : (
                  <motion.span
                    key="play"
                    initial={{ scale: 0.4, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    exit={{ scale: 0.4, opacity: 0 }}
                    transition={springPop}
                    className="flex"
                  >
                    <Play className="size-4" aria-hidden />
                  </motion.span>
                )}
              </AnimatePresence>
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="size-8 text-muted-foreground hover:text-destructive"
            onClick={() => del.mutate()}
            disabled={del.isPending}
            aria-label="Delete task"
          >
            {del.isPending ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Trash2 className="size-4" aria-hidden />
            )}
          </Button>
        </div>
      </div>

      <p className="mt-2 line-clamp-2 pl-[42px] text-[13px] leading-relaxed text-muted-foreground">
        {task.prompt}
      </p>

      {task.lastResult && (
        <div className="pl-[42px]">
          <button
            type="button"
            onClick={() => setShowResult((v) => !v)}
            className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
            aria-expanded={showResult}
          >
            {task.lastStatus === "ok" ? (
              <LiveDot tone="green" />
            ) : task.lastStatus === "error" ? (
              <LiveDot tone="red" />
            ) : null}
            Latest result
            <ChevronDown
              className={cn("size-3 transition-transform", showResult && "rotate-180")}
              aria-hidden
            />
          </button>
          <AnimatePresence initial={false}>
            {showResult && (
              <motion.p
                key="result"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.2, ease: EASE }}
                className="mt-1.5 max-h-48 overflow-y-auto whitespace-pre-wrap rounded-lg bg-muted/50 p-2.5 text-xs leading-relaxed text-muted-foreground oc-scroll"
              >
                {task.lastResult}
              </motion.p>
            )}
          </AnimatePresence>
        </div>
      )}
    </motion.div>
  );
}

/** The Scheduled section — create, pause and review autonomous agent runs. */
export function ScheduledView({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [creating, setCreating] = useState(false);

  const tasksQuery = useQuery({
    queryKey: ["scheduled-tasks"],
    queryFn: async (): Promise<ScheduledTaskView[]> => {
      const res = await fetch("/api/schedule", { cache: "no-store", headers: authHeaders() });
      if (!res.ok) throw new Error("Failed to load scheduled tasks");
      const data = (await res.json()) as { tasks: ScheduledTaskView[] };
      return data.tasks;
    },
    enabled: open,
  });

  const tasks = useMemo(() => tasksQuery.data ?? [], [tasksQuery.data]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] overflow-hidden sm:max-w-2xl">
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: EASE }}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CalendarClock className="size-4.5 text-primary" aria-hidden />
              Scheduled
            </DialogTitle>
            <DialogDescription>
              Schedule autonomous runs — Android Agent executes them with its real tools and stores the
              results here. Runs fire while the app is open (or via external cron).
            </DialogDescription>
          </DialogHeader>
        </motion.div>

        <div className="max-h-[60dvh] space-y-3 overflow-y-auto pr-1 oc-scroll">
          <AnimatePresence mode="wait" initial={false}>
          {creating ? (
            <motion.div
              key="create-form"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.28, ease: EASE }}
            >
              <CreateTaskForm onDone={() => setCreating(false)} />
            </motion.div>
          ) : (
            <motion.div
              key="task-list"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.28, ease: EASE }}
              className="space-y-3"
            >
              <motion.div whileHover={{ scale: 1.01 }} whileTap={{ scale: 0.98 }} transition={springSnappy} className="w-full">
                <Button onClick={() => setCreating(true)} className="w-full gap-2">
                  <Plus className="size-4" aria-hidden />
                  New scheduled run
                </Button>
              </motion.div>

              {tasksQuery.isLoading && (
                <div className="space-y-2 py-2">
                  {Array.from({ length: 3 }).map((_, i) => (
                    <motion.div
                      key={i}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: [0.35, 1, 0.35] }}
                      transition={{ duration: 1.4, repeat: Infinity, delay: i * 0.15, ease: "easeInOut" }}
                      className="h-20 rounded-xl bg-muted/50"
                    />
                  ))}
                </div>
              )}

              {tasksQuery.isError && (
                <motion.p
                  initial={{ opacity: 0, scale: 0.96 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.3 }}
                  className="py-4 text-center text-sm text-destructive"
                >
                  Could not load scheduled tasks.
                </motion.p>
              )}

              {!tasksQuery.isLoading && tasks.length === 0 && (
                <Reveal className="py-10 text-center">
                  <CalendarClock className="mx-auto size-8 text-muted-foreground/40" aria-hidden />
                  <p className="mt-3 text-sm font-medium">Nothing scheduled yet</p>
                  <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted-foreground">
                    Example: &ldquo;Every morning at 9 — check the tech news and write a digest into
                    the workspace.&rdquo;
                  </p>
                </Reveal>
              )}

              {tasks.length > 0 && (
                <div className="space-y-3">
                  {tasks.map((t, i) => (
                    <TaskCard key={t.id} task={t} index={i} />
                  ))}
                </div>
              )}
            </motion.div>
          )}
          </AnimatePresence>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Minute ticker that drives scheduled runs while the app is open. Fires only
 * when signed in; silently skips errors (offline, rate limited).
 */
export function ScheduleTicker() {
  const status = useAuthStore((s) => s.status);
  useEffect(() => {
    if (status !== "authed") return;
    const tick = async () => {
      try {
        const res = await fetch("/api/schedule/run", { method: "POST", headers: authHeaders() });
        if (!res.ok) return;
        const data = (await res.json()) as { ran?: { title: string; status: string }[] };
        for (const r of data.ran ?? []) {
          if (r.status === "ok") toast(`Scheduled run finished — "${r.title}"`, { icon: "✅" });
          else toast(`Scheduled run failed — "${r.title}"`, { icon: "⚠️" });
        }
      } catch {
        /* offline — ignore */
      }
    };
    const t = setInterval(tick, 60_000);
    return () => clearInterval(t);
  }, [status]);
  return null;
}

export default ScheduledView;

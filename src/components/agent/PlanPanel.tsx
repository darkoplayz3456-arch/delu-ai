"use client";

import { AnimatePresence, motion } from "framer-motion";
import {
  Check,
  ChevronDown,
  Circle,
  CircleDotDashed,
  Loader2,
  ListTodo,
} from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import type { PlanTask } from "@/lib/types";

function StatusIcon({ status, running }: { status: PlanTask["status"]; running: boolean }) {
  if (status === "completed") {
    return (
      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
        <Check className="size-3" aria-hidden />
      </span>
    );
  }
  if (status === "in_progress") {
    return (
      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
        {running ? (
          <Loader2 className="size-3 animate-spin" aria-hidden />
        ) : (
          <CircleDotDashed className="size-3" aria-hidden />
        )}
      </span>
    );
  }
  return (
    <span className="flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground">
      <Circle className="size-3" aria-hidden />
    </span>
  );
}

export function PlanPanel({
  tasks,
  running,
}: {
  tasks: PlanTask[];
  running: boolean;
}) {
  const [open, setOpen] = useState(true);
  const doneCount = tasks.filter((t) => t.status === "completed").length;
  const progress = tasks.length ? Math.round((doneCount / tasks.length) * 100) : 0;
  const current =
    tasks.find((t) => t.status === "in_progress")?.title ?? null;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, ease: "easeOut" }}
      className="mb-5 overflow-hidden rounded-xl border bg-card/80 shadow-sm"
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span
          className={cn(
            "flex size-7 shrink-0 items-center justify-center rounded-md",
            running ? "bg-primary/15 text-primary" : "bg-muted text-foreground",
          )}
        >
          <ListTodo className="size-4" aria-hidden />
        </span>

        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate text-sm font-medium">Plan</span>
            <span className="shrink-0 text-xs text-muted-foreground">
              {doneCount} of {tasks.length} complete
            </span>
            {running && (
              <span className="flex shrink-0 items-center gap-1 text-xs text-primary">
                <Loader2 className="size-3 animate-spin" aria-hidden />
                working
              </span>
            )}
          </span>
          {current && (
            <span className="block truncate text-xs text-muted-foreground">
              {current}
            </span>
          )}
        </span>

        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{progress}%</span>
        <ChevronDown
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform duration-200",
            open && "rotate-180",
          )}
          aria-hidden
        />
      </button>

      {/* Progress bar */}
      <div className="h-0.5 w-full bg-muted">
        <motion.div
          className="h-full bg-primary"
          initial={false}
          animate={{ width: `${progress}%` }}
          transition={{ duration: 0.4, ease: "easeOut" }}
        />
      </div>

      <AnimatePresence initial={false}>
        {open && (
          <motion.ul
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: "easeOut" }}
            className="space-y-0.5 overflow-hidden px-3.5 py-2"
            aria-label="Agent work plan"
          >
            {tasks.map((t, i) => (
              <motion.li
                key={`${i}-${t.title}`}
                initial={{ opacity: 0, x: -6 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: Math.min(i * 0.03, 0.2), duration: 0.2 }}
                className="flex items-center gap-2.5 rounded-md px-1 py-1"
              >
                <StatusIcon status={t.status} running={running} />
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate text-sm",
                    t.status === "completed" && "text-muted-foreground line-through decoration-muted-foreground/50",
                    t.status === "in_progress" && "font-medium text-foreground",
                    t.status === "planned" && "text-muted-foreground",
                  )}
                >
                  {t.title}
                </span>
                {t.status === "in_progress" && (
                  <span className="shrink-0 text-[10px] font-medium uppercase tracking-wide text-primary">
                    now
                  </span>
                )}
              </motion.li>
            ))}
          </motion.ul>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

export default PlanPanel;

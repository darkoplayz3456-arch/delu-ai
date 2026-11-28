"use client";

import { AnimatePresence, motion } from "framer-motion";
import {
  Check,
  ChevronDown,
  Circle,
  Loader2,
  ListTodo,
} from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import type { PlanTask } from "@/lib/types";

function StatusIcon({ status, running }: { status: PlanTask["status"]; running: boolean }) {
  if (status === "completed") {
    return (
      <span className="flex size-[18px] shrink-0 items-center justify-center rounded-full border border-emerald-500/50 bg-emerald-500/10 text-emerald-500">
        <Check className="size-3" aria-hidden />
      </span>
    );
  }
  if (status === "in_progress") {
    return (
      <span className="flex size-[18px] shrink-0 items-center justify-center rounded-full text-primary">
        {running ? (
          <Loader2 className="size-[15px] animate-spin" aria-hidden />
        ) : (
          <span className="size-[10px] rounded-full border-2 border-primary" aria-hidden />
        )}
      </span>
    );
  }
  return (
    <span className="flex size-[18px] shrink-0 items-center justify-center rounded-full text-muted-foreground/50">
      <Circle className="size-[15px]" aria-hidden />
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
  const current = tasks.find((t) => t.status === "in_progress")?.title ?? null;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, ease: "easeOut" }}
      className="mb-6 overflow-hidden rounded-2xl border bg-card shadow-sm"
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-2.5 px-4 py-3 text-left transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ListTodo
          className={cn(
            "size-[18px] shrink-0",
            running ? "animate-pulse text-primary" : "text-muted-foreground",
          )}
          aria-hidden
        />
        <span className="text-[15px] font-semibold tracking-tight">Plan</span>
        <span className="ml-auto shrink-0 text-[13px] text-muted-foreground">
          {doneCount} of {tasks.length} complete
        </span>
        <ChevronDown
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform duration-200",
            open && "rotate-180",
          )}
          aria-hidden
        />
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.ul
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: "easeOut" }}
            className="space-y-0.5 overflow-hidden px-4 pb-3 pt-0.5"
            aria-label="Agent work plan"
          >
            {tasks.map((t, i) => (
              <motion.li
                key={`${i}-${t.title}`}
                initial={{ opacity: 0, x: -6 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: Math.min(i * 0.03, 0.2), duration: 0.2 }}
                className="flex items-center gap-2.5 rounded-md px-0.5 py-1.5"
              >
                <StatusIcon status={t.status} running={running} />
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate text-[14px] leading-snug",
                    t.status === "completed" && "text-muted-foreground/70",
                    t.status === "in_progress" && "font-medium text-foreground",
                    t.status === "planned" && "text-muted-foreground",
                  )}
                >
                  {t.title}
                </span>
                {running && t.title === current && (
                  <span className="shrink-0 text-[11px] font-medium text-primary">
                    building this…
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

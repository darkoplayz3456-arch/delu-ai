"use client";

/**
 * AnnouncementBanner — in-app, dismissible announcement strip.
 * Fetches GET /api/announcements (public, top 3) itself and renders each as an
 * animated slide-in banner with level colors: info = neutral, warning = amber,
 * critical = red. Dismissals persist per announcement id in localStorage.
 */

import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Megaphone, OctagonAlert, TriangleAlert, X } from "lucide-react";
import { EASE } from "@/lib/motion";
import { cn } from "@/lib/utils";

interface Announcement {
  id: string;
  title: string;
  body: string;
  level: "info" | "warning" | "critical";
  createdAt: string;
}

const LS_KEY = "oc-dismissed-announcements";

function loadDismissed(): string[] {
  try {
    const raw = window.localStorage.getItem(LS_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

const LEVEL_STYLES: Record<
  Announcement["level"],
  { wrap: string; icon: typeof Megaphone; iconClass: string; titleClass: string }
> = {
  info: {
    wrap: "border-border bg-card/95 text-card-foreground",
    icon: Megaphone,
    iconClass: "text-muted-foreground",
    titleClass: "text-foreground",
  },
  warning: {
    wrap: "border-amber-500/40 bg-amber-500/10 text-amber-200 dark:text-amber-200",
    icon: TriangleAlert,
    iconClass: "text-amber-400",
    titleClass: "text-amber-300",
  },
  critical: {
    wrap: "border-red-500/50 bg-red-500/10 text-red-200 dark:text-red-200",
    icon: OctagonAlert,
    iconClass: "text-red-400",
    titleClass: "text-red-300",
  },
};

export function AnnouncementBanner() {
  const [items, setItems] = useState<Announcement[] | null>(null);
  const [dismissed, setDismissed] = useState<string[]>([]);

  useEffect(() => {
    setDismissed(loadDismissed());
    let alive = true;
    void (async () => {
      try {
        const res = await fetch("/api/announcements", { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as { announcements?: Announcement[] };
        if (alive) setItems(Array.isArray(data.announcements) ? data.announcements : []);
      } catch {
        if (alive) setItems([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const dismiss = useCallback((id: string) => {
    setDismissed((prev) => {
      if (prev.includes(id)) return prev;
      const next = [...prev, id].slice(-30); // keep the list bounded
      try {
        window.localStorage.setItem(LS_KEY, JSON.stringify(next));
      } catch {
        /* storage unavailable — dismissal lives for this session only */
      }
      return next;
    });
  }, []);

  if (!items) return null;
  const visible = items.filter((a) => !dismissed.includes(a.id));
  if (visible.length === 0) return null;

  return (
    <div
      className="shrink-0 space-y-1.5 px-3 pt-2 sm:px-6"
      role="region"
      aria-label="Announcements"
    >
      <AnimatePresence initial={false}>
        {visible.map((a, i) => {
          const style = LEVEL_STYLES[a.level] ?? LEVEL_STYLES.info;
          const Icon = style.icon;
          return (
            <motion.div
              key={a.id}
              layout
              initial={{ opacity: 0, y: -14, height: 0 }}
              animate={{ opacity: 1, y: 0, height: "auto" }}
              exit={{ opacity: 0, y: -10, height: 0, transition: { duration: 0.22, ease: EASE } }}
              transition={{ duration: 0.4, delay: i * 0.07, ease: EASE }}
              className="overflow-hidden"
            >
              <div
                className={cn(
                  "flex items-start gap-2.5 rounded-xl border px-3 py-2 shadow-sm backdrop-blur",
                  style.wrap,
                )}
                role="status"
              >
                <Icon className={cn("mt-0.5 size-4 shrink-0", style.iconClass)} aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className={cn("text-[13px] font-semibold leading-snug", style.titleClass)}>
                    {a.title}
                  </p>
                  {a.body && (
                    <p className="mt-0.5 whitespace-pre-wrap break-words text-xs leading-relaxed opacity-85">
                      {a.body}
                    </p>
                  )}
                </div>
                <motion.button
                  type="button"
                  whileHover={{ scale: 1.12 }}
                  whileTap={{ scale: 0.88 }}
                  onClick={() => dismiss(a.id)}
                  className="shrink-0 rounded-md p-1 opacity-60 transition-colors hover:bg-black/10 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:hover:bg-white/10"
                  aria-label={`Dismiss announcement: ${a.title}`}
                >
                  <X className="size-3.5" aria-hidden />
                </motion.button>
              </div>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}

export default AnnouncementBanner;

"use client";

import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Film, Loader2, Search, Sparkles, Wand2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { EASE, scaleIn } from "@/lib/motion";

interface SkillSummary {
  id: string;
  name: string;
  category: string;
  description: string;
}

interface CategoryBlock {
  category: string;
  count: number;
  samples: { id: string; name: string; description: string }[];
}

/** Browse the 589+ skill library the agent draws on. Search shows matching skills. */
export function SkillsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [query, setQuery] = useState("");
  const [total, setTotal] = useState<number | null>(null);
  const [categories, setCategories] = useState<CategoryBlock[]>([]);
  const [results, setResults] = useState<SkillSummary[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeCategory, setActiveCategory] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/skills");
        if (!res.ok) return;
        const d = (await res.json()) as { total: number; categories: CategoryBlock[] };
        if (cancelled) return;
        setTotal(d.total);
        setCategories(d.categories ?? []);
      } catch {
        /* offline — keep previous data */
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open]);

  // Debounced search
  useEffect(() => {
    const q = query.trim();
    if (!open) return;
    const t = setTimeout(() => {
      if (q.length < 2) {
        setResults(null);
        return;
      }
      let cancelled = false;
      (async () => {
        try {
          const res = await fetch(`/api/skills?q=${encodeURIComponent(q)}`);
          const d = (await res.json()) as { results: SkillSummary[] };
          if (!cancelled) setResults(d.results ?? []);
        } catch {
          if (!cancelled) setResults([]);
        } finally {
          if (!cancelled) setLoading(false);
        }
      })();
    }, 300);
    return () => clearTimeout(t);
  }, [query, open]);

  const shown = useMemo(() => {
    if (results) return results;
    if (activeCategory) {
      const cat = categories.find((c) => c.category === activeCategory);
      return cat ? cat.samples.map((s) => ({ ...s, category: cat.category })) : [];
    }
    return categories.flatMap((c) => c.samples.map((s) => ({ ...s, category: c.category })));
  }, [results, activeCategory, categories]);

  const resetFilters = () => {
    setQuery("");
    setActiveCategory(null);
    setResults(null);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden sm:max-w-2xl">
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: EASE }}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Wand2 className="size-4.5 text-primary" aria-hidden />
              Skill library
              {total !== null && (
                <Badge variant="secondary" className="ml-1">
                  {total} skills
                </Badge>
              )}
            </DialogTitle>
            <DialogDescription>
              Expert playbooks Android Agent loads on demand — coding, video production, research, design and 21 more categories.
            </DialogDescription>
          </DialogHeader>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.08, ease: EASE }}
          className="relative"
        >
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search skills — try “video”, “resume”, “landing page”, “rag”…"
            className="pl-9"
            aria-label="Search skills"
          />
        </motion.div>

        <AnimatePresence initial={false}>
          {!results && !query && categories.length > 0 && (
            <motion.div
              key="skill-chips"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.3, ease: EASE }}
              className="overflow-hidden"
            >
              <div className="flex flex-wrap gap-1.5 pt-1">
                <motion.button
                  type="button"
                  onClick={resetFilters}
                  whileHover={{ scale: 1.06 }}
                  whileTap={{ scale: 0.94 }}
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors",
                    !activeCategory
                      ? "border-primary/40 bg-primary/10 text-primary"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  All
                </motion.button>
                {categories.map((c, i) => (
                  <motion.button
                    key={c.category}
                    type="button"
                    initial={{ opacity: 0, scale: 0.9 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={{ duration: 0.25, delay: Math.min((i + 1) * 0.03, 0.4) }}
                    whileHover={{ scale: 1.06 }}
                    whileTap={{ scale: 0.94 }}
                    onClick={() => setActiveCategory(c.category === activeCategory ? null : c.category)}
                    className={cn(
                      "rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors",
                      activeCategory === c.category
                        ? "border-primary/40 bg-primary/10 text-primary"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {c.category} <span className="opacity-60">{c.count}</span>
                  </motion.button>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <ScrollArea className="min-h-0 flex-1 pr-2">
          {loading && (
            <motion.div
              animate={{ opacity: [0.55, 1, 0.55] }}
              transition={{ duration: 1.4, repeat: Infinity, ease: "easeInOut" }}
              className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground"
            >
              <Loader2 className="size-4 animate-spin" aria-hidden />
              Loading skills…
            </motion.div>
          )}
          {!loading && shown.length === 0 && (
            <motion.div
              variants={scaleIn}
              initial="hidden"
              animate="show"
              className="py-10 text-center text-sm text-muted-foreground"
            >
              No skills match. Try different keywords — or just ask Android Agent in chat; it searches this library itself.
            </motion.div>
          )}
          {!loading && (
            <ul className="space-y-2 py-1">
              {shown.map((s, i) => (
                <motion.li
                  key={s.id}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.18, delay: Math.min(i * 0.015, 0.2) }}
                  whileHover={{ y: -2 }}
                  className="rounded-xl border bg-card p-3"
                >
                  <p className="flex items-center gap-2 text-sm font-medium">
                    {s.category.toLowerCase().includes("media") ? (
                      <Film className="size-3.5 shrink-0 text-primary" aria-hidden />
                    ) : (
                      <Sparkles className="size-3.5 shrink-0 text-primary/70" aria-hidden />
                    )}
                    <span className="min-w-0 flex-1 truncate">{s.name}</span>
                    <span className="shrink-0 text-[10px] font-normal text-muted-foreground">{s.category}</span>
                  </p>
                  <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{s.description}</p>
                </motion.li>
              ))}
            </ul>
          )}
        </ScrollArea>

        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.12, ease: EASE }}
          className="flex items-center justify-between border-t pt-3 text-[11px] text-muted-foreground"
        >
          <span>Android Agent picks and loads these automatically while it works.</span>
          <Button variant="ghost" size="sm" className="h-7 px-2" onClick={resetFilters}>
            Reset
          </Button>
        </motion.div>
      </DialogContent>
    </Dialog>
  );
}

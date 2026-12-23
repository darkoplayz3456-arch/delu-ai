"use client";

/**
 * ToolchainsView — the "what can Physix actually do" surface.
 * A Z.ai-style feature-card grid over the REAL tool registry in
 * src/lib/toolchains.ts. Clicking a card drops its starter prompt into the
 * composer; MCP / Local PC cards deep-link to their setup surfaces.
 */

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  Blocks,
  Brain,
  Code2,
  Globe,
  Image as ImageIcon,
  Laptop,
  Loader2,
  Plug,
  Search,
  Sparkles,
  Terminal,
  Users,
  Wand2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { authHeaders } from "@/lib/auth-token";
import { EASE, LiveDot, springPop, staggerContainer, staggerItem } from "@/lib/motion";
import { TOOLCHAINS, type ToolchainInfo } from "@/lib/toolchains";
import { useUiStore } from "@/lib/store";

const ICONS = {
  code: Code2,
  globe: Globe,
  search: Search,
  image: ImageIcon,
  terminal: Terminal,
  brain: Brain,
  plug: Plug,
  users: Users,
  laptop: Laptop,
  wand: Wand2,
} as const;

const PLAN_TONE: Record<ToolchainInfo["plan"], string> = {
  FREE: "text-emerald-600 dark:text-emerald-400",
  PRO: "text-amber-600 dark:text-amber-400",
  MAX: "text-violet-600 dark:text-violet-400",
};

function ToolchainCard({
  tc,
  engineOk,
  onUse,
}: {
  tc: ToolchainInfo;
  engineOk: boolean | null;
  onUse: (tc: ToolchainInfo) => void;
}) {
  const Icon = ICONS[tc.icon];
  const live = tc.tools.some((t) => t === "web_search" || t === "save_memory") ? engineOk !== false : engineOk === true;

  return (
    <motion.button
      type="button"
      variants={staggerItem}
      onClick={() => onUse(tc)}
      whileHover={{ y: -3 }}
      whileTap={{ scale: 0.98 }}
      transition={springPop}
      className="group flex flex-col rounded-2xl border border-border bg-card p-4 text-left transition-colors hover:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      aria-label={`${tc.name} — start using this toolchain`}
    >
      <span className="flex items-center gap-2.5">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border bg-secondary text-foreground/80 transition-colors group-hover:border-ring group-hover:text-foreground">
          <Icon className="size-[18px]" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-semibold text-foreground">
            {tc.name}
          </span>
          <span
            className={cn(
              "flex items-center gap-1 text-[10px] font-medium uppercase tracking-[0.08em]",
              PLAN_TONE[tc.plan],
            )}
          >
            {tc.plan !== "FREE" && <Sparkles className="size-2.5" aria-hidden />}
            {tc.plan}
            {engineOk !== null && (
              <LiveDot
                tone={live ? "green" : "amber"}
                className="ml-1 !size-1.5"
              />
            )}
          </span>
        </span>
      </span>

      <span className="mt-2.5 block text-[12px] leading-snug text-muted-foreground">
        {tc.tagline}
      </span>

      <span className="mt-3 flex flex-wrap gap-1">
        {tc.tools.slice(0, 4).map((t) => (
          <span
            key={t}
            className="rounded-md border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-faint"
          >
            {t}
          </span>
        ))}
        {tc.tools.length > 4 && (
          <span className="rounded-md border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-faint">
            +{tc.tools.length - 4}
          </span>
        )}
      </span>
    </motion.button>
  );
}

export function ToolchainsView() {
  const open = useUiStore((s) => s.toolchainsOpen);
  const setOpen = useUiStore((s) => s.setToolchainsOpen);

  // Engine health — powers the LiveDot on every card.
  const engineQuery = useQuery({
    queryKey: ["engine-health"],
    enabled: open,
    staleTime: 30_000,
    queryFn: async () => {
      const res = await fetch("/api/engine/status", { cache: "no-store", headers: authHeaders() });
      if (!res.ok) throw new Error("engine unreachable");
      return (await res.json()) as { online?: boolean; label?: string };
    },
    retry: 1,
  });

  // Starter prompts flow into the composer through a custom event — the
  // composer (ChatInput) listens and fills its draft, so the contract stays
  // one-way and no prop drilling through ChatApp is needed.
  const useToolchain = (tc: ToolchainInfo) => {
    window.dispatchEvent(
      new CustomEvent("physix-composer-fill", { detail: { text: tc.prompt } }),
    );
    setOpen(false);
    toast.success(`${tc.name} — starter prompt added to the composer`);
  };

  const cards = useMemo(() => TOOLCHAINS, []);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="flex max-h-[85dvh] flex-col gap-4 overflow-hidden sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Blocks className="size-5" aria-hidden />
            Toolchains
          </DialogTitle>
          <DialogDescription>
            Every capability is a real tool the agent runs in its cloud VM — click a card to start.
          </DialogDescription>
        </DialogHeader>

        <ScrollArea className="min-h-0 flex-1 pr-2">
          <motion.div
            className="grid grid-cols-1 gap-3 pb-2 sm:grid-cols-2"
            variants={staggerContainer(0.045)}
            initial="hidden"
            animate="show"
          >
            {cards.map((tc) => (
              <ToolchainCard
                key={tc.id}
                tc={tc}
                engineOk={engineQuery.isError ? false : engineQuery.data ? engineQuery.data.online === true : null}
                onUse={useToolchain}
              />
            ))}
          </motion.div>
        </ScrollArea>

        <AnimatePresence>
          {engineQuery.isLoading && (
            <motion.p
              className="flex items-center justify-center gap-2 pb-1 text-[11px] text-faint"
              exit={{ opacity: 0, transition: { duration: 0.2, ease: EASE } }}
            >
              <Loader2 className="size-3 animate-spin" aria-hidden />
              Checking engine…
            </motion.p>
          )}
        </AnimatePresence>
      </DialogContent>
    </Dialog>
  );
}

export default ToolchainsView;

"use client";

/**
 * HomeView — the Z.ai-style landing for a new chat.
 * Quiet light hero: dithered dot-matrix art, a serif headline, a feature-card
 * grid driven by the REAL toolchain registry, and the same composer ChatInput
 * (variant="home") used in chat — so the send contract stays identical:
 * { draft, onDraftChange, isStreaming, onSend, onStop } from ChatApp.
 */

import { motion, useReducedMotion, type Variants } from "framer-motion";
import { Blocks, Code2, Globe, Image as ImageIcon, Search } from "lucide-react";
import ChatInput from "@/components/agent/ChatInput";
import type { AttachmentRef } from "@/lib/types";
import { EASE, LiveDot, springSnappy, staggerContainer, touchPress, useIsTouchLike } from "@/lib/motion";
import { useUiStore } from "@/lib/store";
import { cn } from "@/lib/utils";

/* ----------------------------- Feature cards ----------------------------- */
/* Z.ai grid (Writing / Data Insight / PPT / Sites / Scheduled) mapped onto
   our real toolchains. Clicking fills the composer; the Toolchains card
   opens the full gallery. */

const CARDS: {
  id: string;
  label: string;
  icon: typeof Globe;
  prompt?: string;
  openToolchains?: boolean;
}[] = [
  {
    id: "kk-code",
    label: "K K Code",
    icon: Code2,
    prompt:
      "Use K K Code: plan the build, write the real project files in the workspace, run and verify them in the VM, then hand me the result.",
  },
  {
    id: "sites",
    label: "Sites",
    icon: Globe,
    prompt:
      "Build a polished landing page, publish it with publish_website, and give me the live /s/ link.",
  },
  {
    id: "research",
    label: "Live Research",
    icon: Search,
    prompt:
      "Research a topic for me on the live web: run several searches, read the best sources, and deliver a sharp report with citations.",
  },
  {
    id: "media",
    label: "Image Studio",
    icon: ImageIcon,
    prompt:
      "Generate a set of on-brand images for my project and save them into the workspace.",
  },
  {
    id: "toolchains",
    label: "Toolchains",
    icon: Blocks,
    openToolchains: true,
  },
];

/* --------------------------------- Motion ----------------------------------- */

const HERO_WORDS = ["Create", "anything", "you", "can", "imagine"];

const heroWord: Variants = {
  hidden: { opacity: 0, y: 18, filter: "blur(7px)" },
  show: { opacity: 1, y: 0, filter: "blur(0px)", transition: { duration: 0.55, ease: EASE } },
};

const cardItem: Variants = {
  hidden: { opacity: 0, y: 14 },
  show: { opacity: 1, y: 0, transition: { duration: 0.45, ease: EASE } },
  hover: { y: -3, transition: springSnappy },
};

const cardIcon: Variants = {
  show: { scale: 1 },
  hover: { scale: 1.08, transition: springSnappy },
};

export function HomeView({
  draft,
  onDraftChange,
  isStreaming,
  onSend,
  onStop,
}: {
  draft: string;
  onDraftChange: (value: string) => void;
  isStreaming: boolean;
  onSend: (text: string, attachmentIds: string[], attachments: AttachmentRef[]) => void;
  onStop: () => void;
}) {
  const reduced = useReducedMotion();
  // Touch devices skip the JS hover variant — CSS press feedback instead.
  const isTouch = useIsTouchLike();

  const activateCard = (card: (typeof CARDS)[number]) => {
    if (card.openToolchains) {
      useUiStore.getState().setToolchainsOpen(true);
      return;
    }
    if (card.prompt) {
      window.dispatchEvent(
        new CustomEvent("kk-composer-fill", { detail: { text: card.prompt } }),
      );
    }
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto">
      {/* -------- Ambient backdrop: dithered dot-matrix cloud + dot grid -------- */}
      <motion.div
        className="dither-art"
        aria-hidden
        initial={{ opacity: 0, scale: 1.04 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 1.1, ease: "easeOut" }}
      />
      <motion.div
        className="dot-grid"
        aria-hidden
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 1, ease: "easeOut" }}
      />

      {/* ------------------------------- Hero -------------------------------- */}
      <div className="relative mx-auto flex w-full max-w-3xl flex-1 flex-col items-center justify-center gap-7 px-4 pb-4 pt-10 sm:gap-8 sm:pt-14">
        <motion.p
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: "easeOut" }}
          className="flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1 font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground sm:text-[11px]"
        >
          <LiveDot tone="green" />
          Your personal autonomous agent
        </motion.p>

        {/* Serif headline — word-by-word rise, one shimmer sweep */}
        <div className="relative">
          <motion.h1
            initial="hidden"
            animate="show"
            variants={staggerContainer(0.08, 0.05)}
            className="font-serif-display text-center text-[clamp(2.2rem,6.2vw,3.5rem)] font-semibold leading-[1.12] tracking-[-0.02em] text-foreground"
          >
            {HERO_WORDS.map((word, i) => (
              <motion.span key={word} className="inline-block" variants={heroWord}>
                {word === "anything" ? (
                  <span className="relative text-brand">
                    {word}
                    <motion.span
                      className="absolute inset-x-0 -bottom-1.5 h-[3px] rounded-full bg-brand/80"
                      initial={{ scaleX: 0 }}
                      animate={{ scaleX: 1 }}
                      transition={{ duration: 0.55, delay: 0.85, ease: EASE }}
                      style={{ originX: 0 }}
                      aria-hidden
                    />
                  </span>
                ) : (
                  word
                )}
                {i < HERO_WORDS.length - 1 ? "\u00A0" : ""}
              </motion.span>
            ))}
          </motion.h1>
          {!reduced && (
            <motion.span
              aria-hidden
              className="font-serif-display pointer-events-none absolute inset-0 select-none bg-no-repeat text-center text-[clamp(2.2rem,6.2vw,3.5rem)] font-semibold leading-[1.12] tracking-[-0.02em] text-transparent"
              style={{
                backgroundImage:
                  "linear-gradient(105deg, transparent 42%, color-mix(in srgb, var(--foreground) 34%, transparent) 50%, transparent 58%)",
                backgroundSize: "220% 100%",
                WebkitBackgroundClip: "text",
                backgroundClip: "text",
              }}
              initial={{ backgroundPositionX: "-120%" }}
              animate={{ backgroundPositionX: "120%" }}
              transition={{ duration: 1.6, delay: 1.0, ease: "easeInOut" }}
            >
              {"Create\u00A0anything\u00A0you\u00A0can\u00A0imagine"}
            </motion.span>
          )}
        </div>

        <motion.p
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.35, ease: "easeOut" }}
          className="text-center text-sm text-muted-foreground sm:text-[15px]"
        >
          Research the live web. Build real projects. Host them instantly.
        </motion.p>

        {/* ------------------- Feature cards (3 + 2, Z.ai grid) ------------------ */}
        <motion.div
          className="grid w-full grid-cols-2 gap-2.5 sm:grid-cols-3"
          initial="hidden"
          animate="show"
          variants={staggerContainer(0.07, 0.5)}
        >
          {CARDS.map((card) => {
            const Icon = card.icon;
            return (
              <motion.button
                key={card.id}
                type="button"
                variants={cardItem}
                whileHover={isTouch ? undefined : "hover"}
                whileTap={isTouch ? undefined : { scale: 0.98 }}
                onClick={() => activateCard(card)}
                className={cn(
                  "group flex flex-col items-start gap-3 rounded-2xl border border-transparent bg-secondary p-4 text-left transition-colors duration-200 hover:border-ring hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  touchPress,
                )}
                aria-label={`${card.label} — start now`}
              >
                <motion.span
                  variants={cardIcon}
                  className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-background text-foreground/70 shadow-sm transition-colors duration-200 group-hover:text-foreground"
                >
                  <Icon className="size-[18px]" aria-hidden />
                </motion.span>
                <span className="block text-[13px] font-semibold text-foreground/95">
                  {card.label}
                </span>
              </motion.button>
            );
          })}
        </motion.div>
      </div>

      {/* ------------------------------ Composer ------------------------------ */}
      <motion.div
        initial={{ opacity: 0, y: 22, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.55, delay: 0.55, ease: EASE }}
        /* Bottom padding clears the iOS/Android gesture bar via safe-area. */
        className="relative shrink-0 px-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:px-4 sm:pb-5"
      >
        <ChatInput
          draft={draft}
          onDraftChange={onDraftChange}
          isStreaming={isStreaming}
          onSend={onSend}
          onStop={onStop}
          variant="home"
        />
      </motion.div>
    </div>
  );
}

export default HomeView;

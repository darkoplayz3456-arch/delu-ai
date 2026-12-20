"use client";

import { motion, type Variants } from "framer-motion";
import { AppWindow, Globe, ImageIcon, TerminalSquare } from "lucide-react";
import ChatInput from "@/components/agent/ChatInput";
import type { AttachmentRef } from "@/lib/types";
import { EASE, springSnappy, springSoft, staggerContainer } from "@/lib/motion";

const SUGGESTIONS: { icon: typeof Globe; title: string; desc: string; prompt: string }[] = [
  {
    icon: AppWindow,
    title: "Build an app",
    desc: "Real files, live preview, deployable output.",
    prompt:
      "Build a polished web app for me: write the real files in the workspace, run and test them in the sandbox, then make the result previewable.",
  },
  {
    icon: Globe,
    title: "Research the web",
    desc: "Live searches with sourced answers.",
    prompt:
      "Research a topic for me on the live web: run several searches, read the best sources, and deliver a sharp summary with citations.",
  },
  {
    icon: ImageIcon,
    title: "Generate images",
    desc: "Describe it — I will render it.",
    prompt:
      "Generate an image for me. I will describe the subject and style; render it and save it to my workspace.",
  },
  {
    icon: TerminalSquare,
    title: "Terminal & VM",
    desc: "Your own persistent Linux VM.",
    prompt:
      "Use my VM: run a few shell commands to inspect the workspace, install what you need, and show me the results.",
  },
];

// Word-level hero reveal: each word rises and un-blurs in sequence.
const HERO_WORDS = ["Create", "anything", "you", "can", "imagine."];

const heroWord: Variants = {
  hidden: { opacity: 0, y: 16, filter: "blur(6px)" },
  show: { opacity: 1, y: 0, filter: "blur(0px)", transition: { duration: 0.5, ease: EASE } },
};

// Suggestion card entrance (staggered by the grid) + hover-lift gesture label.
const cardVariants: Variants = {
  hidden: { opacity: 0, y: 14 },
  show: { opacity: 1, y: 0, transition: { duration: 0.4, ease: "easeOut" } },
  hover: { y: -3, transition: springSnappy },
};

// Card icon micro-motion, triggered by the card's whileHover="hover" label.
const cardIconVariants: Variants = {
  show: { rotate: 0, scale: 1, transition: springSnappy },
  hover: { rotate: -8, scale: 1.12, transition: springSnappy },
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
  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto">
      {/* Near-black stage with the signature dot-grid field fading at the edges */}
      <motion.div
        className="dot-grid"
        aria-hidden
        initial={{ opacity: 0, scale: 1.02 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.9, ease: "easeOut" }}
      />

      <div className="relative mx-auto flex w-full max-w-3xl flex-1 flex-col items-center justify-center gap-8 px-4 pb-6 pt-12 sm:gap-10 sm:pt-16">
        <motion.p
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: "easeOut" }}
          className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.22em] text-muted-foreground sm:text-[11px]"
        >
          <motion.span
            className="size-1.5 rounded-full bg-brand"
            aria-hidden
            animate={{ scale: [1, 1.7, 1], opacity: [1, 0.6, 1] }}
            transition={{ duration: 2.4, repeat: Infinity, ease: "easeInOut" }}
          />
          Your personal autonomous agent
        </motion.p>

        <motion.h1
          initial="hidden"
          animate="show"
          variants={staggerContainer(0.07, 0.08)}
          className="font-serif-display text-center text-[clamp(2.2rem,6vw,3.5rem)] font-semibold leading-[1.12] tracking-[-0.02em] text-foreground"
        >
          {HERO_WORDS.map((word, i) => (
            <motion.span key={word} className="inline-block" variants={heroWord}>
              {word}
              {i < HERO_WORDS.length - 1 ? "\u00A0" : ""}
            </motion.span>
          ))}
        </motion.h1>

        <motion.p
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.06, ease: "easeOut" }}
          className="text-center text-sm text-muted-foreground sm:text-[15px]"
        >
          Research the live web. Build real projects. Run your own VM.
        </motion.p>

        <motion.div
          className="grid w-full grid-cols-2 gap-3 lg:grid-cols-4"
          initial="hidden"
          animate="show"
          variants={staggerContainer(0.05, 0.1)}
        >
          {SUGGESTIONS.map((c, i) => {
            const Icon = c.icon;
            return (
              <motion.button
                key={c.title}
                type="button"
                variants={cardVariants}
                whileHover="hover"
                whileTap={{ scale: 0.985 }}
                transition={springSoft}
                onClick={() => onDraftChange(c.prompt)}
                className="group flex flex-col gap-3 rounded-2xl border border-border bg-card p-5 text-left transition-colors duration-200 hover:border-[#333338] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={`${c.title} — ${c.desc}`}
              >
                <motion.span
                  variants={cardIconVariants}
                  className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-secondary text-muted-foreground transition-colors group-hover:text-foreground"
                >
                  <Icon className="size-4" aria-hidden />
                </motion.span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-foreground">
                    {c.title}
                  </span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                    {c.desc}
                  </span>
                </span>
              </motion.button>
            );
          })}
        </motion.div>
      </div>

      <motion.div
        initial={{ opacity: 0, y: 18 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, delay: 0.15, ease: "easeOut" }}
        className="relative shrink-0 pb-6"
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

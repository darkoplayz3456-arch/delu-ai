"use client";

/**
 * HomeView — the bolt.new-style landing for a new chat.
 * Quiet neutral-dark hero: status pill, word-by-word headline with a single
 * shimmer sweep masked to the text, a 2x2 suggestion-card grid, a plain mono
 * capability strip, and the same composer ChatInput (variant="home") used in
 * chat — so the send contract stays identical:
 * { draft, onDraftChange, isStreaming, onSend, onStop } from ChatApp.
 */

import { motion, useReducedMotion, type Variants } from "framer-motion";
import { AppWindow, Bug, FileSearch, Globe } from "lucide-react";
import ChatInput from "@/components/agent/ChatInput";
import type { AttachmentRef } from "@/lib/types";
import { EASE, LiveDot, springSnappy, staggerContainer } from "@/lib/motion";

/* ----------------------------- Suggestion cards ----------------------------- */

const SUGGESTIONS: { icon: typeof Globe; title: string; desc: string; prompt: string }[] = [
  {
    icon: AppWindow,
    title: "Build an Android app",
    desc: "Plan the screens, write real files, ship a debug APK.",
    prompt:
      "Build a polished Android app for me: plan the screens, write the real project files in the workspace, build a debug APK in the VM and hand me the download.",
  },
  {
    icon: FileSearch,
    title: "Research + report",
    desc: "Live web search, sharp sources, a cited report.",
    prompt:
      "Research a topic for me on the live web: run several searches, read the best sources, and deliver a sharp report with citations.",
  },
  {
    icon: Globe,
    title: "Web app with preview",
    desc: "Real project files and a live preview in your VM.",
    prompt:
      "Build a web app for me: write the real files, start a dev server in the VM so I can preview it live, then verify everything works.",
  },
  {
    icon: Bug,
    title: "Fix my code",
    desc: "Find the root cause, patch it, verify it runs.",
    prompt:
      "I will paste my code and the error. Find the root cause, fix it in the workspace, and verify the fix by running it in the sandbox.",
  },
];

/* ------------------------------ Capability strip ----------------------------- */

const CAPABILITIES = ["Live internet", "Real Linux VM", "Files & builds", "Image gen", "Plugins"];

/* --------------------------------- Motion ----------------------------------- */

// Word-level hero reveal: each word rises and un-blurs in sequence.
const HERO_WORDS = ["What", "should", "we", "build", "today?"];

const heroWord: Variants = {
  hidden: { opacity: 0, y: 18, filter: "blur(7px)" },
  show: { opacity: 1, y: 0, filter: "blur(0px)", transition: { duration: 0.55, ease: EASE } },
};

// Suggestion card: rise + settle on entrance, quiet lift on hover.
const cardItem: Variants = {
  hidden: { opacity: 0, y: 14 },
  show: { opacity: 1, y: 0, transition: { duration: 0.45, ease: EASE } },
  hover: { y: -2, transition: springSnappy },
};

// Card icon micro-motion, triggered by the card's whileHover="hover".
const cardIcon: Variants = {
  show: { scale: 1 },
  hover: { scale: 1.08, transition: springSnappy },
};

const capItem: Variants = {
  hidden: { opacity: 0, y: 8 },
  show: { opacity: 1, y: 0, transition: { duration: 0.4, ease: EASE } },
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

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto">
      {/* -------- Ambient backdrop: dot-grid + one subtle white top glow -------- */}
      <motion.div
        className="dot-grid"
        aria-hidden
        initial={{ opacity: 0, scale: 1.03 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 1, ease: "easeOut" }}
      />
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-[420px]"
        style={{
          background:
            "radial-gradient(ellipse 60% 55% at 50% 0%, rgba(250, 250, 250, 0.05), transparent 70%)",
        }}
        aria-hidden
      />

      {/* ------------------------------- Hero -------------------------------- */}
      <div className="relative mx-auto flex w-full max-w-3xl flex-1 flex-col items-center justify-center gap-7 px-4 pb-4 pt-10 sm:gap-8 sm:pt-14">
        <motion.p
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: "easeOut" }}
          className="flex items-center gap-2 rounded-full border border-border bg-card/60 px-3 py-1 font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground backdrop-blur sm:text-[11px]"
        >
          <LiveDot tone="green" />
          Your personal autonomous agent
        </motion.p>

        {/* Headline + one-time shimmer sweep masked to the text */}
        <div className="relative">
          <motion.h1
            initial="hidden"
            animate="show"
            variants={staggerContainer(0.08, 0.05)}
            className="font-serif-display text-center text-[clamp(2.3rem,6.5vw,3.6rem)] font-semibold leading-[1.1] tracking-[-0.02em] text-foreground"
          >
            {HERO_WORDS.map((word, i) => (
              <motion.span key={word} className="inline-block" variants={heroWord}>
                {word === "build" ? (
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
              className="font-serif-display pointer-events-none absolute inset-0 select-none bg-no-repeat text-center text-[clamp(2.3rem,6.5vw,3.6rem)] font-semibold leading-[1.1] tracking-[-0.02em] text-transparent"
              style={{
                backgroundImage:
                  "linear-gradient(105deg, transparent 42%, rgba(255, 255, 255, 0.55) 50%, transparent 58%)",
                backgroundSize: "220% 100%",
                WebkitBackgroundClip: "text",
                backgroundClip: "text",
              }}
              initial={{ backgroundPositionX: "-120%" }}
              animate={{ backgroundPositionX: "120%" }}
              transition={{ duration: 1.6, delay: 1.0, ease: "easeInOut" }}
            >
              {"What\u00A0should\u00A0we\u00A0build\u00A0today?"}
            </motion.span>
          )}
        </div>

        <motion.p
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.35, ease: "easeOut" }}
          className="text-center text-sm text-muted-foreground sm:text-[15px]"
        >
          Research the live web. Build real projects. Run your own VM.
        </motion.p>

        {/* ---------------------- Suggestion cards (2x2) ---------------------- */}
        <motion.div
          className="grid w-full grid-cols-1 gap-2.5 sm:grid-cols-2"
          initial="hidden"
          animate="show"
          variants={staggerContainer(0.07, 0.5)}
        >
          {SUGGESTIONS.map((c) => {
            const Icon = c.icon;
            return (
              <motion.button
                key={c.title}
                type="button"
                variants={cardItem}
                whileHover="hover"
                whileTap={{ scale: 0.98 }}
                onClick={() => onDraftChange(c.prompt)}
                className="group flex items-start gap-3 rounded-xl border border-border bg-card/60 p-4 text-left transition-colors duration-200 hover:border-[#3f3f46] hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={`${c.title} — start a chat`}
              >
                <motion.span
                  variants={cardIcon}
                  className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-secondary text-muted-foreground transition-colors duration-200 group-hover:border-[#3f3f46] group-hover:text-foreground"
                >
                  <Icon className="size-4" aria-hidden />
                </motion.span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-semibold text-foreground/95">{c.title}</span>
                  <span className="mt-0.5 block truncate text-[11px] leading-snug text-muted-foreground">
                    {c.desc}
                  </span>
                </span>
              </motion.button>
            );
          })}
        </motion.div>

        {/* ------------------------ Capability strip ------------------------ */}
        <motion.div
          className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1.5 font-mono text-[11px] text-muted-foreground sm:text-[12px]"
          initial="hidden"
          animate="show"
          variants={staggerContainer(0.05, 0.85)}
        >
          {CAPABILITIES.map((label, i) => (
            <motion.span key={label} variants={capItem} className="inline-flex items-center gap-2">
              <span>{label}</span>
              {i < CAPABILITIES.length - 1 && (
                <motion.span
                  className="size-1 rounded-full bg-muted-foreground/40"
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  transition={{ duration: 0.3, delay: 1 + i * 0.05, ease: EASE }}
                  aria-hidden
                />
              )}
            </motion.span>
          ))}
        </motion.div>
      </div>

      {/* ------------------------------ Composer ------------------------------ */}
      <motion.div
        initial={{ opacity: 0, y: 22, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.55, delay: 0.55, ease: EASE }}
        className="relative shrink-0 px-3 pb-5 sm:px-4"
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

"use client";

/**
 * HomeView — the bolt.new-style landing for a new chat.
 * Big animated headline, drifting gradient orbs, staggered suggestion chips
 * that morph on hover, a capability strip, and the same composer ChatInput
 * (variant="home") used in chat — so the send contract stays identical:
 * { draft, onDraftChange, isStreaming, onSend, onStop } from ChatApp.
 */

import { motion, type Variants } from "framer-motion";
import {
  AppWindow,
  Bug,
  FileSearch,
  Globe,
  ImageIcon,
  Plug,
  Server,
  Sparkles,
  Wrench,
} from "lucide-react";
import ChatInput from "@/components/agent/ChatInput";
import type { AttachmentRef } from "@/lib/types";
import { EASE, DriftOrb, LiveDot, morphChip, springSnappy, springSoft, staggerContainer } from "@/lib/motion";

/* ----------------------------- Suggestion chips ----------------------------- */

const SUGGESTIONS: { icon: typeof Globe; title: string; prompt: string }[] = [
  {
    icon: AppWindow,
    title: "Build an Android app",
    prompt:
      "Build a polished Android app for me: plan the screens, write the real project files in the workspace, build a debug APK in the VM and hand me the download.",
  },
  {
    icon: FileSearch,
    title: "Research + report",
    prompt:
      "Research a topic for me on the live web: run several searches, read the best sources, and deliver a sharp report with citations.",
  },
  {
    icon: Globe,
    title: "Web app with preview",
    prompt:
      "Build a web app for me: write the real files, start a dev server in the VM so I can preview it live, then verify everything works.",
  },
  {
    icon: Bug,
    title: "Fix my code",
    prompt:
      "I will paste my code and the error. Find the root cause, fix it in the workspace, and verify the fix by running it in the sandbox.",
  },
];

/* ------------------------------ Capability strip ----------------------------- */

const CAPABILITIES: { icon: typeof Globe; label: string }[] = [
  { icon: Globe, label: "Live internet" },
  { icon: Server, label: "Real Linux VM" },
  { icon: Wrench, label: "Files & builds" },
  { icon: ImageIcon, label: "Image gen" },
  { icon: Plug, label: "Plugins" },
];

/* --------------------------------- Motion ----------------------------------- */

// Word-level hero reveal: each word rises and un-blurs in sequence.
const HERO_WORDS = ["What", "should", "we", "build", "today?"];

const heroWord: Variants = {
  hidden: { opacity: 0, y: 18, filter: "blur(7px)" },
  show: { opacity: 1, y: 0, filter: "blur(0px)", transition: { duration: 0.55, ease: EASE } },
};

// Suggestion chip icon micro-motion, triggered by the chip's whileHover="hover".
const chipIcon: Variants = {
  show: { rotate: 0, scale: 1 },
  hover: { rotate: -9, scale: 1.14, transition: springSnappy },
};

// Chip trailing arrow — slides in on hover.
const chipArrow: Variants = {
  show: { opacity: 0, x: -6, width: 0 },
  hover: { opacity: 1, x: 0, width: "auto", transition: springSnappy },
};

const capItem: Variants = {
  hidden: { opacity: 0, y: 10 },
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
  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto">
      {/* ---------- Ambient backdrop: dot-grid + drifting brand orbs ---------- */}
      <motion.div
        className="dot-grid"
        aria-hidden
        initial={{ opacity: 0, scale: 1.03 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 1, ease: "easeOut" }}
      />
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
        <DriftOrb
          className="absolute -top-20 left-[8%] size-72 rounded-full bg-[#e0763c]/14 blur-3xl sm:size-96"
          drift={46}
          duration={16}
        />
        <DriftOrb
          className="absolute right-[4%] top-[24%] size-64 rounded-full bg-[#b34d1f]/12 blur-3xl sm:size-80"
          drift={54}
          duration={19}
          delay={2}
        />
        <DriftOrb
          className="absolute bottom-[6%] left-[30%] size-72 rounded-full bg-[#e0763c]/8 blur-3xl"
          drift={38}
          duration={22}
          delay={5}
          opacity={[0.4, 0.7, 0.4]}
        />
        {/* horizon line */}
        <motion.div
          className="absolute inset-x-0 top-1/3 h-px bg-gradient-to-r from-transparent via-[#e0763c]/15 to-transparent"
          initial={{ scaleX: 0.6, opacity: 0 }}
          animate={{ scaleX: 1, opacity: 1 }}
          transition={{ duration: 1.2, ease: EASE }}
        />
      </div>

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

        <motion.p
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.35, ease: "easeOut" }}
          className="text-center text-sm text-muted-foreground sm:text-[15px]"
        >
          Research the live web. Build real projects. Run your own VM.
        </motion.p>

        {/* ------------------------ Suggestion chips ------------------------ */}
        <motion.div
          className="flex w-full flex-wrap justify-center gap-2.5"
          initial="hidden"
          animate="show"
          variants={staggerContainer(0.06, 0.45)}
        >
          {SUGGESTIONS.map((c) => {
            const Icon = c.icon;
            return (
              <motion.button
                key={c.title}
                type="button"
                variants={morphChip}
                whileHover="hover"
                whileTap={{ scale: 0.96 }}
                transition={springSoft}
                onClick={() => onDraftChange(c.prompt)}
                className="group flex items-center gap-2 rounded-full border border-border bg-card/80 py-2 pl-3 pr-3.5 text-left backdrop-blur transition-colors duration-200 hover:border-[#333338] hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={`${c.title} — start a chat`}
              >
                <motion.span
                  variants={chipIcon}
                  className="flex size-6 shrink-0 items-center justify-center rounded-md border border-border bg-secondary text-muted-foreground transition-colors group-hover:border-brand/40 group-hover:text-brand"
                >
                  <Icon className="size-3.5" aria-hidden />
                </motion.span>
                <span className="text-[13px] font-medium text-foreground/90">{c.title}</span>
                <motion.span variants={chipArrow} className="overflow-hidden" aria-hidden>
                  <Sparkles className="size-3.5 text-brand" />
                </motion.span>
              </motion.button>
            );
          })}
        </motion.div>

        {/* ------------------------ Capability strip ------------------------ */}
        <motion.div
          className="flex flex-wrap items-center justify-center gap-x-1 gap-y-1.5"
          initial="hidden"
          animate="show"
          variants={staggerContainer(0.05, 0.8)}
        >
          {CAPABILITIES.map(({ icon: Icon, label }, i) => (
            <motion.span key={label} variants={capItem} className="inline-flex items-center">
              <motion.span
                whileHover={{ y: -2, transition: springSnappy }}
                className="flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground sm:text-[12px]"
              >
                <Icon className="size-3.5 text-brand/80" aria-hidden />
                {label}
              </motion.span>
              {i < CAPABILITIES.length - 1 && (
                <motion.span
                  className="size-1 rounded-full bg-muted-foreground/40"
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  transition={{ duration: 0.3, delay: 0.95 + i * 0.05, ease: EASE }}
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
        <motion.p
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.6, delay: 0.95 }}
          className="mt-2.5 text-center font-mono text-[10px] uppercase tracking-[0.16em] text-faint"
        >
          PhysiX Cloud · owned by Chauhan Muzammil
        </motion.p>
      </motion.div>
    </div>
  );
}

export default HomeView;

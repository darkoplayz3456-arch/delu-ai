"use client";

import Image from "next/image";
import { motion } from "framer-motion";
import { LayoutTemplate, PenLine, BarChart3, Presentation, Palette, BookOpenCheck, Bug, Wand2 } from "lucide-react";
import ChatInput from "@/components/agent/ChatInput";
import type { AttachmentRef } from "@/lib/types";

const CARDS: { image: string; label: string; icon: typeof PenLine; prompt: string }[] = [
  {
    image: "/images/card-fullstack.jpg",
    label: "Full-Stack",
    icon: LayoutTemplate,
    prompt:
      "Build a polished full-stack style web app with a real frontend: write index.html, styles.css and app.js in the workspace, test it in the sandbox, and make it previewable.",
  },
  {
    image: "/images/card-code-debug.jpg",
    label: "Code & Debug",
    icon: Bug,
    prompt:
      "Fix and ship my code: I'll describe the error or paste the file, you plan the fix, patch real files in the workspace, run them in the sandbox, and self-heal until everything works.",
  },
  {
    image: "/images/card-refactor.jpg",
    label: "Refactor & Modernize",
    icon: Wand2,
    prompt:
      "Refactor my messy legacy code into clean typed modules: restructure it, add tests, keep behavior identical, and give me a short migration summary.",
  },
  {
    image: "/images/card-writing.jpg",
    label: "Writing",
    icon: PenLine,
    prompt:
      "Research the topic I give you on the live web and write a sharp, well-structured document with real sources cited.",
  },
  {
    image: "/images/card-data.jpg",
    label: "Data & Charts",
    icon: BarChart3,
    prompt:
      "Take a dataset or CSV, crunch it with Python in the sandbox, and build a clean HTML dashboard with charts from the real results.",
  },
  {
    image: "/images/card-decks.jpg",
    label: "Slides & Decks",
    icon: Presentation,
    prompt:
      "Create a professional dark-themed slide deck as a self-contained HTML presentation with keyboard navigation.",
  },
  {
    image: "/images/card-design.jpg",
    label: "Design",
    icon: Palette,
    prompt:
      "Design a striking landing page with bold typography, smooth animations and a cohesive color system. Write the real files.",
  },
  {
    image: "/images/card-research.jpg",
    label: "Deep Research",
    icon: BookOpenCheck,
    prompt:
      "Do deep research on a topic: plan it, run multiple web searches, read the best pages, and deliver a sourced report.",
  },
];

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
      {/* Ambient atmosphere: floating orbs + animated film-grain (decorative) */}
      <div className="oc-orb oc-anim-float h-[420px] w-[420px] -top-24 -left-24" aria-hidden />
      <div
        className="oc-orb-2 oc-anim-float-slow h-[380px] w-[380px] top-1/3 -right-32"
        aria-hidden
      />
      <div className="oc-noise" aria-hidden />

      <div className="hero-dots" aria-hidden />

      <div className="relative mx-auto flex w-full max-w-3xl flex-1 flex-col items-center justify-center gap-9 px-4 pb-6 pt-10 sm:gap-10 sm:pt-14">
        <motion.p
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: "easeOut" }}
          className="font-mono text-[10px] uppercase tracking-[0.22em] text-primary/80 sm:text-[11px]"
        >
          The open alternative to OpenCode &amp; Claude Code
        </motion.p>
        <motion.h1
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: "easeOut" }}
          className="oc-gradient-text hero-serif text-center text-4xl leading-[1.08] sm:text-5xl lg:text-[3.4rem]"
        >
          Create anything
          <br />
          you can imagine
        </motion.h1>

        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.08, ease: "easeOut" }}
          className="grid w-full grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-3"
        >
          {CARDS.map((c, i) => {
            const Icon = c.icon;
            return (
              <motion.button
                key={c.label}
                type="button"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.35, delay: 0.12 + i * 0.05, ease: "easeOut" }}
                onClick={() => onDraftChange(c.prompt)}
                className="group flex min-w-0 flex-col items-center gap-2.5 text-center focus-visible:outline-none"
                aria-label={`Start a ${c.label} task`}
              >
                <span className="glow-card-hover block w-full overflow-hidden rounded-2xl border bg-card shadow-sm transition-all duration-200 group-hover:-translate-y-0.5 group-hover:scale-[1.02] group-hover:border-primary/40">
                  <Image
                    src={c.image}
                    alt={c.label}
                    width={576}
                    height={432}
                    priority={i < 3}
                    className="aspect-[4/3] w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                  />
                </span>
                <span className="flex items-center gap-1.5 text-sm font-medium text-foreground/90 transition-colors group-hover:text-foreground">
                  <Icon className="size-3.5 text-muted-foreground" aria-hidden />
                  {c.label}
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

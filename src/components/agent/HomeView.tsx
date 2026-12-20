"use client";

import { motion } from "framer-motion";
import { AppWindow, Globe, ImageIcon, TerminalSquare } from "lucide-react";
import ChatInput from "@/components/agent/ChatInput";
import type { AttachmentRef } from "@/lib/types";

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
      <div className="dot-grid" aria-hidden />

      <div className="relative mx-auto flex w-full max-w-3xl flex-1 flex-col items-center justify-center gap-8 px-4 pb-6 pt-12 sm:gap-10 sm:pt-16">
        <motion.p
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: "easeOut" }}
          className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.22em] text-muted-foreground sm:text-[11px]"
        >
          <span className="size-1.5 rounded-full bg-brand" aria-hidden />
          Your personal autonomous agent
        </motion.p>

        <motion.h1
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: "easeOut" }}
          className="font-serif-display text-center text-[clamp(2.2rem,6vw,3.5rem)] font-semibold leading-[1.12] tracking-[-0.02em] text-foreground"
        >
          Create anything you can imagine.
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
        >
          {SUGGESTIONS.map((c, i) => {
            const Icon = c.icon;
            return (
              <motion.button
                key={c.title}
                type="button"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{
                  duration: 0.35,
                  delay: 0.1 + Math.min(i * 0.02, 0.3),
                  ease: "easeOut",
                }}
                onClick={() => onDraftChange(c.prompt)}
                className="group flex flex-col gap-3 rounded-2xl border border-border bg-card p-5 text-left transition-all duration-200 hover:-translate-y-0.5 hover:border-[#333338] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={`${c.title} — ${c.desc}`}
              >
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-secondary text-muted-foreground transition-colors group-hover:text-foreground">
                  <Icon className="size-4" aria-hidden />
                </span>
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

"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronRight,
  Copy,
  FileText,
  Loader2,
  Sparkles,
  X,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import {
  ShimmerText,
  TypingDots,
  springPop,
  staggerContainer,
  staggerItem,
} from "@/lib/motion";
import { derivePlanFromMessages } from "@/lib/types";
import type { StoredMessage, ToolCallInfo } from "@/lib/types";
import Markdown from "@/components/agent/Markdown";
import ToolCallCard from "@/components/agent/ToolCallCard";
import PlanPanel from "@/components/agent/PlanPanel";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// ---------------------------------------------------------------------------
// z.ai-style activity feed: a quiet "⚡ Ran 2 commands ›" text row that expands
// into a tree of individual actions — no boxes, no borders, just like the
// reference UI.
// ---------------------------------------------------------------------------

const COMMAND_TOOLS = new Set(["run_javascript", "run_python", "run_shell", "install_packages"]);

interface Activity {
  commands: number;
  searches: number;
  pages: number;
  zips: number;
  filesRead: number;
  filesWritten: number;
  writtenNames: string[];
}

function collectWrittenFiles(toolCalls: ToolCallInfo[]): string[] {
  const names: string[] = [];
  for (const tc of toolCalls) {
    if (tc.name === "write_file") {
      try {
        const p = (JSON.parse(tc.args) as { path?: string }).path;
        if (p) names.push(p);
      } catch {
        /* ignore */
      }
    }
  }
  return [...new Set(names)];
}

function activityFromToolCalls(toolCalls: ToolCallInfo[]) {
  const a = {
    commands: 0,
    searches: 0,
    pages: 0,
    zips: 0,
    filesRead: 0,
    filesWritten: 0,
    writtenNames: [] as string[],
  };
  for (const tc of toolCalls) {
    if (COMMAND_TOOLS.has(tc.name)) a.commands++;
    else if (tc.name === "web_search") a.searches++;
    else if (tc.name === "read_web_page") a.pages++;
    else if (tc.name === "create_zip") a.zips++;
    else if (tc.name === "read_file" || tc.name === "read_workspace_file") a.filesRead++;
  }
  a.writtenNames = collectWrittenFiles(toolCalls);
  a.filesWritten = a.writtenNames.length;
  return a;
}

/** One-line human label for a tool call — shown in the expanded tree. */
function toolCallLabel(tc: ToolCallInfo): string {
  try {
    const a = JSON.parse(tc.args) as Record<string, unknown>;
    const str = (v: unknown) => (typeof v === "string" ? v : "");
    const clip = (s: string, n = 64) => (s.length > n ? `${s.slice(0, n)}…` : s);
    switch (tc.name) {
      case "run_shell":
        return clip(str(a.command ?? a.cmd).replace(/\s+/g, " ")) || "shell command";
      case "run_javascript":
      case "run_python": {
        const code = str(a.code);
        return clip(code.replace(/\s+/g, " ")) || `${tc.name}()`;
      }
      case "install_packages": {
        const pkgs = Array.isArray(a.packages) ? a.packages.map(String).join(", ") : "";
        return `install ${clip(pkgs)}`.trim();
      }
      case "write_file":
        return clip(str(a.path)) || "write file";
      case "read_file":
      case "read_workspace_file":
        return clip(str(a.path ?? a.file_id)) || "read file";
      case "list_workspace_files":
        return "list workspace files";
      case "web_search":
        return clip(str(a.query).replace(/\s+/g, " ")) || "web search";
      case "read_web_page":
        return clip(str(a.url).replace(/^https?:\/\/(www\.)?/, "")) || "read page";
      case "generate_image":
        return clip(str(a.prompt).replace(/\s+/g, " ")) || "generate image";
      case "create_zip":
        return `${str(a.name) || "archive"}.zip`;
      case "publish_website":
        return `publish ${str(a.slug) ? `/s/${str(a.slug)}` : "site"}`;
      case "update_plan":
        return "update plan";
      case "plugin_call":
        return `${str(a.plugin)}.${str(a.action)}`;
      case "spawn_agent":
        return `spawn ${str(a.agent) || "sub-agent"}`;
      case "save_memory":
        return "save memory";
      default:
        return clip(tc.name.replace(/_/g, " ")) || tc.name;
    }
  } catch {
    return tc.name;
  }
}

function ToolTreeRow({
  toolCalls,
  streaming,
}: {
  toolCalls: ToolCallInfo[];
  streaming: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [openItem, setOpenItem] = useState<string | null>(null);

  const activity = useMemo(() => activityFromToolCalls(toolCalls), [toolCalls]);
  const items: string[] = [];
  if (activity.commands)
    items.push(`Ran ${activity.commands} command${activity.commands === 1 ? "" : "s"}`);
  if (activity.searches)
    items.push(`Searched the web ${activity.searches}×`);
  if (activity.pages)
    items.push(`Read ${activity.pages} page${activity.pages === 1 ? "" : "s"}`);
  if (activity.filesWritten)
    items.push(`Wrote ${activity.filesWritten} file${activity.filesWritten === 1 ? "" : "s"}`);
  if (activity.filesRead)
    items.push(`Explored ${activity.filesRead} file${activity.filesRead === 1 ? "" : "s"}`);
  if (activity.zips)
    items.push(`Built ${activity.zips} ZIP${activity.zips === 1 ? "" : "s"}`);
  if (!items.length) items.push("Worked");

  // While streaming with no summary yet, show a quiet "Working…" row.
  const runningCount = toolCalls.filter((tc) => tc.result === undefined || tc.ok === undefined).length;

  return (
    <div className="min-w-0">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="group flex max-w-full items-center gap-2 rounded-lg py-1.5 text-left text-[13.5px] text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-expanded={expanded}
        aria-label="Agent activity — expand to see what Android Agent did"
      >
        <Zap
          className={cn(
            "size-3.5 shrink-0",
            streaming ? "animate-pulse text-foreground/80" : "text-muted-foreground",
          )}
          aria-hidden
        />
        <span className="min-w-0 truncate">{items.join(", ")}</span>
        {streaming && runningCount > 0 && (
          <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" aria-hidden />
        )}
        <ChevronRight
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground/70 transition-transform duration-200",
            expanded && "rotate-90",
          )}
          aria-hidden
        />
      </button>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: "easeOut" }}
            className="overflow-hidden"
          >
            <motion.div
              className="relative ml-[7px] mt-1 space-y-px border-l border-border pl-1"
              variants={staggerContainer(0.08)}
              initial="hidden"
              animate="show"
            >
              {toolCalls.map((tc, i) => {
                const isRunning = tc.result === undefined || tc.ok === undefined;
                const last = i === toolCalls.length - 1;
                const open = openItem === tc.id;
                return (
                  <motion.div key={tc.id} variants={staggerItem} className="relative">
                    <button
                      type="button"
                      onClick={() => setOpenItem(open ? null : tc.id)}
                      className="flex w-full items-center gap-2 rounded-md py-1.5 pr-2 text-left text-[13px] text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      aria-expanded={open}
                    >
                      {/* horizontal connector tick */}
                      <span
                        className={cn(
                          "absolute left-[-1px] top-1/2 h-px w-3 -translate-y-1/2 bg-border",
                          last && "h-[1px]",
                        )}
                        aria-hidden
                      />
                      <span className="flex size-4 shrink-0 items-center justify-center">
                        {isRunning ? (
                          <Loader2 className="size-3 animate-spin text-foreground/80" aria-hidden />
                        ) : tc.ok === false ? (
                          <X className="size-3 text-destructive/80" aria-hidden />
                        ) : (
                          <span className="size-[5px] rounded-full bg-muted-foreground/50" aria-hidden />
                        )}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{toolCallLabel(tc)}</span>
                    </button>

                    <AnimatePresence initial={false}>
                      {open && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: 0.2, ease: "easeOut" }}
                          className="overflow-hidden"
                        >
                          <div className="ml-5 pb-2 pr-1">
                            <ToolCallCard call={tc} />
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </motion.div>
                );
              })}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Thought Process — z.ai-style collapsible reasoning block. Streams live while
// Deep Think runs, then folds into a quiet "Thought Process ›" chip.
// ---------------------------------------------------------------------------

function ThoughtProcessBlock({
  thinking,
  live,
}: {
  thinking: string;
  /** True while the model is actively streaming its reasoning right now. */
  live: boolean;
}) {
  const [expanded, setExpanded] = useState(live);
  // Auto-open while live reasoning starts; auto-collapse once the answer
  // begins (live flips false) — exactly like the reference UI. Uses the
  // React "adjust state during render" pattern to avoid effect cascades.
  const [prevLive, setPrevLive] = useState(live);
  if (live !== prevLive) {
    setPrevLive(live);
    setExpanded(live);
  }

  if (!thinking.trim()) return null;

  return (
    <div className="min-w-0">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex max-w-full items-center gap-2 rounded-lg py-1.5 text-left text-[13.5px] text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-expanded={expanded}
        aria-label="Thought process — expand to see the reasoning"
      >
        <Sparkles className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <span>Thought Process</span>
        <ChevronRight
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground/70 transition-transform duration-200",
            expanded && "rotate-90",
          )}
          aria-hidden
        />
      </button>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: "easeOut" }}
            className="overflow-hidden"
          >
            <div className="ml-[7px] border-l border-border pl-4">
              <p className="whitespace-pre-wrap break-words py-1 text-[13.5px] leading-relaxed text-muted-foreground/85">
                {thinking}
              </p>
              {live && (
                <p
                  className="animate-[shimmer_1.8s_linear_infinite] bg-gradient-to-r from-muted-foreground/50 via-foreground to-muted-foreground/50 bg-[length:200%_100%] bg-clip-text pb-1 text-[13.5px] font-medium text-transparent"
                >
                  Thinking&hellip;
                </p>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function ThinkingIndicator() {
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={springPop}
      className="flex items-center gap-2 py-1"
      aria-label="Android Agent is thinking"
    >
      <Sparkles className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <ShimmerText className="text-[13.5px] font-medium">Thinking&hellip;</ShimmerText>
      <TypingDots className="text-muted-foreground" />
    </motion.div>
  );
}

function AttachmentChip({ attachment }: { attachment: import("@/lib/types").AttachmentRef }) {
  if (attachment.kind === "image") {
    return (
      <a
        href={`/api/files/${attachment.fileId}/raw`}
        target="_blank"
        rel="noopener noreferrer"
        className="block overflow-hidden rounded-lg border"
        aria-label={`Open image ${attachment.name}`}
      >
        <img
          src={`/api/files/${attachment.fileId}/raw`}
          alt={attachment.name}
          className="size-16 object-cover"
        />
      </a>
    );
  }
  if (attachment.kind === "video") {
    return (
      <span className="flex flex-col gap-1 rounded-lg border p-2">
        <video
          src={`/api/files/${attachment.fileId}/raw`}
          controls
          preload="metadata"
          className="max-h-48 w-56 rounded-md bg-black"
          aria-label={`Video attachment ${attachment.name}`}
        />
        <span className="max-w-56 truncate px-0.5 text-[11px] text-muted-foreground">
          {attachment.name} · {formatBytes(attachment.size)}
        </span>
      </span>
    );
  }
  return (
    <span className="flex h-16 items-center gap-2 rounded-lg border bg-muted px-3">
      <FileText className="size-5 shrink-0 text-muted-foreground" aria-hidden />
      <span className="flex min-w-0 flex-col">
        <span className="max-w-40 truncate text-xs font-medium">{attachment.name}</span>
        <span className="text-[11px] text-muted-foreground">
          {attachment.kind === "zip" && attachment.entries
            ? `${attachment.entries.length} entries`
            : formatBytes(attachment.size)}
        </span>
      </span>
    </span>
  );
}

function UserMessage({ message }: { message: StoredMessage }) {
  const [copied, setCopied] = useState(false);
  const hasAttachments = !!message.attachments?.length;

  const copyMessage = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Could not copy message");
    }
  };

  return (
    <motion.div
      layout="position"
      initial={{ opacity: 0, y: 16, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={springPop}
      className="group flex flex-col items-end"
    >
      {hasAttachments && (
        <div className="mb-2 flex flex-wrap justify-end gap-2">
          {message.attachments!.map((a) => (
            <AttachmentChip key={a.fileId} attachment={a} />
          ))}
        </div>
      )}
      {message.content && (
        <div className="max-w-[85%] rounded-[22px] bg-secondary px-4 py-2.5 text-[15px] leading-relaxed text-secondary-foreground whitespace-pre-wrap break-words sm:max-w-[75%]">
          {message.content}
        </div>
      )}
      <button
        type="button"
        onClick={copyMessage}
        className="mt-0.5 flex size-7 items-center justify-center rounded-md text-muted-foreground/45 transition-all hover:bg-accent hover:text-foreground active:scale-95 sm:opacity-0 sm:group-hover:opacity-100"
        aria-label="Copy message"
      >
        {copied ? (
          <Check className="size-3.5 text-emerald-500" aria-hidden />
        ) : (
          <Copy className="size-3.5" aria-hidden />
        )}
      </button>
    </motion.div>
  );
}

function AssistantMessage({
  message,
  streaming,
  thinkingLive,
}: {
  message: StoredMessage;
  streaming: boolean;
  /** True when this message is the one currently streaming its reasoning. */
  thinkingLive: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const hasThinking = !!message.thinking?.trim();
  const empty = !message.content && !hasThinking && !(message.toolCalls?.length ?? 0);

  const copyMessage = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Could not copy message");
    }
  };

  return (
    <motion.div
      layout="position"
      initial={{ opacity: 0, y: 16, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={springPop}
      className="group flex w-full gap-1"
    >
      <div className="min-w-0 flex-1 space-y-1.5">
        {hasThinking && (
          <ThoughtProcessBlock thinking={message.thinking!} live={thinkingLive && streaming} />
        )}

        {message.toolCalls && message.toolCalls.length > 0 && (
          <ToolTreeRow toolCalls={message.toolCalls} streaming={streaming} />
        )}

        {empty && streaming && !hasThinking ? (
          <ThinkingIndicator />
        ) : (
          message.content && (
            <div className={cn("relative pt-1", streaming && "stream-glow")}>
              <Markdown content={message.content} />
              {streaming && <span className="stream-cursor" aria-hidden />}
            </div>
          )
        )}
      </div>

      {!streaming && message.content && (
        <Button
          variant="ghost"
          size="icon"
          className="size-7 shrink-0 self-start rounded-md text-muted-foreground opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100"
          onClick={copyMessage}
          aria-label="Copy message"
        >
          {copied ? (
            <Check className="size-3.5 text-emerald-500" aria-hidden />
          ) : (
            <Copy className="size-3.5" aria-hidden />
          )}
        </Button>
      )}
    </motion.div>
  );
}

function LoadingState() {
  return (
    <div className="space-y-6 px-4 py-8 sm:px-6" aria-label="Loading conversation">
      <div className="flex justify-end">
        <Skeleton className="h-11 w-2/3 max-w-md rounded-3xl" />
      </div>
      <div className="flex gap-3">
        <div className="flex-1 space-y-2.5">
          <Skeleton className="h-4 w-11/12" />
          <Skeleton className="h-4 w-9/12" />
          <Skeleton className="h-4 w-5/12" />
        </div>
      </div>
    </div>
  );
}

export function ChatMessages({
  messages,
  isStreaming,
  isThinking,
  isLoading,
}: {
  messages: StoredMessage[];
  isStreaming: boolean;
  isThinking: boolean;
  isLoading: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [stickToBottom, setStickToBottom] = useState(true);
  const [showJumpDown, setShowJumpDown] = useState(false);
  const [showJumpUp, setShowJumpUp] = useState(false);

  const plan = useMemo(() => derivePlanFromMessages(messages), [messages]);

  const scrollToBottom = useCallback((smooth = false) => {
    const el = containerRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  }, []);

  const scrollToTop = useCallback((smooth = false) => {
    const el = containerRef.current;
    if (!el) return;
    el.scrollTo({ top: 0, behavior: smooth ? "smooth" : "auto" });
  }, []);

  const handleScroll = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    setStickToBottom(distance < 150);
    setShowJumpDown(distance > 150);
    setShowJumpUp(el.scrollTop > 400);
  }, []);

  // Keep pinned to the bottom while streaming, unless the user scrolled up.
  useEffect(() => {
    if (stickToBottom) scrollToBottom();
  }, [messages, isStreaming, isThinking, stickToBottom, scrollToBottom]);

  // Jarvis voice: when a run finishes, speak the final assistant reply (if auto-speak is on).
  const wasStreaming = useRef(false);
  useEffect(() => {
    if (wasStreaming.current && !isStreaming) {
      const last = messages[messages.length - 1];
      if (last && last.role === "assistant" && last.content.trim().length > 0) {
        // strip markdown noise for a natural voice reading
        const spoken = last.content
          .replace(/```[\s\S]*?```/g, " code block. ")
          .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
          .replace(/[#*_>`~|-]+/g, " ")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 1200);
        if (spoken) window.dispatchEvent(new CustomEvent("delu-speak", { detail: { text: spoken } }));
      }
    }
    wasStreaming.current = isStreaming;
  }, [isStreaming, messages]);

  if (isLoading) {
    return (
      <div className="flex flex-1 flex-col overflow-hidden">
        <div className="flex-1 overflow-y-auto">
          <LoadingState />
        </div>
      </div>
    );
  }

  const lastId = messages.length ? messages[messages.length - 1].id : null;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={containerRef}
        onScroll={handleScroll}
        className={cn("oc-scroll flex-1 overflow-y-auto overscroll-contain")}
      >
        <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6">
          {plan && <PlanPanel tasks={plan.tasks} running={plan.running} />}
          <div className="space-y-7">
            {messages.map((m) =>
              m.role === "user" ? (
                <UserMessage key={m.id} message={m} />
              ) : m.role === "assistant" ? (
                <AssistantMessage
                  key={m.id}
                  message={m}
                  streaming={isStreaming && m.id === lastId}
                  thinkingLive={isThinking && m.id === lastId}
                />
              ) : null,
            )}
            {isStreaming && isThinking && lastId && !messages[messages.length - 1]?.thinking?.trim() && !messages[messages.length - 1]?.content && (
              <ThinkingIndicator />
            )}
            <div className="h-2" />
          </div>
        </div>
      </div>

      {/* z.ai-style stacked scroll buttons (right edge) */}
      <div className="absolute bottom-4 right-3 z-10 flex flex-col gap-1.5">
        <AnimatePresence>
          {showJumpUp && (
            <motion.div
              key="up"
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              transition={{ duration: 0.15 }}
            >
              <Button
                size="icon"
                className="size-9 rounded-full border bg-card shadow-lg"
                onClick={() => scrollToTop(true)}
                aria-label="Scroll to top"
              >
                <ArrowUp className="size-4" aria-hidden />
              </Button>
            </motion.div>
          )}
        </AnimatePresence>
        <AnimatePresence>
          {showJumpDown && (
            <motion.div
              key="down"
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              transition={{ duration: 0.15 }}
            >
              <Button
                size="icon"
                className="size-9 rounded-full border bg-card shadow-lg"
                onClick={() => {
                  setStickToBottom(true);
                  setShowJumpDown(false);
                  scrollToBottom(true);
                }}
                aria-label="Jump to bottom"
              >
                <ArrowDown className="size-4" aria-hidden />
              </Button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

export default ChatMessages;

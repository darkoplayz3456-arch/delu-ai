"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowDown, Check, ChevronRight, Copy, FileText, Zap } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { derivePlanFromMessages } from "@/lib/types";
import type { StoredMessage } from "@/lib/types";
import Markdown from "@/components/agent/Markdown";
import ToolCallCard from "@/components/agent/ToolCallCard";
import PlanPanel from "@/components/agent/PlanPanel";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// ---- Activity chip (z.ai-style "⚡ Explored 1 files, Ran 1 commands") ----

const COMMAND_TOOLS = new Set(["run_javascript", "run_python", "run_shell", "install_packages"]);

interface Activity {
  commands: number;
  searches: number;
  pages: number;
  zips: number;
  filesRead: number;
  filesWritten: number;
  writtenNames: string[];
  elapsedMs: number;
}

function extractWrittenFiles(result: string | undefined): string[] {
  if (!result) return [];
  const match = result.match(/--- workspace changes ---\n([\s\S]*?)--- end workspace changes ---/);
  if (!match) return [];
  const names: string[] = [];
  for (const line of match[1].split("\n")) {
    const m = line.trim().match(/^\+\s+(.+?)\s+\(/);
    if (m) names.push(m[1]);
    else {
      const simple = line.trim().match(/^\+\s+(.+)$/);
      if (simple) names.push(simple[1]);
    }
  }
  return names;
}

function collectWrittenFiles(toolCalls: NonNullable<StoredMessage["toolCalls"]>): string[] {
  const names: string[] = [];
  for (const tc of toolCalls) {
    if (tc.name === "write_file") {
      try {
        const p = (JSON.parse(tc.args) as { path?: string }).path;
        if (p) names.push(p);
      } catch {
        /* ignore */
      }
    } else if (tc.name === "run_javascript" || tc.name === "run_python" || tc.name === "run_shell") {
      names.push(...extractWrittenFiles(tc.result));
    }
  }
  return [...new Set(names)];
}

function activityFromToolCalls(toolCalls: NonNullable<StoredMessage["toolCalls"]>): Activity {
  const a: Activity = { commands: 0, searches: 0, pages: 0, zips: 0, filesRead: 0, filesWritten: 0, writtenNames: [], elapsedMs: 0 };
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

function formatElapsed(ms: number): string {
  const total = Math.floor(ms / 1000);
  if (total < 60) return `${total}s`;
  const m = Math.floor(total / 60);
  const s = total % 60;
  if (m < 60) return `${m}m ${String(s).padStart(2, "0")}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${String(m % 60).padStart(2, "0")}m`;
}

function useStreamingElapsed(startedAt: string, active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  const start = new Date(startedAt).getTime();
  return Math.max(0, (active ? now : start) - start);
}

function shortNames(names: string[], max = 2): string {
  if (names.length <= max) return names.join(", ");
  return `${names.slice(0, max).join(", ")} +${names.length - max} more`;
}

function ActivityChip({
  activity,
  streaming,
  startedAt,
  toolCalls,
}: {
  activity: Activity;
  streaming: boolean;
  startedAt: string;
  toolCalls: NonNullable<StoredMessage["toolCalls"]>;
}) {
  const [expanded, setExpanded] = useState(false);
  const elapsed = useStreamingElapsed(startedAt, streaming);

  const items: string[] = [];
  if (activity.filesRead) items.push(`Explored ${activity.filesRead} file${activity.filesRead === 1 ? "" : "s"}`);
  if (activity.filesWritten) items.push(`Wrote ${shortNames(activity.writtenNames)}`);
  if (activity.commands) items.push(`Ran ${activity.commands} command${activity.commands === 1 ? "" : "s"}`);
  if (activity.searches) items.push(`Searched the web ${activity.searches}×`);
  if (activity.pages) items.push(`Read ${activity.pages} page${activity.pages === 1 ? "" : "s"}`);
  if (activity.zips) items.push(`Built ${activity.zips} ZIP${activity.zips === 1 ? "" : "s"}`);

  const timeLabel = streaming || activity.elapsedMs ? formatElapsed(elapsed) : null;
  if (!items.length && !timeLabel) return null;

  return (
    <div className="min-w-0">
      <button
        type="button"
        onClick={() => toolCalls.length && setExpanded((v) => !v)}
        className={cn(
          "group flex max-w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border px-3 py-2 text-left text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          streaming
            ? "border-primary/25 bg-primary/5 text-foreground/85"
            : "border-border bg-muted/40 text-muted-foreground hover:bg-muted/70",
          toolCalls.length && "cursor-pointer",
        )}
        aria-expanded={expanded}
        aria-label="Agent activity — click to expand tool details"
      >
        <Zap
          className={cn(
            "size-3.5 shrink-0",
            streaming ? "animate-pulse text-primary" : "text-muted-foreground",
          )}
          aria-hidden
        />
        {items.length > 0 ? (
          items.map((label, i) => (
            <span key={label} className="flex min-w-0 items-center gap-2">
              {i > 0 && <span className="text-muted-foreground/40">·</span>}
              <span className="min-w-0 truncate">{label}</span>
            </span>
          ))
        ) : (
          <span>{streaming ? "Working…" : "Done"}</span>
        )}
        {timeLabel && (
          <span className="flex items-center gap-2">
            <span className="text-muted-foreground/40">·</span>
            <span className="tabular-nums">{streaming ? "working" : "worked"} {timeLabel}</span>
          </span>
        )}
        {toolCalls.length > 0 && (
          <ChevronRight
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground/60 transition-transform",
              expanded && "rotate-90",
            )}
            aria-hidden
          />
        )}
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
            <div className="space-y-2 pt-2.5">
              {toolCalls.map((tc) => (
                <ToolCallCard key={tc.id} call={tc} />
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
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
  const hasAttachments = !!message.attachments?.length;
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18 }}
      className="flex justify-end"
    >
      <div className="flex max-w-[85%] flex-col items-end gap-2 sm:max-w-[75%]">
        {hasAttachments && (
          <div className="flex flex-wrap justify-end gap-2">
            {message.attachments!.map((a) => (
              <AttachmentChip key={a.fileId} attachment={a} />
            ))}
          </div>
        )}
        {message.content && (
          <div className="rounded-3xl bg-secondary px-4 py-2.5 text-[15px] leading-relaxed text-secondary-foreground whitespace-pre-wrap break-words">
            {message.content}
          </div>
        )}
      </div>
    </motion.div>
  );
}

function AssistantMessage({
  message,
  streaming,
}: {
  message: StoredMessage;
  streaming: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const empty = !message.content && !(message.toolCalls?.length ?? 0);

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
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18 }}
      className="group flex w-full gap-1"
    >
      <div className="min-w-0 flex-1 space-y-3">
        {message.toolCalls && message.toolCalls.length > 0 && (
          <ActivityChip
            activity={activityFromToolCalls(message.toolCalls)}
            streaming={streaming}
            startedAt={message.createdAt}
            toolCalls={message.toolCalls}
          />
        )}

        {empty && streaming ? (
          <div className="flex h-8 items-center gap-1.5" aria-label="Assistant is thinking">
            <span className="typing-dot" />
            <span className="typing-dot" />
            <span className="typing-dot" />
          </div>
        ) : (
          message.content && (
            <div className="relative">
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
          className="size-7 shrink-0 self-start opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100"
          onClick={copyMessage}
          aria-label="Copy message"
        >
          {copied ? (
            <Check className="size-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden />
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

// ---- Deep Think shimmer (Manus/GLM-style reasoning indicator) ----

function ThinkingIndicator() {
  return (
    <div className="flex items-center gap-3 py-1">
      <div className="flex items-center gap-1.5">
        <span className="size-2 animate-bounce rounded-full bg-primary/70 [animation-delay:0ms]" />
        <span className="size-2 animate-bounce rounded-full bg-primary/50 [animation-delay:150ms]" />
        <span className="size-2 animate-bounce rounded-full bg-primary/30 [animation-delay:300ms]" />
      </div>
      <span
        className="animate-[shimmer_1.8s_linear_infinite] bg-gradient-to-r from-muted-foreground/50 via-foreground to-muted-foreground/50 bg-[length:200%_100%] bg-clip-text text-sm font-medium text-transparent"
      >
        Deep thinking&hellip;
      </span>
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
  const [showJump, setShowJump] = useState(false);

  const plan = useMemo(() => derivePlanFromMessages(messages), [messages]);

  const scrollToBottom = useCallback((smooth = false) => {
    const el = containerRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  }, []);

  const handleScroll = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    setStickToBottom(distance < 150);
    setShowJump(distance > 150);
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

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={containerRef}
        onScroll={handleScroll}
        className={cn("flex-1 overflow-y-auto overscroll-contain")}
      >
        <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6">
          {plan && (
            <PlanPanel tasks={plan.tasks} running={plan.running} />
          )}
          <div className="space-y-6">
            {messages.map((m) =>
            m.role === "user" ? (
              <UserMessage key={m.id} message={m} />
            ) : m.role === "assistant" ? (
              <div key={m.id}>
                <AssistantMessage
                  message={m}
                  streaming={isStreaming && m === messages[messages.length - 1]}
                />
                {isThinking &&
                  m === messages[messages.length - 1] &&
                  !m.content &&
                  !(m.toolCalls ?? []).length && <ThinkingIndicator />}
              </div>
            ) : null,
          )}
          <div className="h-2" />
          </div>
        </div>
      </div>

      {showJump && (
        <Button
          size="icon"
          className="absolute bottom-4 left-1/2 z-10 size-9 -translate-x-1/2 rounded-full shadow-lg"
          onClick={() => {
            setStickToBottom(true);
            setShowJump(false);
            scrollToBottom(true);
          }}
          aria-label="Jump to bottom"
        >
          <ArrowDown className="size-4" aria-hidden />
        </Button>
      )}
    </div>
  );
}

export default ChatMessages;

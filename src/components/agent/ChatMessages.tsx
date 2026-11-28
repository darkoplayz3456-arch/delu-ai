"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  Archive,
  ArrowDown,
  Check,
  Copy,
  FileText,
  Globe,
  ImageIcon,
  LayoutTemplate,
  Newspaper,
  Sigma,
  Sparkles,
  Terminal,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { derivePlanFromMessages } from "@/lib/types";
import type { AttachmentRef, StoredMessage } from "@/lib/types";
import Markdown from "@/components/agent/Markdown";
import ToolCallCard from "@/components/agent/ToolCallCard";
import PlanPanel from "@/components/agent/PlanPanel";

const SUGGESTIONS: { icon: typeof Newspaper; title: string; prompt: string }[] = [
  {
    icon: Newspaper,
    title: "Research AI news",
    prompt: "Research the latest AI news and write a summary",
  },
  {
    icon: ImageIcon,
    title: "Analyze an image",
    prompt: "Analyze an image I upload",
  },
  {
    icon: Sigma,
    title: "Crunch data",
    prompt: "Run Python to crunch some data",
  },
  {
    icon: LayoutTemplate,
    title: "Build a web page",
    prompt: "Build a small web page and test it in the sandbox",
  },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// ---- Activity strip (Manus-style "Ran N commands / Worked for Xm Ys") ----

const COMMAND_TOOLS = new Set(["run_javascript", "run_python", "install_packages"]);

interface Activity {
  commands: number;
  searches: number;
  pages: number;
  zips: number;
  filesRead: number;
  filesWritten: number;
  elapsedMs: number;
}

function countWorkspaceFiles(result: string | undefined): number {
  if (!result) return 0;
  const match = result.match(/--- workspace changes ---\n([\s\S]*?)--- end workspace changes ---/);
  if (!match) return 0;
  return match[1].split("\n").filter((l) => l.trim().startsWith("+")).length;
}

function activityFromToolCalls(toolCalls: NonNullable<StoredMessage["toolCalls"]>): Activity {
  const a: Activity = { commands: 0, searches: 0, pages: 0, zips: 0, filesRead: 0, filesWritten: 0, elapsedMs: 0 };
  for (const tc of toolCalls) {
    if (COMMAND_TOOLS.has(tc.name)) a.commands++;
    else if (tc.name === "web_search") a.searches++;
    else if (tc.name === "read_web_page") a.pages++;
    else if (tc.name === "create_zip") a.zips++;
    else if (tc.name === "publish_website") a.zips += 0;
    else if (tc.name === "read_file" || tc.name === "read_workspace_file") a.filesRead++;
    if (tc.name === "run_javascript" || tc.name === "run_python") {
      a.filesWritten += countWorkspaceFiles(tc.result);
    }
  }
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

function ActivityStrip({
  activity,
  streaming,
  startedAt,
}: {
  activity: Activity;
  streaming: boolean;
  startedAt: string;
}) {
  const elapsed = useStreamingElapsed(startedAt, streaming);
  const items: string[] = [];
  if (activity.commands) items.push(`Ran ${activity.commands} command${activity.commands === 1 ? "" : "s"}`);
  if (activity.filesWritten) items.push(`Wrote ${activity.filesWritten} file${activity.filesWritten === 1 ? "" : "s"}`);
  if (activity.searches) items.push(`Searched the web ${activity.searches}×`);
  if (activity.pages) items.push(`Read ${activity.pages} page${activity.pages === 1 ? "" : "s"}`);
  if (activity.filesRead) items.push(`Read ${activity.filesRead} file${activity.filesRead === 1 ? "" : "s"}`);
  if (activity.zips) items.push(`Built ${activity.zips} ZIP${activity.zips === 1 ? "" : "s"}`);

  const timeLabel = streaming || activity.elapsedMs ? formatElapsed(elapsed) : null;
  if (!items.length && !timeLabel) return null;

  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border bg-muted/40 px-3 py-1.5 text-[11px] text-muted-foreground",
        streaming && "border-primary/25 bg-primary/5",
      )}
      aria-label="Agent activity summary"
    >
      <Terminal className={cn("size-3.5 shrink-0", streaming ? "animate-pulse text-primary" : "text-muted-foreground")} aria-hidden />
      {items.length > 0 ? (
        items.map((label, i) => (
          <span key={label} className="flex items-center gap-2">
            {i > 0 && <span className="text-muted-foreground/50">·</span>}
            {label}
          </span>
        ))
      ) : (
        <span>{streaming ? "Working…" : "Done"}</span>
      )}
      {timeLabel && (
        <span className="flex items-center gap-2">
          <span className="text-muted-foreground/50">·</span>
          {streaming ? "working for" : "worked for"} {timeLabel}
        </span>
      )}
      {streaming && <Globe className="size-3.5 shrink-0 animate-pulse text-primary/70" aria-hidden />}
    </div>
  );
}

function AttachmentChip({ attachment }: { attachment: AttachmentRef }) {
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
  if (attachment.kind === "zip") {
    return (
      <span className="flex h-16 items-center gap-2 rounded-lg border bg-muted px-3">
        <Archive className="size-5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="flex min-w-0 flex-col">
          <span className="max-w-40 truncate text-xs font-medium">{attachment.name}</span>
          <span className="text-[11px] text-muted-foreground">
            {attachment.entries ? `${attachment.entries.length} entries` : "archive"}
          </span>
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
          {formatBytes(attachment.size)}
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
          <div className="rounded-2xl rounded-br-md border border-primary/25 bg-primary/10 px-4 py-2.5 text-[15px] leading-relaxed whitespace-pre-wrap break-words">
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
      className="group flex w-full gap-3"
    >
      <span
        className="mt-1 flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"
        aria-hidden
      >
        <Sparkles className="size-4" />
      </span>

      <div className="min-w-0 flex-1 space-y-2">
        {message.toolCalls && message.toolCalls.length > 0 && (
          <ActivityStrip
            activity={activityFromToolCalls(message.toolCalls)}
            streaming={streaming}
            startedAt={message.createdAt}
          />
        )}

        {message.toolCalls && message.toolCalls.length > 0 && (
          <div className="space-y-2">
            {message.toolCalls.map((tc) => (
              <ToolCallCard key={tc.id} call={tc} />
            ))}
          </div>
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

function EmptyState({ onSuggestion }: { onSuggestion: (prompt: string) => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-8 px-4 py-10">
      <div className="flex flex-col items-center gap-3 text-center">
        <span
          className="flex size-12 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-sm"
          aria-hidden
        >
          <Sparkles className="size-6" />
        </span>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
          Hi, I&apos;m Frek Ai. What should we build?
        </h1>
        <p className="max-w-md text-sm text-muted-foreground">
          I plan, research the live web, run JavaScript and Python, install
          packages and work with your files — then deliver real results.
        </p>
      </div>

      <div className="grid w-full max-w-2xl grid-cols-1 gap-3 sm:grid-cols-2">
        {SUGGESTIONS.map((s) => {
          const Icon = s.icon;
          return (
            <button
              key={s.prompt}
              type="button"
              onClick={() => onSuggestion(s.prompt)}
              className="flex items-center gap-3 rounded-xl border bg-card p-4 text-left transition-colors hover:border-primary/40 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Icon className="size-4.5" aria-hidden />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">{s.title}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {s.prompt}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function LoadingState() {
  return (
    <div className="space-y-6 px-4 py-8 sm:px-6" aria-label="Loading conversation">
      <div className="flex justify-end">
        <Skeleton className="h-11 w-2/3 max-w-md rounded-2xl" />
      </div>
      <div className="flex gap-3">
        <Skeleton className="size-7 shrink-0 rounded-full" />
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
        className="bg-gradient-to-r from-muted-foreground/50 via-foreground to-muted-foreground/50 bg-[length:200%_100%] bg-clip-text text-sm font-medium text-transparent animate-[shimmer_1.8s_linear_infinite]"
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
  onSuggestion,
}: {
  messages: StoredMessage[];
  isStreaming: boolean;
  isThinking: boolean;
  isLoading: boolean;
  onSuggestion: (prompt: string) => void;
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
        {messages.length === 0 ? (
          <EmptyState onSuggestion={onSuggestion} />
        ) : (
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
        )}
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

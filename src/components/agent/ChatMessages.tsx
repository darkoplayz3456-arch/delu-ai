"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowDown,
  ArrowUp,
  Brain,
  Check,
  ChevronRight,
  Copy,
  Cpu,
  Eye,
  FilePlus,
  FileText,
  Globe,
  ImageIcon,
  ListTodo,
  Plug,
  Rocket,
  Sparkles,
  TerminalSquare,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import {
  ShimmerText,
  EASE,
  springPop,
} from "@/lib/motion";
import { derivePlanFromMessages } from "@/lib/types";
import type { StoredMessage, ToolCallInfo } from "@/lib/types";
import Markdown from "@/components/agent/Markdown";
import PlanPanel from "@/components/agent/PlanPanel";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// ---------------------------------------------------------------------------
// Tool activity — grouped collapsible rows in the premium-chat style.
// Consecutive tool calls of the same kind merge into one quiet row ("Ran 2 commands", "Wrote 3 files")
// that expands into per-call cards with the args summary and raw output.
// ---------------------------------------------------------------------------

const COMMAND_TOOLS = new Set(["run_shell", "run_javascript", "run_python", "install_packages"]);

type ToolCategory =
  | "command"
  | "write"
  | "read"
  | "web-search"
  | "web-read"
  | "think"
  | "image"
  | "media"
  | "deploy"
  | "agents"
  | "vm"
  | "plugin"
  | "plan"
  | "other";

const CATEGORY_META: Record<
  ToolCategory,
  { icon: typeof Globe; label: (n: number) => string }
> = {
  command: { icon: TerminalSquare, label: (n) => `Ran ${n} command${n === 1 ? "" : "s"}` },
  write: { icon: FilePlus, label: (n) => `Wrote ${n} file${n === 1 ? "" : "s"}` },
  read: { icon: FileText, label: (n) => `Read ${n} file${n === 1 ? "" : "s"}` },
  "web-search": {
    icon: Globe,
    label: (n) => (n === 1 ? "Searched the web" : `Searched the web ${n}×`),
  },
  "web-read": { icon: Globe, label: (n) => `Read ${n} page${n === 1 ? "" : "s"}` },
  think: { icon: Brain, label: () => "Thought process" },
  image: { icon: ImageIcon, label: (n) => `Generated ${n} image${n === 1 ? "" : "s"}` },
  media: { icon: Eye, label: (n) => `Analyzed ${n} piece${n === 1 ? "" : "s"} of media` },
  deploy: { icon: Rocket, label: (n) => `Deployed ${n} site${n === 1 ? "" : "s"} live` },
  agents: { icon: Users, label: (n) => `Spawned ${n} agent${n === 1 ? "" : "s"}` },
  vm: { icon: Cpu, label: (n) => (n === 1 ? "VM activity" : `VM activity · ${n} ops`) },
  plugin: { icon: Plug, label: (n) => `Used ${n} plugin call${n === 1 ? "" : "s"}` },
  plan: { icon: ListTodo, label: () => "Updated the plan" },
  other: { icon: Sparkles, label: (n) => (n === 1 ? "Worked" : `Worked · ${n} steps`) },
};

function categoryOf(name: string): ToolCategory {
  if (COMMAND_TOOLS.has(name)) return "command";
  switch (name) {
    case "write_file":
      return "write";
    case "read_file":
    case "read_workspace_file":
    case "list_workspace_files":
      return "read";
    case "web_search":
    case "search_images":
      return "web-search";
    case "read_web_page":
    case "visit":
      return "web-read";
    case "think":
    case "thought":
      return "think";
    case "generate_image":
      return "image";
    case "analyze_media":
    case "watch_video":
    case "watch_youtube":
    case "edit_video":
      return "media";
    case "deploy_website":
      return "deploy";
    case "spawn_agent":
      return "agents";
    case "vm_status":
    case "dev_server":
      return "vm";
    case "plugin_call":
    case "local_pc":
      return "plugin";
    case "update_plan":
      return "plan";
    default:
      return "other";
  }
}

interface ActivityGroup {
  category: ToolCategory;
  calls: ToolCallInfo[];
}

function groupToolCalls(toolCalls: ToolCallInfo[]): ActivityGroup[] {
  const groups: ActivityGroup[] = [];
  for (const tc of toolCalls) {
    const category = categoryOf(tc.name);
    const last = groups[groups.length - 1];
    if (last && last.category === category) {
      last.calls.push(tc);
    } else {
      groups.push({ category, calls: [tc] });
    }
  }
  return groups;
}

function isCallRunning(tc: ToolCallInfo): boolean {
  return tc.result === undefined || tc.ok === undefined;
}

/** One-line human summary of a tool call's args — the command, path or query. */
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
      case "search_images":
        return clip(str(a.query).replace(/\s+/g, " ")) || "image search";
      case "read_web_page":
      case "visit":
        return clip(str(a.url).replace(/^https?:\/\/(www\.)?/, "")) || "read page";
      case "generate_image":
        return clip(str(a.prompt).replace(/\s+/g, " ")) || "generate image";
      case "create_zip":
        return `${str(a.name) || "archive"}.zip`;
      case "publish_website":
        return `publish ${str(a.slug) ? `/s/${str(a.slug)}` : "site"}`;
      case "deploy_website":
        return `deploy ${str(a.slug) || "site"} to the internet`;
      case "analyze_media":
        return str(a.file_id)
          ? `see media ${str(a.file_id).slice(0, 12)}`
          : str(a.path)
            ? clip(str(a.path))
            : clip(str(a.url).replace(/^https?:\/\/(www\.)?/, "")) || "analyze media";
      case "watch_video":
        return clip(str(a.url).replace(/^https?:\/\/(www\.)?/, "")) || (str(a.file_id) ? `watch uploaded video ${str(a.file_id).slice(0, 12)}` : "watch video");
      case "watch_youtube":
        return clip(str(a.url).replace(/^https?:\/\/(www\.)?/, "")) || "youtube transcript";
      case "edit_video":
        return `edit video ${str(a.path) || str(a.url) || ""}`.trim() || "edit video";
      case "update_plan":
        return "update plan";
      case "plugin_call":
      case "local_pc":
        return `${str(a.plugin) || "plugin"}.${str(a.action) || str(a.command) || "call"}`;
      case "spawn_agent":
        return `spawn ${str(a.agent) || "sub-agent"}`;
      case "vm_status":
        return "vm status";
      case "dev_server":
        return clip(str(a.command ?? a.cmd).replace(/\s+/g, " ")) || "dev server";
      case "save_memory":
        return "save memory";
      default:
        return clip(tc.name.replace(/_/g, " ")) || tc.name;
    }
  } catch {
    return tc.name;
  }
}

/** Neutral pulsing dot for in-flight work. */
function PulsingDot({ className }: { className?: string }) {
  return (
    <span className={cn("relative flex size-2 shrink-0", className)} aria-hidden>
      <span className="absolute inline-flex size-full animate-ping rounded-full bg-foreground/40" />
      <span className="relative inline-flex size-2 rounded-full bg-foreground/70" />
    </span>
  );
}

/** Short past-tense verb per category — "ran", "wrote", "searched"… */
const VERB_BY_CATEGORY: Record<ToolCategory, string> = {
  command: "ran",
  write: "wrote",
  read: "read",
  "web-search": "searched",
  "web-read": "visited",
  think: "thought",
  image: "generated",
  media: "analyzed",
  deploy: "deployed",
  agents: "spawned",
  vm: "checked",
  plugin: "called",
  plan: "planned",
  other: "ran",
};

/**
 * One quiet status line — the exact thing the user asked for:
 *   [terminal logo] ran 'apt-get install gh' · successfully
 * Click a line (when it has output) to peek at the raw result underneath.
 *
 * memo'd: during streaming every delta re-renders the last message only —
 * stable `call` objects let past tool lines skip re-rendering entirely.
 */
const ToolLine = memo(function ToolLine({
  call,
  streaming,
  index,
}: {
  call: ToolCallInfo;
  streaming: boolean;
  index: number;
}) {
  const [open, setOpen] = useState(false);
  const category = categoryOf(call.name);
  const Icon = CATEGORY_META[category].icon;
  const verb = VERB_BY_CATEGORY[category];
  const running = isCallRunning(call);
  const error = call.ok === false;
  const hasOutput = typeof call.result === "string" && call.result.length > 0;
  const label = useMemo(() => toolCallLabel(call), [call]);

  return (
    <motion.div
      initial={{ opacity: 0, x: -12 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.28, ease: EASE, delay: Math.min(index * 0.045, 0.36) }}
      className="min-w-0"
    >
      <button
        type="button"
        onClick={() => hasOutput && setOpen((v) => !v)}
        className="group/line flex w-full items-center gap-2 rounded-md py-[3px] text-left text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-expanded={open}
        aria-label={`${verb} ${label} ${running ? "running" : error ? "failed" : "successfully"}${hasOutput ? " — toggle output" : ""}`}
      >
        <span
          className={cn(
            "flex size-5 shrink-0 items-center justify-center rounded-[6px] border transition-colors",
            running
              ? "border-amber-500/30 bg-amber-500/10 text-amber-500"
              : error
                ? "border-destructive/30 bg-destructive/10 text-destructive"
                : "border-emerald-600/25 bg-emerald-600/10 text-emerald-600 dark:text-emerald-400",
          )}
        >
          <Icon className="size-3" aria-hidden />
        </span>
        <span className="shrink-0 text-muted-foreground/90">{verb}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-[12.5px] text-foreground/75 group-hover/line:text-foreground/90">
          <span className="text-muted-foreground/50">&lsquo;</span>
          {label}
          <span className="text-muted-foreground/50">&rsquo;</span>
        </span>
        <span
          className={cn(
            "flex shrink-0 items-center gap-1 text-[12px] tabular-nums",
            running && "text-foreground/70",
            error && "text-destructive",
            !running && !error && "text-emerald-600 dark:text-emerald-400",
          )}
        >
          {running ? (
            <>
              <PulsingDot />
              <span className="oc-shimmer-text">running</span>
            </>
          ) : error ? (
            <motion.span
              key="failed"
              initial={{ scale: 0.55, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={springPop}
              className="flex items-center gap-1"
            >
              <X className="size-3.5" aria-hidden />
              failed
            </motion.span>
          ) : (
            <motion.span
              key="ok"
              initial={{ scale: 0.55, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={springPop}
              className="flex items-center gap-1"
            >
              <Check className="size-3.5" aria-hidden />
              successfully
            </motion.span>
          )}
        </span>
      </button>

      <AnimatePresence initial={false}>
        {open && hasOutput && (
          <motion.pre
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: "easeOut" }}
            className={cn(
              "oc-scroll ml-7 overflow-hidden border-l pl-3 font-mono text-[11.5px] leading-relaxed",
              error
                ? "border-destructive/25 text-destructive/90"
                : "border-border text-muted-foreground",
            )}
          >
            <span className="block max-h-56 overflow-auto whitespace-pre-wrap break-words py-1">
              {call.result || "(no output)"}
            </span>
          </motion.pre>
        )}
      </AnimatePresence>
    </motion.div>
  );
});

/** One activity group: small groups show every line openly; big ones collapse. */
const ActivityRow = memo(function ActivityRow({
  group,
  streaming,
}: {
  group: ActivityGroup;
  streaming: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const meta = CATEGORY_META[group.category];
  const Icon = meta.icon;
  const running = group.calls.some(isCallRunning);
  const OPEN_THRESHOLD = 4;

  if (group.calls.length <= OPEN_THRESHOLD) {
    return (
      <div className="space-y-px">
        {group.calls.map((tc, i) => (
          <ToolLine key={tc.id} call={tc} streaming={streaming} index={i} />
        ))}
      </div>
    );
  }

  return (
    <div className="min-w-0">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="group/row flex max-w-full items-center gap-2 rounded-lg py-1.5 text-left text-[13.5px] text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-expanded={expanded}
        aria-label={`${meta.label(group.calls.length)} — expand to see details`}
      >
        <Icon
          className={cn(
            "size-3.5 shrink-0",
            running && streaming ? "animate-pulse text-foreground/80" : "text-muted-foreground",
          )}
          aria-hidden
        />
        <span className="min-w-0 truncate">{meta.label(group.calls.length)}</span>
        {running && streaming && <PulsingDot />}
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
            <div className="ml-[7px] mt-1 space-y-px border-l border-border pl-3">
              {group.calls.map((tc, i) => (
                <ToolLine key={tc.id} call={tc} streaming={streaming} index={i} />
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
});

// ---------------------------------------------------------------------------
// Thought Process — collapsible reasoning with a shimmering header while live.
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
  // Anti-glitch: auto-open ONCE when live reasoning starts, and NEVER override
  // the user's manual choice afterwards. The agent loop emits reasoning on
  // every turn — without this guard the block would thrash open/closed all run.
  // State-based tracking (not refs) so the render-phase sync stays lint-clean.
  const [autoOpened, setAutoOpened] = useState(false);
  const [userTouched, setUserTouched] = useState(false);
  const [prevLive, setPrevLive] = useState(live);
  if (live !== prevLive) {
    setPrevLive(live);
    if (live && !autoOpened && !userTouched) {
      setAutoOpened(true);
      setExpanded(true);
    } else if (!live && !autoOpened && !userTouched) {
      // Reasoning ended before ever being shown — keep collapsed.
      setExpanded(false);
    }
    // If the user already touched the block, their choice wins.
  }

  // Auto-scroll while streaming: pin to the bottom on every thinking append
  // unless the user deliberately scrolled up (tracked via onScroll distance).
  const streamRef = useRef<HTMLDivElement>(null);
  const scrolledUpRef = useRef(false);
  useEffect(() => {
    if (live) scrolledUpRef.current = false;
  }, [live]);
  useEffect(() => {
    if (!live || !expanded) return;
    const el = streamRef.current;
    if (!el || scrolledUpRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [thinking, live, expanded]);
  const onStreamScroll = () => {
    const el = streamRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    scrolledUpRef.current = distance > 24;
  };

  if (!thinking.trim()) return null;

  return (
    <div className="min-w-0">
      <button
        type="button"
        onClick={() => {
          setUserTouched(true);
          setExpanded((v) => !v);
        }}
        className="flex max-w-full items-center gap-2 rounded-lg py-1.5 text-left text-[13.5px] text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-expanded={expanded}
        aria-label="Thought process — expand to see the reasoning"
      >
        <Brain className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <span className={cn(live && "oc-shimmer-text")}>Thought process</span>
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
              <div
                ref={streamRef}
                onScroll={onStreamScroll}
                className="oc-scroll max-h-56 overflow-y-auto overscroll-contain"
                aria-live={live ? "polite" : undefined}
              >
                <p className="whitespace-pre-wrap break-words py-1 text-[13.5px] leading-relaxed text-muted-foreground/85">
                  {thinking}
                </p>
              </div>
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
      className="flex items-center gap-2.5 py-1"
      aria-label="Android Agent is thinking"
    >
      {/* Dot-matrix reasoning signal — the 3x3 ripple grid. */}
      <span className="dot-matrix" aria-hidden>
        {Array.from({ length: 9 }).map((_, i) => (
          <i key={i} />
        ))}
      </span>
      <ShimmerText className="text-[13.5px] font-medium">Thinking&hellip;</ShimmerText>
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

/**
 * memo'd message bubble — streaming deltas must only re-render the LAST
 * message, never the whole history (Markdown + tool cards are expensive).
 */
const UserMessage = memo(function UserMessage({ message }: { message: StoredMessage }) {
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
      // NOTE: no `layout` prop here — framer's projection runs on every stream
      // delta across ALL messages and thrashes paint on phones. The enter
      // animation below keeps the same pop-in feel.
      initial={{ opacity: 0, y: 16, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={springPop}
      className="group flex flex-col items-end"
    >
      {hasAttachments && (
        <div className="mb-2 flex flex-wrap gap-2">
          {message.attachments!.map((a) => (
            <AttachmentChip key={a.fileId} attachment={a} />
          ))}
        </div>
      )}
      {message.content && (
        <div className="max-w-[85%] rounded-3xl rounded-br-lg bg-secondary px-4 py-3 text-[15px] leading-relaxed text-secondary-foreground whitespace-pre-wrap break-words sm:max-w-[75%]">
          {message.content}
        </div>
      )}
      <button
        type="button"
        onClick={copyMessage}
        className="mt-1 flex size-8 items-center justify-center rounded-md text-muted-foreground/45 transition-all hover:bg-accent hover:text-foreground active:scale-95 sm:size-7 sm:opacity-0 sm:group-hover:opacity-100"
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
});

/**
 * memo'd assistant bubble — see UserMessage. Props stay stable for every
 * message except the one currently streaming, so history rows never re-render
 * on stream deltas. `layout="position"` was removed for the same reason.
 */
const AssistantMessage = memo(function AssistantMessage({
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
  const toolCalls = message.toolCalls ?? [];
  const empty = !message.content && !hasThinking && toolCalls.length === 0;
  const groups = useMemo(() => groupToolCalls(toolCalls), [toolCalls]);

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
      initial={{ opacity: 0, y: 16, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={springPop}
      className="group flex w-full gap-1"
    >
      <div className="min-w-0 flex-1 space-y-1.5">
        {hasThinking && (
          <ThoughtProcessBlock thinking={message.thinking!} live={thinkingLive && streaming} />
        )}

        {groups.map((g) => (
          <ActivityRow
            key={`${g.category}-${g.calls[0]?.id ?? g.calls.length}`}
            group={g}
            streaming={streaming}
          />
        ))}

        {empty && streaming && !hasThinking ? (
          <ThinkingIndicator />
        ) : (
          message.content && (
            <div className="relative pt-1">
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
          className="size-8 shrink-0 self-start rounded-md text-muted-foreground transition-opacity focus-visible:opacity-100 group-hover:opacity-100 sm:size-7"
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
});

function LoadingState() {
  return (
    <div className="space-y-6 px-4 py-8 sm:px-6" aria-label="Loading conversation">
      <div className="flex justify-start">
        <Skeleton className="h-12 w-2/3 max-w-md rounded-2xl" />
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
  // Ref mirror so the scroll handler can widen the stick threshold while the
  // model is reasoning without re-creating the callback every frame.
  const isThinkingRef = useRef(false);
  useEffect(() => {
    isThinkingRef.current = isThinking;
  }, [isThinking]);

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
    // While the agent is reasoning, the thought text grows every frame — stay
    // pinned even if the user drifted a bit further up than usual.
    const threshold = isThinkingRef.current ? 360 : 150;
    setStickToBottom(distance < threshold);
    setShowJumpDown(distance > 150);
    setShowJumpUp(el.scrollTop > 400);
  }, []);

  // Keep pinned to the bottom while streaming (delta frames, tool activity,
  // reasoning growth) — unless the user deliberately scrolled away.
  const lastScrollAt = useRef(0);
  useEffect(() => {
    if (!stickToBottom) return;
    // Throttle instant jumps to one per animation frame; every ~700ms upgrade
    // to a smooth glide so long streams feel alive instead of jittery.
    const now = Date.now();
    const smooth = now - lastScrollAt.current > 700;
    lastScrollAt.current = now;
    const raf = requestAnimationFrame(() => scrollToBottom(smooth));
    return () => cancelAnimationFrame(raf);
  }, [messages, isStreaming, isThinking, stickToBottom, scrollToBottom]);

  // Discrete moments (a new message lands, thinking starts/ends) always glide.
  const prevCount = useRef(messages.length);
  useEffect(() => {
    if (messages.length !== prevCount.current) {
      prevCount.current = messages.length;
      if (stickToBottom) scrollToBottom(true);
    }
  }, [messages.length, stickToBottom, scrollToBottom]);

  // Voice: when a run finishes, speak the final assistant reply (if auto-speak is on).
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

      {/* Stacked scroll buttons (right edge) */}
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
                className="size-10 rounded-full border bg-card shadow-lg sm:size-9"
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
                className="size-10 rounded-full border bg-card shadow-lg sm:size-9"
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

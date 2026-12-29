"use client";

import { useMemo, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AudioLines,
  Check,
  ChevronDown,
  Clapperboard,
  CloudUpload,
  Eye,
  FileDown,
  FilePlus2,
  FilePen,
  FileSearch,
  FileText,
  Film,
  FolderOpen,
  Globe,
  ImageIcon,
  ListTodo,
  Loader2,
  Package,
  RefreshCw,
  Terminal,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import type { ToolCallInfo } from "@/lib/types";
import { runCodeAndLog, useUiStore } from "@/lib/store";
import {
  EASE,
  LiveDot,
  scaleIn,
  springSnappy,
  staggerContainer,
  staggerItem,
  useIsTouchLike,
  usePressGestures,
} from "@/lib/motion";

interface ToolMeta {
  title: string;
  icon: typeof Terminal;
}

const TOOL_META: Record<string, ToolMeta> = {
  run_javascript: { title: "Running terminal (Node.js)", icon: Terminal },
  run_python: { title: "Running terminal (Python)", icon: Terminal },
  run_shell: { title: "Running shell command", icon: Terminal },
  write_file: { title: "Writing file", icon: FilePlus2 },
  install_packages: { title: "Installing packages", icon: Package },
  read_file: { title: "Reading uploaded file", icon: FileSearch },
  read_workspace_file: { title: "Reading file", icon: FileText },
  list_workspace_files: { title: "Listing workspace files", icon: FolderOpen },
  update_plan: { title: "Updating work plan", icon: ListTodo },
  create_zip: { title: "Packaging ZIP", icon: FileDown },
  publish_website: { title: "Publishing website", icon: CloudUpload },
  web_search: { title: "Searching the web", icon: Globe },
  read_web_page: { title: "Reading web page", icon: Globe },
  generate_image: { title: "Generating image", icon: ImageIcon },
  generate_video: { title: "Generating video", icon: Clapperboard },
  generate_speech: { title: "Generating speech", icon: AudioLines },
  analyze_media: { title: "Analyzing media", icon: Eye },
  watch_video: { title: "Watching video", icon: Film },
  watch_youtube: { title: "Watching YouTube", icon: Film },
  edit_video: { title: "Editing video", icon: Film },
};

function parseArgs(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function argSummary(name: string, args: Record<string, unknown> | null): string {
  if (!args) return "";
  switch (name) {
    case "run_javascript":
    case "run_python": {
      const code = typeof args.code === "string" ? args.code : "";
      const lines = code ? code.split("\n").length : 0;
      return lines > 0 ? `${lines} line${lines === 1 ? "" : "s"} of code` : "";
    }
    case "run_shell": {
      const cmd = typeof args.command === "string" ? args.command.replace(/\s+/g, " ").trim() : "";
      return cmd ? (cmd.length > 64 ? `${cmd.slice(0, 64)}…` : cmd) : "";
    }
    case "write_file": {
      const p = typeof args.path === "string" ? args.path : "";
      const content = typeof args.content === "string" ? args.content : "";
      const lines = content ? content.split("\n").length : 0;
      if (p && lines) return `${p} · ${lines} line${lines === 1 ? "" : "s"}`;
      return p;
    }
    case "install_packages": {
      const pkgs = Array.isArray(args.packages) ? args.packages.map(String) : [];
      const eco = args.ecosystem === "pip" ? "pip" : "npm";
      return pkgs.length ? `${eco} · ${pkgs.join(", ")}` : eco;
    }
    case "read_file": {
      const p = args.path ?? args.file_id;
      return typeof p === "string" && p ? p : "";
    }
    case "read_workspace_file": {
      return typeof args.path === "string" ? args.path : "";
    }
    case "web_search": {
      return typeof args.query === "string" ? args.query : "";
    }
    case "generate_image": {
      const p = typeof args.prompt === "string" ? args.prompt.replace(/\s+/g, " ").trim() : "";
      const size = typeof args.size === "string" ? args.size : "";
      const short = p.length > 56 ? `${p.slice(0, 56)}…` : p;
      return size ? `${short} · ${size}` : short;
    }
    case "generate_video": {
      const p = typeof args.prompt === "string" ? args.prompt.replace(/\s+/g, " ").trim() : "";
      const dur = typeof args.duration === "number" && args.duration > 0 ? ` · ${args.duration}s` : "";
      const short = p.length > 56 ? `${p.slice(0, 56)}…` : p;
      return short ? `${short}${dur}` : "";
    }
    case "generate_speech": {
      const t = typeof args.text === "string" ? args.text.replace(/\s+/g, " ").trim() : "";
      return t ? (t.length > 48 ? `${t.slice(0, 48)}…` : t) : "";
    }
    case "watch_video":
    case "watch_youtube": {
      const u = typeof args.url === "string" ? args.url : "";
      const fid = typeof args.file_id === "string" && args.file_id ? `upload ${args.file_id.slice(0, 12)}` : "";
      return (u || fid).replace(/^https?:\/\/(www\.)?/, "").slice(0, 48);
    }
    case "analyze_media": {
      const p = args.path ?? args.url ?? args.file_id;
      return typeof p === "string" ? p.replace(/^https?:\/\/(www\.)?/, "").slice(0, 48) : "";
    }
    case "edit_video": {
      const p = args.path ?? args.url ?? args.file_id;
      return typeof p === "string" ? p.replace(/^https?:\/\/(www\.)?/, "").slice(0, 48) : "";
    }
    case "read_web_page": {
      return typeof args.url === "string" ? args.url.replace(/^https?:\/\/(www\.)?/, "").slice(0, 48) : "";
    }
    case "create_zip": {
      return typeof args.name === "string" && args.name ? `${args.name}.zip` : "";
    }
    case "publish_website": {
      return typeof args.slug === "string" && args.slug ? `/s/${args.slug}` : "live site";
    }
    case "update_plan": {
      const tasks = Array.isArray(args.tasks) ? args.tasks.length : 0;
      return tasks ? `${tasks} step${tasks === 1 ? "" : "s"}` : "";
    }
    default:
      return "";
  }
}

// ---- workspace changes parsed from tool output ----

interface FileChange {
  path: string;
  size: string;
  change: "added" | "modified" | "removed";
}

function parseWorkspaceChanges(result: string | undefined): FileChange[] {
  if (!result) return [];
  const match = result.match(/--- workspace changes ---\n([\s\S]*?)--- end workspace changes ---/);
  if (!match) return [];
  const out: FileChange[] = [];
  for (const line of match[1].split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const m = trimmed.match(/^([+-])\s+(.+?)(?:\s+\(([\d.]+ KB)\))?$/);
    if (m) {
      out.push({
        change: m[1] === "-" ? "removed" : m[2] ? "modified" : "added",
        path: m[2],
        size: m[3] ?? "",
      });
    }
  }
  return out;
}

// Distinguishes "added" vs "modified" is ambiguous from the +/- mark; treat
// everything marked "+" as written (the size is what matters for the feed).
function normalizeChanges(changes: FileChange[]): FileChange[] {
  return changes.map((c) => (c.change === "removed" ? c : { ...c, change: "added" as const }));
}

function FileChip({ change }: { change: FileChange }) {
  const isNew = change.change === "added";
  const Icon = isNew ? FilePlus2 : FilePen;
  return (
    <motion.span
      initial={{ opacity: 0, scale: 0.9 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.18, ease: EASE }}
      className={cn(
        "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[11px]",
        change.change === "removed"
          ? "border-destructive/40 text-destructive"
          : "border-emerald-600/40 text-emerald-600 dark:text-emerald-400",
      )}
    >
      <Icon className="size-3" aria-hidden />
      <span className="max-w-40 truncate">{change.path}</span>
      {change.size && <span className="text-muted-foreground">{change.size}</span>}
    </motion.span>
  );
}

/**
 * Indeterminate shimmer strip for the running state — a tiny transform-only
 * sweep pinned to the card's bottom edge. Transform-only, so it stays on the
 * compositor at 60fps; skipped entirely on touch-first surfaces where any
 * per-frame JS motion competes with scroll.
 */
function RunningShimmer({ active }: { active: boolean }) {
  if (!active) return null;
  return (
    <div
      className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] overflow-hidden rounded-b-lg"
      aria-hidden
    >
      <motion.div
        className="h-full w-1/3 rounded-full bg-gradient-to-r from-transparent via-primary/70 to-transparent"
        initial={{ x: "-120%" }}
        animate={{ x: "360%" }}
        transition={{ duration: 1.4, repeat: Infinity, ease: "easeInOut" }}
      />
    </div>
  );
}

/** Success / error / running icon with a smooth crossfade between states. */
function StatusIcon({ running, ok }: { running: boolean; ok: boolean | undefined }) {
  return (
    <span className="relative flex size-4 shrink-0 items-center justify-center" aria-hidden>
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={running ? "running" : ok === false ? "error" : "success"}
          initial={{ opacity: 0, scale: 0.5 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.5 }}
          transition={{ duration: 0.16, ease: EASE }}
          className="absolute inset-0 flex items-center justify-center"
        >
          {running ? (
            <Loader2 className="size-4 animate-spin text-primary" aria-hidden />
          ) : ok === false ? (
            <X className="size-4 text-destructive" aria-hidden />
          ) : (
            <Check className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden />
          )}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

export function ToolCallCard({ call }: { call: ToolCallInfo }) {
  const [open, setOpen] = useState(false);
  const [rerunning, setRerunning] = useState(false);
  const setTab = useUiStore((s) => s.setArtifactTab);
  const setPanelOpen = useUiStore((s) => s.setArtifactPanelOpen);
  const isTouch = useIsTouchLike();
  const press = usePressGestures();

  const meta = TOOL_META[call.name] ?? { title: call.name, icon: Terminal };
  const Icon = meta.icon;
  const args = useMemo(() => parseArgs(call.args), [call.args]);
  const summary = useMemo(() => argSummary(call.name, args), [call.name, args]);
  const fileChanges = useMemo(
    () => normalizeChanges(parseWorkspaceChanges(call.result)),
    [call.result],
  );

  const isRunning = call.result === undefined || call.ok === undefined;
  const prettyArgs = useMemo(() => {
    if (!args) return call.args;
    try {
      return JSON.stringify(args, null, 2);
    } catch {
      return call.args;
    }
  }, [args, call.args]);

  const canRerun =
    (call.name === "run_javascript" || call.name === "run_python") &&
    !!args &&
    typeof args.code === "string";

  const isHtml =
    call.name === "run_javascript" &&
    fileChanges.some((c) => c.path.toLowerCase().endsWith(".html"));

  const openPreview = () => {
    setTab("preview");
    setPanelOpen(true);
  };

  const rerun = async () => {
    if (!args || typeof args.code !== "string" || rerunning) return;
    setRerunning(true);
    try {
      const result = await runCodeAndLog(
        call.name === "run_python" ? "python" : "javascript",
        args.code,
      );
      if (result && !result.ok) {
        toast.error("Re-run failed — see Console for details");
      }
    } finally {
      setRerunning(false);
    }
  };

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <motion.div
        variants={scaleIn}
        initial="hidden"
        animate="show"
        {...press({ y: -1.5 })}
        className={cn(
          "relative w-full overflow-hidden rounded-lg border bg-card transition-colors",
          isRunning ? "border-primary/40" : "border-border",
        )}
      >
        <RunningShimmer active={isRunning && !isTouch} />

        <CollapsibleTrigger
          className={cn(
            "flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            open && "rounded-b-none border-b border-border bg-accent/40 hover:bg-accent/40",
          )}
          aria-expanded={open}
        >
          <span
            className={cn(
              "flex size-7 shrink-0 items-center justify-center rounded-md",
              isRunning ? "bg-primary/15 text-primary" : "bg-muted text-foreground",
            )}
          >
            <Icon className="size-4" aria-hidden />
          </span>

          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2">
              <LiveDot
                tone={isRunning ? "amber" : call.ok === false ? "red" : "green"}
                className="shrink-0"
              />
              <span className="truncate text-sm font-medium">{meta.title}</span>
              <span className="hidden truncate text-xs text-muted-foreground sm:block">
                {summary}
              </span>
            </span>
            {fileChanges.length > 0 && (
              <span className="mt-1 flex flex-wrap gap-1">
                {fileChanges.slice(0, 6).map((c) => (
                  <FileChip key={c.path} change={c} />
                ))}
                {fileChanges.length > 6 && (
                  <span className="text-[11px] text-muted-foreground">
                    +{fileChanges.length - 6} more
                  </span>
                )}
              </span>
            )}
          </span>

          <span className="flex shrink-0 items-center gap-1.5">
            <StatusIcon running={isRunning} ok={call.ok} />
            <ChevronDown
              className={cn(
                "size-4 text-muted-foreground transition-transform duration-200",
                open && "rotate-180",
              )}
              aria-hidden
            />
          </span>
        </CollapsibleTrigger>

        {/* Radix keeps the content mounted (forceMount) so AnimatePresence owns
            the exit; the height+opacity reveal only animates transform-adjacent
            layout on open/close, never on stream updates. */}
        <CollapsibleContent forceMount>
          <AnimatePresence initial={false}>
            {open && (
              <motion.div
                key="tool-card-content"
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.26, ease: EASE }}
                className="overflow-hidden"
                aria-hidden={!open}
              >
                <div className="space-y-2 px-3 py-2.5">
                  {isHtml && (
                    <div className="flex justify-start">
                      <Button
                        size="sm"
                        variant="secondary"
                        className="h-8 gap-1.5"
                        onClick={openPreview}
                      >
                        <Globe className="size-3.5" aria-hidden />
                        Preview built page
                      </Button>
                    </div>
                  )}

                  <div>
                    <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      Arguments
                    </p>
                    <pre
                      className={cn(
                        "max-h-48 overflow-auto rounded-md bg-muted p-2 font-mono text-xs leading-relaxed",
                        isRunning && "stream-glow",
                      )}
                    >
                      {prettyArgs}
                    </pre>
                  </div>

                  {call.result !== undefined && (
                    <div>
                      <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                        Output
                      </p>
                      <pre
                        className={cn(
                          "max-h-72 overflow-auto rounded-md bg-muted p-2 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words",
                          call.ok === false && "text-destructive",
                        )}
                      >
                        {call.result || "(empty)"}
                      </pre>
                    </div>
                  )}

                  {canRerun && (
                    <div className="flex justify-end">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 gap-1.5"
                        onClick={rerun}
                        disabled={rerunning}
                      >
                        {rerunning ? (
                          <Loader2 className="size-3.5 animate-spin" aria-hidden />
                        ) : (
                          <RefreshCw className="size-3.5" aria-hidden />
                        )}
                        Re-run
                      </Button>
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </CollapsibleContent>
      </motion.div>
    </Collapsible>
  );
}

/**
 * Renders several tool cards with a one-by-one stagger reveal (parent variant
 * orchestration; each child wrapped in a staggerItem motion div). Use it when
 * a single agent turn produces a burst of tool calls:
 *   <ToolCallStack>
 *     {calls.map((c) => <ToolCallCard key={c.id} call={c} />)}
 *   </ToolCallStack>
 */
export function ToolCallStack({ children, className }: { children: ReactNode; className?: string }) {
  const items = Array.isArray(children) ? children : [children];
  return (
    <motion.div
      className={className}
      variants={staggerContainer(0.055, 0.02)}
      initial="hidden"
      animate="show"
    >
      {items.map((child, i) => (
        <motion.div key={i} variants={staggerItem}>
          {child}
        </motion.div>
      ))}
    </motion.div>
  );
}

export default ToolCallCard;

"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  Archive,
  ArrowLeft,
  Check,
  ChevronRight,
  Clock,
  ExternalLink,
  FileText,
  Film,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  Loader2,
  Monitor,
  Music,
  Pencil,
  Play,
  Plug,
  RefreshCw,
  Rocket,
  Save,
  Smartphone,
  Sparkles,
  Square,
  Terminal,
  TerminalSquare,
  Waypoints,
  X,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { AttachmentRef, SandboxLanguage, ZipEntryInfo } from "@/lib/types";
import { HostingDialog } from "@/components/agent/HostingDialog";
import {
  consoleEntryFromSandbox,
  useUiStore,
  type ArtifactTab,
  type ComputerEvent,
  type ConsoleEntry,
} from "@/lib/store";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// ---------------------------------------------------------------------------
// Computer tab — the live "Android Agent Computer" agent screen
// ---------------------------------------------------------------------------

const COMPUTER_KIND_ICONS: Record<ComputerEvent["kind"], LucideIcon> = {
  command: TerminalSquare,
  web: Globe,
  file: FileText,
  plugin: Plug,
  media: Film,
  info: Sparkles,
};

function ComputerKindIcon({
  kind,
  className,
}: {
  kind: ComputerEvent["kind"];
  className?: string;
}) {
  const Icon = COMPUTER_KIND_ICONS[kind];
  return <Icon className={cn(className, "shrink-0 text-muted-foreground")} aria-hidden />;
}

function ComputerStatusIcon({ status }: { status: ComputerEvent["status"] }) {
  if (status === "running") {
    return <Loader2 className="size-3.5 shrink-0 animate-spin text-amber-500" aria-label="running" />;
  }
  if (status === "ok") {
    return <Check className="size-3.5 shrink-0 text-emerald-500" aria-label="completed" />;
  }
  return <X className="size-3.5 shrink-0 text-destructive" aria-label="failed" />;
}

/** Caps terminal output so long tool results never break the feed layout. */
function capOutput(output: string, max = 1600): string {
  return output.length > max ? `…${output.slice(-max)}` : output;
}

function ComputerTab() {
  const events = useUiStore((s) => s.computerEvents);
  const clear = useUiStore((s) => s.clearComputerEvents);
  const running = events.find((e) => e.status === "running");
  const runningTail = running?.output
    ? running.output.split("\n").slice(-8).join("\n")
    : "";

  return (
    <div className="flex h-full flex-col">
      {/* Header bar */}
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <Monitor className="size-4 text-primary" aria-hidden />
        <span className="font-semibold text-sm">Android Agent Computer</span>
        <span className="flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5">
          <span className="size-1.5 animate-pulse rounded-full bg-emerald-500" aria-hidden />
          <span className="text-[10px] tracking-widest text-emerald-500">LIVE</span>
        </span>
        <div className="ml-auto flex items-center gap-1.5">
          <span className="text-[11px] text-muted-foreground">
            {events.length} event{events.length === 1 ? "" : "s"}
          </span>
          <Button
            size="sm"
            variant="ghost"
            className="h-8"
            onClick={clear}
            disabled={!events.length}
            aria-label="Clear computer events"
          >
            Clear
          </Button>
        </div>
      </div>

      {/* NOW card — what the agent is doing this instant */}
      <div className="border-b px-3 py-2.5">
        {running ? (
          <div className="oc-glow-border relative rounded-lg border border-primary/40 bg-card p-3">
            <div className="flex items-center gap-2">
              <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" aria-hidden />
              <span className="min-w-0 flex-1 truncate font-mono text-xs">{running.title}</span>
              <span className="shrink-0 text-[10px] uppercase tracking-widest text-amber-500">
                running
              </span>
            </div>
            {running.detail && (
              <p className="mt-1 truncate text-[11px] text-muted-foreground">{running.detail}</p>
            )}
            {runningTail && (
              <pre className="oc-scanlines relative mt-2 max-h-44 overflow-auto rounded-md bg-[#050505] p-2 font-mono text-[11px] leading-relaxed text-emerald-200/90 whitespace-pre-wrap break-words">
                {runningTail}
                <span
                  className="oc-caret ml-0.5 inline-block h-3 w-[7px] translate-y-[2px] bg-emerald-400/90"
                  aria-hidden
                />
              </pre>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-2.5 rounded-lg border bg-card px-3 py-2.5">
            <span className="relative flex size-2 shrink-0" aria-hidden>
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary/60" />
              <span className="relative inline-flex size-2 rounded-full bg-primary" />
            </span>
            <span className="text-xs text-muted-foreground">Idle — agent standing by</span>
          </div>
        )}
      </div>

      {/* Live feed — newest first */}
      <ScrollArea className="min-h-0 flex-1">
        <div
          role="log"
          aria-live="polite"
          aria-label="Computer activity feed"
          className="space-y-2 p-3"
        >
          {!events.length && (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
              <Monitor className="size-10 text-muted-foreground" aria-hidden />
              <p className="font-medium text-sm">Android Agent Computer</p>
              <p className="max-w-80 text-xs text-muted-foreground">
                Watch the agent work live — every command, website, file and plugin call streams
                here.
              </p>
            </div>
          )}
          {events.map((event) => (
            <motion.div
              key={event.id}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              className="rounded-lg border bg-card px-3 py-2"
            >
              <div className="flex items-center gap-2">
                <ComputerKindIcon kind={event.kind} className="size-3.5" />
                <span className="min-w-0 flex-1 truncate font-mono text-xs">{event.title}</span>
                <ComputerStatusIcon status={event.status} />
              </div>
              {event.detail && (
                <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{event.detail}</p>
              )}
              {event.output && event.status !== "running" && (
                <pre className="oc-scanlines relative mt-2 max-h-32 overflow-auto rounded-md bg-[#050505] p-2 font-mono text-[11px] leading-relaxed text-foreground/80 whitespace-pre-wrap break-words">
                  {capOutput(event.output)}
                </pre>
              )}
            </motion.div>
          ))}
        </div>
      </ScrollArea>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Files tab
// ---------------------------------------------------------------------------

interface ZipNode {
  name: string;
  path: string;
  size: number;
  isText: boolean;
  isFolder: boolean;
  children: ZipNode[];
}

function buildZipTree(entries: ZipEntryInfo[]): ZipNode[] {
  const root: ZipNode = {
    name: "",
    path: "",
    size: 0,
    isText: false,
    isFolder: true,
    children: [],
  };
  for (const e of entries) {
    const parts = e.path.split("/").filter(Boolean);
    let cur = root;
    for (let i = 0; i < parts.length; i++) {
      const isLast = i === parts.length - 1;
      const name = parts[i];
      let child = cur.children.find((c) => c.name === name);
      if (!child) {
        child = {
          name,
          path: isLast ? e.path : `${parts.slice(0, i + 1).join("/")}/`,
          size: isLast ? e.size : 0,
          isText: isLast ? e.isText : false,
          isFolder: !isLast,
          children: [],
        };
        cur.children.push(child);
      }
      cur = child;
    }
  }
  const sortRec = (n: ZipNode) => {
    n.children.sort(
      (a, b) =>
        Number(b.isFolder) - Number(a.isFolder) || a.name.localeCompare(b.name),
    );
    n.children.forEach(sortRec);
  };
  sortRec(root);
  return root.children;
}

function ZipNodeRow({
  node,
  depth,
  fileId,
  onOpenEntry,
  loadingPath,
}: {
  node: ZipNode;
  depth: number;
  fileId: string;
  onOpenEntry: (path: string) => void;
  loadingPath: string | null;
}) {
  const [open, setOpen] = useState(depth === 0);

  if (node.isFolder) {
    return (
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger
          className="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent"
          style={{ paddingLeft: `${depth * 14 + 8}px` }}
          aria-expanded={open}
        >
          <ChevronRight
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground transition-transform",
              open && "rotate-90",
            )}
            aria-hidden
          />
          <FolderOpen className="size-3.5 shrink-0 text-primary/80" aria-hidden />
          <span className="truncate">{node.name}</span>
        </CollapsibleTrigger>
        <CollapsibleContent>
          {node.children.map((child) => (
            <ZipNodeRow
              key={child.path}
              node={child}
              depth={depth + 1}
              fileId={fileId}
              onOpenEntry={onOpenEntry}
              loadingPath={loadingPath}
            />
          ))}
        </CollapsibleContent>
      </Collapsible>
    );
  }

  const loading = loadingPath === node.path;
  return (
    <button
      type="button"
      disabled={!node.isText || loading}
      onClick={() => onOpenEntry(node.path)}
      className={cn(
        "flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-sm transition-colors",
        node.isText
          ? "hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          : "cursor-default text-muted-foreground",
      )}
      style={{ paddingLeft: `${depth * 14 + 22}px` }}
      aria-label={node.isText ? `Preview ${node.name}` : `${node.name} (no preview)`}
    >
      {loading ? (
        <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" aria-hidden />
      ) : (
        <FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      )}
      <span className="min-w-0 flex-1 truncate">{node.name}</span>
      <span className="shrink-0 text-[11px] text-muted-foreground">
        {formatBytes(node.size)}
      </span>
    </button>
  );
}

type PreviewState =
  | { type: "none" }
  | { type: "image"; attachment: AttachmentRef }
  | { type: "text"; title: string; content: string; truncated: boolean };

function ZipArchiveCard({
  attachment,
  loadingEntry,
  onOpenEntry,
}: {
  attachment: AttachmentRef;
  loadingEntry: string | null;
  onOpenEntry: (path: string) => void;
}) {
  const tree = useMemo(() => buildZipTree(attachment.entries ?? []), [attachment]);
  return (
    <div className="rounded-lg border">
      <div className="flex items-center gap-2 border-b bg-muted/50 px-3 py-2">
        <Archive className="size-4 shrink-0 text-primary" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-sm font-medium">
          {attachment.name}
        </span>
        <Badge variant="secondary" className="text-[11px]">
          {attachment.entries?.length ?? 0} entries
        </Badge>
      </div>
      <div className="py-1">
        {tree.map((node) => (
          <ZipNodeRow
            key={node.path}
            node={node}
            depth={0}
            fileId={attachment.fileId}
            onOpenEntry={onOpenEntry}
            loadingPath={loadingEntry}
          />
        ))}
      </div>
    </div>
  );
}

function FilesTab({ attachments }: { attachments: AttachmentRef[] }) {
  const [preview, setPreview] = useState<PreviewState>({ type: "none" });
  const [loadingEntry, setLoadingEntry] = useState<string | null>(null);

  const openEntry = useCallback(async (fileId: string, entry: string, name: string) => {
    setLoadingEntry(entry);
    try {
      const res = await fetch(
        `/api/files/${fileId}/raw?entry=${encodeURIComponent(entry)}`,
      );
      if (!res.ok) throw new Error(`Could not read ${name}`);
      const text = await res.text();
      setPreview({ type: "text", title: name, content: text, truncated: false });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Preview failed");
    } finally {
      setLoadingEntry(null);
    }
  }, []);

  const openStoredFile = useCallback(async (att: AttachmentRef) => {
    setLoadingEntry(att.name);
    try {
      const res = await fetch(`/api/files/${att.fileId}/raw`);
      if (!res.ok) throw new Error(`Could not read ${att.name}`);
      const text = await res.text();
      setPreview({
        type: "text",
        title: att.name,
        content: text,
        truncated: text.length > 200_000,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Preview failed");
    } finally {
      setLoadingEntry(null);
    }
  }, []);

  if (preview.type === "image") {
    return (
      <div className="flex h-full flex-col">
        <div className="flex items-center gap-2 border-b px-3 py-2">
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            onClick={() => setPreview({ type: "none" })}
            aria-label="Back to files"
          >
            <ArrowLeft className="size-4" aria-hidden />
          </Button>
          <p className="min-w-0 truncate text-sm font-medium">
            {preview.attachment.name}
          </p>
        </div>
        <ScrollArea className="min-h-0 flex-1">
          <div className="p-3">
            <img
              src={`/api/files/${preview.attachment.fileId}/raw`}
              alt={preview.attachment.name}
              className="max-h-[70dvh] w-full rounded-lg object-contain"
            />
          </div>
        </ScrollArea>
      </div>
    );
  }

  if (preview.type === "text") {
    return (
      <div className="flex h-full flex-col">
        <div className="flex items-center gap-2 border-b px-3 py-2">
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            onClick={() => setPreview({ type: "none" })}
            aria-label="Back to files"
          >
            <ArrowLeft className="size-4" aria-hidden />
          </Button>
          <p className="min-w-0 truncate font-mono text-sm">{preview.title}</p>
        </div>
        <pre className="min-h-0 flex-1 overflow-auto p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words">
          {preview.content || "(empty file)"}
        </pre>
      </div>
    );
  }

  if (!attachments.length) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
        <Archive className="size-8 text-muted-foreground" aria-hidden />
        <p className="text-sm font-medium">No files yet</p>
        <p className="max-w-56 text-xs text-muted-foreground">
          Attach files with the paperclip icon — images, ZIP archives and text
          files appear here.
        </p>
      </div>
    );
  }

  return (
    <ScrollArea className="h-full">
      <div className="space-y-4 p-3">
        {attachments.map((att) => {
          if (att.kind === "image") {
            return (
              <button
                key={att.fileId}
                type="button"
                onClick={() => setPreview({ type: "image", attachment: att })}
                className="group block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={`Preview image ${att.name}`}
              >
                <div className="overflow-hidden rounded-lg border">
                  <img
                    src={`/api/files/${att.fileId}/raw`}
                    alt={att.name}
                    className="max-h-48 w-full bg-muted object-contain transition-transform group-hover:scale-[1.02]"
                  />
                </div>
                <p className="mt-1 truncate text-xs text-muted-foreground">{att.name}</p>
              </button>
            );
          }

          if (att.kind === "zip") {
            return (
              <ZipArchiveCard
                key={att.fileId}
                attachment={att}
                loadingEntry={loadingEntry}
                onOpenEntry={(path) => void openEntry(att.fileId, path, path)}
              />
            );
          }

          return (
            <button
              key={att.fileId}
              type="button"
              onClick={() => att.kind === "text" && void openStoredFile(att)}
              disabled={att.kind !== "text"}
              className={cn(
                "flex w-full items-center gap-2.5 rounded-lg border p-3 text-left transition-colors",
                att.kind === "text"
                  ? "hover:border-primary/40 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  : "cursor-default",
              )}
              aria-label={att.kind === "text" ? `Preview ${att.name}` : att.name}
            >
              {loadingEntry === att.name ? (
                <Loader2 className="size-4 shrink-0 animate-spin text-primary" aria-hidden />
              ) : (
                <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{att.name}</span>
                <span className="block text-[11px] text-muted-foreground">
                  {att.kind === "text"
                    ? `${formatBytes(att.size)} — click to preview`
                    : `${formatBytes(att.size)}`}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </ScrollArea>
  );
}

// ---------------------------------------------------------------------------
// Console tab
// ---------------------------------------------------------------------------

function ConsoleEntryView({ entry }: { entry: ConsoleEntry }) {
  return (
    <div className="rounded-lg border bg-card">
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
        <Badge
          variant="outline"
          className="bg-primary/10 font-mono text-[11px] uppercase text-primary"
        >
          {entry.language}
        </Badge>
        <Badge
          variant="outline"
          className={cn(
            "text-[11px]",
            entry.ok
              ? "border-emerald-600/40 text-emerald-700 dark:text-emerald-400"
              : "border-destructive/40 text-destructive",
          )}
        >
          {entry.ok ? "ok" : "failed"}
        </Badge>
        <span className="text-xs text-muted-foreground">
          {(entry.durationMs / 1000).toFixed(2)}s
        </span>
        <span className="ml-auto truncate text-[11px] text-muted-foreground">
          {entry.source === "manual" ? "manual run" : entry.label}
        </span>
      </div>
      <div className="space-y-2 p-3">
        {entry.timedOut && (
          <p className="text-xs font-medium text-destructive">
            Execution timed out
          </p>
        )}
        <pre className="max-h-56 overflow-auto rounded-md bg-muted p-2 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words">
          {entry.stdout || "(no stdout)"}
        </pre>
        {(entry.stderr || entry.error) && (
          <pre className="max-h-56 overflow-auto rounded-md border border-destructive/30 bg-destructive/10 p-2 font-mono text-xs leading-relaxed text-destructive whitespace-pre-wrap break-words">
            {entry.error ? `${entry.error}\n` : ""}
            {entry.stderr}
          </pre>
        )}
        {entry.truncated && (
          <p className="text-[11px] text-muted-foreground">Output was truncated.</p>
        )}
      </div>
    </div>
  );
}

function ConsoleTab() {
  const entries = useUiStore((s) => s.consoleEntries);
  const pushEntry = useUiStore((s) => s.pushConsoleEntry);
  const clearConsole = useUiStore((s) => s.clearConsole);
  const [editorOpen, setEditorOpen] = useState(false);
  const [code, setCode] = useState("");
  const [language, setLanguage] = useState<SandboxLanguage>("javascript");
  const [running, setRunning] = useState(false);

  const run = async () => {
    if (!code.trim() || running) return;
    setRunning(true);
    try {
      const res = await fetch("/api/sandbox/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ language, code }),
      });
      if (!res.ok) {
        toast.error(`Sandbox error (HTTP ${res.status})`);
        return;
      }
      const result = (await res.json()) as import("@/lib/types").SandboxResult;
      pushEntry(consoleEntryFromSandbox(result, language, "Manual run", "manual"));
      if (!result.ok) toast.error("Execution failed — see output below");
    } catch {
      toast.error("Could not reach the sandbox");
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <Button
          size="sm"
          variant="outline"
          className="h-8 gap-1.5"
          onClick={() => setEditorOpen((v) => !v)}
        >
          <Terminal className="size-3.5" aria-hidden />
          {editorOpen ? "Hide editor" : "Run code"}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="h-8"
          onClick={clearConsole}
          disabled={!entries.length}
          aria-label="Clear console"
        >
          Clear
        </Button>
        <span className="ml-auto text-[11px] text-muted-foreground">
          {entries.length} run{entries.length === 1 ? "" : "s"}
        </span>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="space-y-3 p-3">
          {editorOpen && (
            <div className="space-y-2 rounded-lg border bg-card p-3">
              <Textarea
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder={`Enter ${language} code…`}
                className="min-h-32 resize-y font-mono text-xs"
                aria-label="Code editor"
              />
              <div className="flex items-center gap-2">
                <Select value={language} onValueChange={(v) => setLanguage(v as SandboxLanguage)}>
                  <SelectTrigger className="h-8 w-36" aria-label="Language">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="javascript">JavaScript</SelectItem>
                    <SelectItem value="python">Python</SelectItem>
                  </SelectContent>
                </Select>
                <Button size="sm" className="h-8 gap-1.5" onClick={run} disabled={running || !code.trim()}>
                  {running ? (
                    <Loader2 className="size-3.5 animate-spin" aria-hidden />
                  ) : (
                    <Play className="size-3.5" aria-hidden />
                  )}
                  Run
                </Button>
              </div>
            </div>
          )}

          {!entries.length && !editorOpen && (
            <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
              <Terminal className="size-8 text-muted-foreground" aria-hidden />
              <p className="text-sm font-medium">No executions yet</p>
              <p className="max-w-56 text-xs text-muted-foreground">
                Sandbox runs from the agent and code blocks appear here. Use
                &ldquo;Run code&rdquo; to try your own snippet.
              </p>
            </div>
          )}

          {entries.map((entry) => (
            <ConsoleEntryView key={entry.id} entry={entry} />
          ))}
        </div>
      </ScrollArea>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Workspace tab
// ---------------------------------------------------------------------------

interface WorkspaceFile {
  path: string;
  size: number;
}

type WorkspaceMediaKind = "video" | "audio" | "image";

const WS_MEDIA_EXTS: Record<string, WorkspaceMediaKind> = {
  mp4: "video",
  webm: "video",
  mov: "video",
  m4v: "video",
  mkv: "video",
  avi: "video",
  mp3: "audio",
  wav: "audio",
  ogg: "audio",
  m4a: "audio",
  jpg: "image",
  jpeg: "image",
  png: "image",
  gif: "image",
  webp: "image",
};

function workspaceMediaKind(p: string): WorkspaceMediaKind | null {
  const ext = p.split(".").pop()?.toLowerCase() ?? "";
  return WS_MEDIA_EXTS[ext] ?? null;
}

function WorkspaceMediaIcon({ kind, className }: { kind: WorkspaceMediaKind; className?: string }) {
  if (kind === "video") return <Film className={cn(className, "text-primary/70")} aria-hidden />;
  if (kind === "audio") return <Music className={cn(className, "text-primary/70")} aria-hidden />;
  return <ImageIcon className={cn(className, "text-primary/70")} aria-hidden />;
}

function WorkspaceTab() {
  const workspaceVersion = useUiStore((s) => s.workspaceVersion);
  const bumpWorkspaceVersion = useUiStore((s) => s.bumpWorkspace);
  const setTab = useUiStore((s) => s.setArtifactTab);
  const [files, setFiles] = useState<WorkspaceFile[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<WorkspaceFile | null>(null);
  const [content, setContent] = useState<string | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [loadingFile, setLoadingFile] = useState(false);
  const [hostingOpen, setHostingOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [media, setMedia] = useState<WorkspaceFile | null>(null);

  const hasHtml = (files ?? []).some((f) => f.path.toLowerCase().endsWith(".html"));

  const loadFiles = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/sandbox/files");
      if (!res.ok) throw new Error("Could not list workspace files");
      const data = (await res.json()) as { files: WorkspaceFile[] };
      setFiles(data.files);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Workspace error");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFiles();
  }, [loadFiles, workspaceVersion]);

  const openFile = useCallback(async (file: WorkspaceFile) => {
    // Media files play in an inline preview instead of the text viewer.
    if (workspaceMediaKind(file.path)) {
      setSelected(null);
      setContent(null);
      setEditing(false);
      setDraft(null);
      setMedia(file);
      return;
    }
    setMedia(null);
    setSelected(file);
    setLoadingFile(true);
    setEditing(false);
    setDraft(null);
    try {
      const res = await fetch("/api/sandbox/files", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: file.path }),
      });
      const data = (await res.json()) as {
        ok: boolean;
        text?: string;
        truncated?: boolean;
        error?: string;
      };
      if (!data.ok) {
        throw new Error(data.error ?? "Could not read file");
      }
      setContent(data.text ?? "");
      setTruncated(!!data.truncated);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Read failed");
      setSelected(null);
      setContent(null);
    } finally {
      setLoadingFile(false);
    }
  }, []);

  const saveEdit = useCallback(async () => {
    if (!selected || draft === null || saving) return;
    setSaving(true);
    try {
      const res = await fetch("/api/sandbox/files", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: selected.path, content: draft }),
      });
      const data = (await res.json()) as { ok: boolean; error?: string };
      if (!data.ok) throw new Error(data.error ?? "Save failed");
      setContent(draft);
      setEditing(false);
      setDraft(null);
      bumpWorkspaceVersion();
      toast.success("Saved " + selected.path);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }, [selected, draft, saving, bumpWorkspaceVersion]);

  if (media) {
    const kind = workspaceMediaKind(media.path) ?? "video";
    const src = `/api/sandbox/files/raw?path=${encodeURIComponent(media.path)}&v=${media.size}`;
    return (
      <div className="flex h-full flex-col">
        <div className="flex items-center gap-2 border-b px-3 py-2">
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            onClick={() => setMedia(null)}
            aria-label="Back to workspace files"
          >
            <ArrowLeft className="size-4" aria-hidden />
          </Button>
          <WorkspaceMediaIcon kind={kind} className="size-4 shrink-0" />
          <p className="min-w-0 truncate font-mono text-sm">{media.path}</p>
          <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
            {formatBytes(media.size)}
          </span>
        </div>
        <ScrollArea className="min-h-0 flex-1">
          <div className="flex min-h-full items-center justify-center p-3">
            {kind === "video" ? (
              <video
                key={src}
                src={src}
                controls
                playsInline
                preload="metadata"
                className="max-h-[70dvh] w-full rounded-lg bg-black"
                aria-label={`Video preview ${media.path}`}
              />
            ) : kind === "audio" ? (
              <div className="w-full max-w-md rounded-lg border bg-card p-6">
                <div className="mb-4 flex items-center justify-center gap-3">
                  <Music className="size-8 text-primary" aria-hidden />
                  <p className="truncate text-sm font-medium">{media.path.split("/").pop()}</p>
                </div>
                <audio key={src} src={src} controls className="w-full" aria-label={`Audio preview ${media.path}`} />
              </div>
            ) : (
              <img
                key={src}
                src={src}
                alt={media.path}
                className="max-h-[70dvh] w-full rounded-lg object-contain"
              />
            )}
          </div>
        </ScrollArea>
      </div>
    );
  }

  if (selected) {
    return (
      <div className="flex h-full flex-col">
        <div className="flex items-center gap-2 border-b px-3 py-2">
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            onClick={() => {
              setSelected(null);
              setContent(null);
              setEditing(false);
              setDraft(null);
            }}
            aria-label="Back to workspace files"
          >
            <ArrowLeft className="size-4" aria-hidden />
          </Button>
          <p className="min-w-0 truncate font-mono text-sm">{selected.path}</p>
          <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
            {formatBytes(selected.size)}
          </span>
          {!editing ? (
            <Button
              size="sm"
              variant="outline"
              className="h-7 shrink-0 gap-1.5"
              onClick={() => {
                setDraft(content ?? "");
                setEditing(true);
              }}
              disabled={truncated}
              aria-label={`Edit ${selected.path}`}
            >
              <Pencil className="size-3.5" aria-hidden />
              Edit
            </Button>
          ) : (
            <>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 shrink-0"
                onClick={() => {
                  setEditing(false);
                  setDraft(null);
                }}
                disabled={saving}
                aria-label="Cancel editing"
              >
                Cancel
              </Button>
              <Button
                size="sm"
                className="h-7 shrink-0 gap-1.5"
                onClick={() => void saveEdit()}
                disabled={saving || draft === null}
                aria-label="Save file"
              >
                {saving ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Save className="size-3.5" aria-hidden />}
                Save
              </Button>
            </>
          )}
        </div>
        {loadingFile ? (
          <div className="flex flex-1 items-center justify-center">
            <Loader2 className="size-5 animate-spin text-primary" aria-hidden />
          </div>
        ) : editing && draft !== null ? (
          <Textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="min-h-0 flex-1 resize-none rounded-none border-0 font-mono text-xs leading-relaxed focus-visible:ring-0"
            spellCheck={false}
            aria-label={`Editing ${selected.path}`}
          />
        ) : (
          <pre className="min-h-0 flex-1 overflow-auto p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words">
            {content || "(empty file)"}
          </pre>
        )}
        {truncated && (
          <p className="border-t px-3 py-1.5 text-[11px] text-muted-foreground">
            Content was truncated by the server — too large to edit here.
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <Button
          size="sm"
          variant="ghost"
          className="h-8 gap-1.5"
          onClick={() => void loadFiles()}
          disabled={loading}
          aria-label="Refresh workspace files"
        >
          <RefreshCw className={cn("size-3.5", loading && "animate-spin")} aria-hidden />
          Refresh
        </Button>
        {hasHtml && (
          <Button
            size="sm"
            variant="outline"
            className="h-8 gap-1.5"
            onClick={() => setHostingOpen(true)}
            aria-label="Host workspace as live site"
          >
            <Globe className="size-3.5" aria-hidden />
            Host site
          </Button>
        )}
        <span className="ml-auto text-[11px] text-muted-foreground">
          {files ? `${files.length} file${files.length === 1 ? "" : "s"}` : ""}
        </span>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="p-3">
          {loading && !files ? (
            <div className="flex justify-center py-8">
              <Loader2 className="size-5 animate-spin text-primary" aria-hidden />
            </div>
          ) : files && files.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
              <FolderOpen className="size-8 text-muted-foreground" aria-hidden />
              <p className="text-sm font-medium">Workspace is empty</p>
              <p className="max-w-60 text-xs text-muted-foreground">
                Files created by the agent&rsquo;s code live in a persistent
                sandbox workspace. They survive across runs — ask the agent to
                write a file and it will show up here.
              </p>
            </div>
          ) : (
            <div className="space-y-1">
              {files?.map((f) => (
                <div
                  key={f.path}
                  className="group flex items-center gap-1"
                >
                  <button
                    type="button"
                    onClick={() => void openFile(f)}
                    className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    aria-label={`Open ${f.path}`}
                  >
                    {workspaceMediaKind(f.path) ? (
                      <WorkspaceMediaIcon kind={workspaceMediaKind(f.path)!} className="size-3.5 shrink-0" />
                    ) : (
                      <FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    )}
                    <span className="min-w-0 flex-1 truncate font-mono text-xs">{f.path}</span>
                    <span className="shrink-0 text-[11px] text-muted-foreground">
                      {formatBytes(f.size)}
                    </span>
                  </button>
                  {f.path.toLowerCase().endsWith(".html") && (
                    <button
                      type="button"
                      onClick={() => setTab("preview")}
                      className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity hover:text-primary focus-visible:opacity-100 group-hover:opacity-100"
                      aria-label={`Preview ${f.path}`}
                    >
                      <Play className="size-3.5" aria-hidden />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </ScrollArea>

      <HostingDialog open={hostingOpen} onOpenChange={setHostingOpen} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Preview tab (live iframe of workspace HTML)
// ---------------------------------------------------------------------------

interface PreviewDevice {
  id: "desktop" | "mobile";
  label: string;
  icon: typeof Monitor;
  width: string;
}

const PREVIEW_DEVICES: PreviewDevice[] = [
  { id: "desktop", label: "Desktop", icon: Monitor, width: "100%" },
  { id: "mobile", label: "Mobile", icon: Smartphone, width: "390px" },
];

function PreviewTab() {
  const workspaceVersion = useUiStore((s) => s.workspaceVersion);
  const [files, setFiles] = useState<WorkspaceFile[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  const [reloadKey, setReloadKey] = useState(0);
  const [frameLoading, setFrameLoading] = useState(true);

  const loadFiles = useCallback(async () => {
    try {
      const res = await fetch("/api/sandbox/files", { cache: "no-store" });
      if (!res.ok) throw new Error("Could not list workspace files");
      const data = (await res.json()) as { files: WorkspaceFile[] };
      setFiles(data.files);
      setSelected((cur) => {
        if (cur && data.files.some((f) => f.path === cur)) return cur;
        const html =
          data.files.find((f) => f.path.toLowerCase() === "index.html") ??
          data.files.find((f) => f.path.toLowerCase().endsWith(".html"));
        return html?.path ?? null;
      });
    } catch {
      setFiles([]);
    }
  }, []);

  useEffect(() => {
    void loadFiles();
  }, [loadFiles, workspaceVersion]);

  const htmlFiles = useMemo(
    () => (files ?? []).filter((f) => f.path.toLowerCase().endsWith(".html")),
    [files],
  );
  const activePath = selected ?? htmlFiles[0]?.path ?? null;
  const deviceDef = PREVIEW_DEVICES.find((d) => d.id === device) ?? PREVIEW_DEVICES[0];

  if (!activePath) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
        <Globe className="size-8 text-muted-foreground" aria-hidden />
        <p className="text-sm font-medium">Nothing to preview yet</p>
        <p className="max-w-60 text-xs text-muted-foreground">
          Ask the agent to build a web page — index.html files it writes in the
          workspace appear here with a live preview.
        </p>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-1.5 border-b px-2 py-1.5">
        {/* entry file selector */}
        <select
          value={activePath}
          onChange={(e) => {
            setSelected(e.target.value);
            setFrameLoading(true);
          }}
          aria-label="Preview entry file"
          className="h-8 min-w-0 max-w-[45%] truncate rounded-md border bg-muted px-2 font-mono text-xs"
        >
          {htmlFiles.map((f) => (
            <option key={f.path} value={f.path}>
              {f.path}
            </option>
          ))}
        </select>

        {/* device toggle */}
        <div className="ml-auto flex items-center gap-1 rounded-lg bg-muted p-0.5">
          {PREVIEW_DEVICES.map((d) => {
            const Icon = d.icon;
            return (
              <button
                key={d.id}
                type="button"
                onClick={() => setDevice(d.id)}
                aria-label={`${d.label} preview`}
                aria-pressed={device === d.id}
                className={cn(
                  "flex size-7 items-center justify-center rounded-md transition-colors",
                  device === d.id
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="size-3.5" aria-hidden />
              </button>
            );
          })}
        </div>

        <Button
          size="icon"
          variant="ghost"
          className="size-7"
          onClick={() => {
            setReloadKey((k) => k + 1);
            setFrameLoading(true);
          }}
          aria-label="Reload preview"
        >
          <RefreshCw className="size-3.5" aria-hidden />
        </Button>
        <a
          href={`/api/sandbox/preview?path=${encodeURIComponent(activePath)}`}
          target="_blank"
          rel="noopener noreferrer"
          className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-primary"
          aria-label="Open preview in new tab"
        >
          <ExternalLink className="size-3.5" aria-hidden />
        </a>
      </div>

      <div className="relative min-h-0 flex-1 overflow-auto bg-[repeating-conic-gradient(#1a1a1a_0%_25%,#111_0%_50%)] bg-[length:16px_16px] p-2">
        <motion.div
          key={`${activePath}-${device}`}
          initial={{ opacity: 0, scale: 0.98 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.25, ease: "easeOut" }}
          className="mx-auto h-full"
          style={{ width: deviceDef.width, maxWidth: "100%" }}
        >
          <div className="relative h-full min-h-[320px] overflow-hidden rounded-lg border bg-white shadow-lg">
            {frameLoading && (
              <div className="absolute inset-0 flex items-center justify-center bg-card">
                <Loader2 className="size-5 animate-spin text-primary" aria-hidden />
              </div>
            )}
            <iframe
              key={reloadKey}
              src={`/api/sandbox/preview?path=${encodeURIComponent(activePath)}`}
              title="Workspace preview"
              className="h-full w-full"
              sandbox="allow-scripts allow-forms allow-popups allow-modals"
              onLoad={() => setFrameLoading(false)}
            />
          </div>
        </motion.div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Ports tab (agent-run dev servers, live preview)
// ---------------------------------------------------------------------------

interface DevServerRow {
  port: number;
  pid: number;
  command: string;
  startedAt: string;
  running: boolean;
  listening: boolean;
}

/** Quick-host the workspace over localhost for a limited time (TTL auto-stop). */
function WorkspaceHostCard() {
  const [ttl, setTtl] = useState("30");
  const [hosting, setHosting] = useState(false);
  const [hosted, setHosted] = useState<{ port: number; expiresAt: string } | null>(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (!hosted) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [hosted]);

  const host = async () => {
    setHosting(true);
    try {
      // Serve the whole workspace over localhost — the agent's files, live.
      const port = 3140;
      const res = await fetch("/api/sandbox/ports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          command: `python3 -m http.server ${port} --bind 127.0.0.1 --directory .`,
          port,
          ttlMinutes: Number(ttl),
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        server?: { listening?: boolean };
        expiresAt?: string | null;
        error?: string;
      } | null;
      if (!res.ok || !data?.server) throw new Error(data?.error ?? "Could not start the host");
      setHosted({ port, expiresAt: data.expiresAt ?? new Date(Date.now() + Number(ttl) * 60_000).toISOString() });
      toast.success(`Workspace hosted on localhost :${port} for ${ttl} min`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Host failed");
    } finally {
      setHosting(false);
    }
  };

  const stop = async () => {
    if (!hosted) return;
    try {
      await fetch(`/api/sandbox/ports?port=${hosted.port}`, { method: "DELETE" });
      toast.success("Workspace host stopped");
    } finally {
      setHosted(null);
    }
  };

  const remaining = hosted ? Math.max(0, Math.floor((new Date(hosted.expiresAt).getTime() - now) / 1000)) : 0;
  const mm = String(Math.floor(remaining / 60)).padStart(2, "0");
  const ss = String(remaining % 60).padStart(2, "0");

  return (
    <div className="mb-3 rounded-lg border border-primary/30 bg-primary/5 p-3">
      <div className="flex items-center gap-2">
        <Rocket className="size-4 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">Host workspace</p>
          <p className="text-xs text-muted-foreground">
            Serve the agent&apos;s files live on localhost — pick how long it stays up.
          </p>
        </div>
      </div>

      {hosted ? (
        <div className="mt-2.5 flex items-center gap-2">
          <Badge variant="outline" className="border-emerald-600/40 font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
            LIVE :{hosted.port}
          </Badge>
          <span className="flex items-center gap-1 font-mono text-[11px] tabular-nums text-muted-foreground">
            <Clock className="size-3" aria-hidden />
            {mm}:{ss} left
          </span>
          <a
            href={`/?XTransformPort=${hosted.port}`}
            target="_blank"
            rel="noreferrer"
            className="ml-auto inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs transition-colors hover:bg-accent"
            aria-label={`Open hosted workspace on port ${hosted.port} in a new tab`}
          >
            <ExternalLink className="size-3" aria-hidden />
            Open
          </a>
          <Button size="sm" variant="outline" className="h-7 gap-1.5 border-destructive/40 text-destructive hover:bg-destructive/10" onClick={() => void stop()}>
            <Square className="size-3" aria-hidden />
            Stop
          </Button>
        </div>
      ) : (
        <div className="mt-2.5 flex items-center gap-2">
          <Select value={ttl} onValueChange={setTtl}>
            <SelectTrigger className="h-8 w-[110px] shrink-0" aria-label="Host duration">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="15">15 minutes</SelectItem>
              <SelectItem value="30">30 minutes</SelectItem>
              <SelectItem value="60">1 hour</SelectItem>
            </SelectContent>
          </Select>
          <Button size="sm" className="h-8 gap-1.5" onClick={() => void host()} disabled={hosting}>
            {hosting ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Rocket className="size-3.5" aria-hidden />}
            Host now
          </Button>
        </div>
      )}
    </div>
  );
}

function PortsTab() {
  const [servers, setServers] = useState<DevServerRow[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [openPort, setOpenPort] = useState<number | null>(null);
  const [stopping, setStopping] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/sandbox/ports");
      if (!res.ok) throw new Error("Could not list ports");
      const data = (await res.json()) as { servers: DevServerRow[] };
      setServers(data.servers);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Ports error");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 8000);
    return () => clearInterval(t);
  }, [load]);

  const stop = async (port: number) => {
    setStopping(port);
    try {
      const res = await fetch(`/api/sandbox/ports?port=${port}`, { method: "DELETE" });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (data.ok) {
        toast.success(`Server on port ${port} stopped`);
        if (openPort === port) setOpenPort(null);
      } else {
        toast.error(data.error ?? "Stop failed");
      }
      await load();
    } finally {
      setStopping(null);
    }
  };

  if (openPort !== null) {
    return (
      <div className="flex h-full flex-col">
        <div className="flex items-center gap-2 border-b px-3 py-2">
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            onClick={() => setOpenPort(null)}
            aria-label="Back to ports list"
          >
            <ArrowLeft className="size-4" aria-hidden />
          </Button>
          <p className="min-w-0 truncate font-mono text-sm">Live — port {openPort}</p>
          <a
            href={`/?XTransformPort=${openPort}`}
            target="_blank"
            rel="noreferrer"
            className="ml-auto shrink-0"
            aria-label={`Open port ${openPort} in new tab`}
          >
            <ExternalLink className="size-4 text-muted-foreground transition-colors hover:text-primary" aria-hidden />
          </a>
        </div>
        <iframe
          key={openPort}
          src={`/?XTransformPort=${openPort}`}
          className="min-h-0 flex-1 bg-white"
          title={`Dev server preview on port ${openPort}`}
        />
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <Button
          size="sm"
          variant="ghost"
          className="h-8 gap-1.5"
          onClick={() => void load()}
          disabled={loading}
          aria-label="Refresh dev servers"
        >
          <RefreshCw className={cn("size-3.5", loading && "animate-spin")} aria-hidden />
          Refresh
        </Button>
        <span className="ml-auto text-[11px] text-muted-foreground">
          ports 3100–3199
        </span>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <div className="p-3">
          <WorkspaceHostCard />
          {servers && servers.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
              <Waypoints className="size-8 text-muted-foreground" aria-hidden />
              <p className="text-sm font-medium">No dev servers running</p>
              <p className="max-w-64 text-xs text-muted-foreground">
                Ask the agent to start one — e.g. &ldquo;start a dev server on port 3100&rdquo; —
                then open it here live. Great for interactive apps and APIs.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {servers?.map((s) => (
                <div key={s.port} className="rounded-lg border bg-card p-3">
                  <div className="flex items-center gap-2">
                    <Badge
                      variant="outline"
                      className={cn(
                        "font-mono text-[11px]",
                        s.listening
                          ? "border-emerald-600/40 text-emerald-700 dark:text-emerald-400"
                          : "border-amber-600/40 text-amber-700 dark:text-amber-400",
                      )}
                    >
                      {s.listening ? "LIVE" : "booting"}
                    </Badge>
                    <span className="font-mono text-sm font-medium">:{s.port}</span>
                    <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
                      pid {s.pid}
                    </span>
                  </div>
                  <p className="mt-1.5 truncate font-mono text-[11px] text-muted-foreground" title={s.command}>
                    {s.command}
                  </p>
                  <div className="mt-2 flex items-center gap-2">
                    <Button
                      size="sm"
                      className="h-7 gap-1.5"
                      disabled={!s.listening}
                      onClick={() => setOpenPort(s.port)}
                      aria-label={`Open live app on port ${s.port}`}
                    >
                      <Play className="size-3.5" aria-hidden />
                      Open live
                    </Button>
                    <a
                      href={`/?XTransformPort=${s.port}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs transition-colors hover:bg-accent"
                      aria-label={`Open port ${s.port} in new tab`}
                    >
                      <ExternalLink className="size-3" aria-hidden />
                      New tab
                    </a>
                    <Button
                      size="sm"
                      variant="outline"
                      className="ml-auto h-7 gap-1.5 border-destructive/40 text-destructive hover:bg-destructive/10"
                      onClick={() => void stop(s.port)}
                      disabled={stopping === s.port}
                      aria-label={`Stop server on port ${s.port}`}
                    >
                      {stopping === s.port ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Square className="size-3.5" aria-hidden />}
                      Stop
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Panel shell
// ---------------------------------------------------------------------------

export function ArtifactPanel({ attachments }: { attachments: AttachmentRef[] }) {
  const activeTab = useUiStore((s) => s.activeArtifactTab);
  const setTab = useUiStore((s) => s.setArtifactTab);

  return (
    <div className="flex h-full min-h-0 flex-col bg-card">
      <Tabs
        value={activeTab}
        onValueChange={(v) => setTab(v as ArtifactTab)}
        className="flex h-full min-h-0 flex-col gap-0"
      >
        <div className="border-b px-3 pt-2.5">
          <TabsList className="w-full">
            <TabsTrigger value="computer" className="min-w-0 flex-1 gap-1 px-1 text-[11px]" title="Android Agent Computer">
              <Monitor className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">Screen</span>
            </TabsTrigger>
            <TabsTrigger value="files" className="min-w-0 flex-1 gap-1 px-1.5 text-[11px]">
              <Archive className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">Files</span>
            </TabsTrigger>
            <TabsTrigger value="preview" className="min-w-0 flex-1 gap-1 px-1.5 text-[11px]">
              <Globe className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">Preview</span>
            </TabsTrigger>
            <TabsTrigger value="ports" className="min-w-0 flex-1 gap-1 px-1.5 text-[11px]">
              <Waypoints className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">Ports</span>
            </TabsTrigger>
            <TabsTrigger value="console" className="min-w-0 flex-1 gap-1 px-1.5 text-[11px]">
              <Terminal className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">Console</span>
            </TabsTrigger>
            <TabsTrigger value="workspace" className="min-w-0 flex-1 gap-1 px-1.5 text-[11px]">
              <FolderOpen className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">Workspace</span>
            </TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="computer" className="min-h-0 flex-1 mt-0">
          <ComputerTab />
        </TabsContent>
        <TabsContent value="files" className="min-h-0 flex-1 mt-0">
          <FilesTab attachments={attachments} />
        </TabsContent>
        <TabsContent value="preview" className="min-h-0 flex-1 mt-0">
          <PreviewTab />
        </TabsContent>
        <TabsContent value="ports" className="min-h-0 flex-1 mt-0">
          <PortsTab />
        </TabsContent>
        <TabsContent value="console" className="min-h-0 flex-1 mt-0">
          <ConsoleTab />
        </TabsContent>
        <TabsContent value="workspace" className="min-h-0 flex-1 mt-0">
          <WorkspaceTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}

export default ArtifactPanel;

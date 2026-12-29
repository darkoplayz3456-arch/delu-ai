"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { AnimatePresence, motion } from "framer-motion";
import "@xterm/xterm/css/xterm.css";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import type { OnMount } from "@monaco-editor/react";
import {
  Archive,
  ArrowLeft,
  ArrowUpDown,
  Braces,
  Check,
  ChevronRight,
  Clock,
  Cloud,
  Copy,
  Download,
  ExternalLink,
  FileCode,
  FileJson,
  FilePlus2,
  FileText,
  Film,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Globe,
  Hash,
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
  Search,
  Smartphone,
  Sparkles,
  Square,
  SquareTerminal,
  Terminal,
  TerminalSquare,
  Trash2,
  Upload,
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
import { Input } from "@/components/ui/input";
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
import { authHeaders } from "@/lib/auth-token";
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

function base64ToBlob(b64: string, mime: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/** Public URL for a VM file (same-user session, correct mime). */
function vmServeUrl(path: string): string {
  return `/api/vm/serve/${path.split("/").map(encodeURIComponent).join("/")}`;
}

// ---------------------------------------------------------------------------
// VM contracts (client side mirrors of /api/vm/*)
// ---------------------------------------------------------------------------

type VmMode = "native" | "cloud";

interface VmStatusPayload {
  mode: VmMode;
  profile?: { ramGb: number; diskGb: number; cores: number };
  vm?: { usedBytes: number; files: number; quotaBytes: number };
}

interface VmFileEntry {
  path: string;
  isDir: boolean;
  size: number;
  binary: boolean;
  mime: string | null;
  updatedAt?: string;
}

interface VmTreeResponse {
  used?: number;
  quotaBytes?: number;
  count?: number;
  tree: VmFileEntry[];
}

interface VmFileContentResponse {
  ok: boolean;
  content?: string;
  binary?: boolean;
  mime?: string | null;
  size?: number;
  error?: string;
}

interface VmExecResponse {
  mode: VmMode;
  ok: boolean;
  output: string;
  cwd?: string;
  exitCode?: number;
  timedOut?: boolean;
}

/** Shared, cached VM status — fetched once per browser session. */
let vmStatusCache: VmStatusPayload | null = null;
let vmStatusPromise: Promise<VmStatusPayload | null> | null = null;

async function fetchVmStatus(): Promise<VmStatusPayload | null> {
  if (vmStatusCache) return vmStatusCache;
  if (!vmStatusPromise) {
    vmStatusPromise = fetch("/api/vm/status", {
      cache: "no-store",
      headers: authHeaders(),
    })
      .then((res) => (res.ok ? (res.json() as Promise<VmStatusPayload>) : null))
      .then((data) => {
        vmStatusCache = data;
        return data;
      })
      .catch(() => null)
      .finally(() => {
        vmStatusPromise = null;
      });
  }
  return vmStatusPromise;
}

function useVmStatus(): { status: VmStatusPayload | null; resolved: boolean } {
  const [status, setStatus] = useState<VmStatusPayload | null>(vmStatusCache);
  const [resolved, setResolved] = useState<boolean>(vmStatusCache !== null);
  useEffect(() => {
    let alive = true;
    void fetchVmStatus().then((s) => {
      if (!alive) return;
      setStatus(s);
      setResolved(true);
    });
    return () => {
      alive = false;
    };
  }, []);
  return { status, resolved };
}

type VmMediaKind = "image" | "video" | "audio";

const VM_MEDIA_EXTS: Record<string, VmMediaKind> = {
  jpg: "image",
  jpeg: "image",
  png: "image",
  gif: "image",
  webp: "image",
  svg: "image",
  bmp: "image",
  ico: "image",
  mp4: "video",
  webm: "video",
  mov: "video",
  m4v: "video",
  mkv: "video",
  mp3: "audio",
  wav: "audio",
  ogg: "audio",
  m4a: "audio",
  flac: "audio",
};

function vmMediaKind(entry: { path: string; mime?: string | null }): VmMediaKind | null {
  const m = entry.mime ?? "";
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("video/")) return "video";
  if (m.startsWith("audio/")) return "audio";
  const ext = entry.path.split(".").pop()?.toLowerCase() ?? "";
  return VM_MEDIA_EXTS[ext] ?? null;
}

const MONACO_LANG_BY_EXT: Record<string, string> = {
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  ts: "typescript",
  tsx: "typescript",
  html: "html",
  htm: "html",
  css: "css",
  scss: "scss",
  less: "less",
  json: "json",
  md: "markdown",
  markdown: "markdown",
  py: "python",
  rb: "ruby",
  go: "go",
  rs: "rust",
  java: "java",
  c: "c",
  h: "c",
  cpp: "cpp",
  hpp: "cpp",
  cs: "csharp",
  php: "php",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  yml: "yaml",
  yaml: "yaml",
  xml: "xml",
  svg: "xml",
  sql: "sql",
  toml: "ini",
  ini: "ini",
  env: "ini",
};

function monacoLanguage(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return MONACO_LANG_BY_EXT[ext] ?? "plaintext";
}

interface VmTreeNode {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  binary: boolean;
  mime: string | null;
  children: VmTreeNode[];
}

/** Builds an expandable tree (dirs first) from the flat `?tree=1` list. */
function buildVmTree(entries: VmFileEntry[]): VmTreeNode[] {
  const root: VmTreeNode = {
    name: "",
    path: "",
    isDir: true,
    size: 0,
    binary: false,
    mime: null,
    children: [],
  };
  const dirMap = new Map<string, VmTreeNode>([["", root]]);

  const ensureDir = (dirPath: string): VmTreeNode => {
    const existing = dirMap.get(dirPath);
    if (existing) return existing;
    const idx = dirPath.lastIndexOf("/");
    const parentPath = idx === -1 ? "" : dirPath.slice(0, idx);
    const name = idx === -1 ? dirPath : dirPath.slice(idx + 1);
    const parent = ensureDir(parentPath);
    const node: VmTreeNode = {
      name,
      path: dirPath,
      isDir: true,
      size: 0,
      binary: false,
      mime: null,
      children: [],
    };
    parent.children.push(node);
    dirMap.set(dirPath, node);
    return node;
  };

  for (const e of entries) {
    const normalized = e.path.replace(/^\.\//, "").replace(/^\/+|\/+$/g, "");
    if (!normalized) continue;
    const idx = normalized.lastIndexOf("/");
    const parentPath = idx === -1 ? "" : normalized.slice(0, idx);
    const name = idx === -1 ? normalized : normalized.slice(idx + 1);
    const parent = ensureDir(parentPath);
    if (e.isDir) {
      if (dirMap.has(normalized)) continue;
      const node: VmTreeNode = {
        name,
        path: normalized,
        isDir: true,
        size: 0,
        binary: false,
        mime: e.mime ?? null,
        children: [],
      };
      parent.children.push(node);
      dirMap.set(normalized, node);
    } else {
      parent.children.push({
        name,
        path: normalized,
        isDir: false,
        size: e.size,
        binary: e.binary,
        mime: e.mime ?? null,
        children: [],
      });
    }
  }

  const sortRec = (n: VmTreeNode) => {
    n.children.sort(
      (a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name),
    );
    n.children.forEach(sortRec);
  };
  sortRec(root);
  return root.children;
}

// ---------------------------------------------------------------------------
// Computer tab — the live "K K Cloud Computer" screen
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
        <span className="font-semibold text-sm">K K Cloud Computer</span>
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
              <p className="font-medium text-sm">K K Cloud Computer</p>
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
// Session uploads — legacy attachment viewer (ZIP / image / text), now a
// secondary section of the Files tab below the VM tree.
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
  const previewable = node.isText || IMAGE_ENTRY_EXTS.has(entryExt(node.path)) || MEDIA_ENTRY_EXTS.has(entryExt(node.path));
  return (
    <button
      type="button"
      disabled={loading}
      onClick={() => onOpenEntry(node.path)}
      className={cn(
        "flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-sm transition-colors",
        previewable
          ? "hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          : "cursor-default text-muted-foreground",
      )}
      style={{ paddingLeft: `${depth * 14 + 22}px` }}
      aria-label={previewable ? `Preview ${node.name}` : node.name}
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

type UploadPreviewState =
  | { type: "none" }
  | { type: "image"; src: string; name: string }
  | { type: "text"; title: string; content: string; truncated: boolean; fileId?: string; isEntry?: boolean }
  | { type: "binary"; title: string; meta: string; fileId: string; isEntry?: boolean };

const IMAGE_ENTRY_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico"]);
const MEDIA_ENTRY_EXTS = new Set(["mp4", "webm", "mov", "mkv", "mp3", "wav", "ogg", "m4a", "flac", "aac"]);

function entryExt(path: string): string {
  const base = path.split("/").pop() ?? path;
  const parts = base.split(".");
  return parts.length > 1 ? parts.pop()!.toLowerCase() : "";
}

// ---------------------------------------------------------------------------
// Lazy archive browser — big zips/tarballs are NEVER extracted at upload.
// The listing comes from /api/files/<id>/zip-list (central directory only for
// zips, streaming header walk for tar.gz — no extraction, ms-fast on 200MB
// archives). Text entries preview via the server-capped endpoint, binary
// entries download through the raw route. The listing is fetched once and
// cached in component state; long pages render with "Load more" paging.
// ---------------------------------------------------------------------------

interface ZipListingEntry {
  path: string;
  sizeBytes: number;
  compressedSize: number;
  isDir: boolean;
}

interface ZipListing {
  ok?: boolean;
  format?: string;
  entries: ZipListingEntry[];
  entryCount?: number;
  fileCount?: number;
  dirCount?: number;
  totalUncompressedBytes?: number;
  totalCompressedBytes?: number;
  archiveBytes?: number;
  maxEntries?: number;
  truncated?: boolean;
  error?: string;
}

const ZIP_BROWSER_PAGE_SIZE = 300;

function ZipBrowser({
  fileId,
  archiveBytes,
  onOpenEntry,
  loadingEntry,
}: {
  fileId: string;
  archiveBytes: number;
  onOpenEntry: (path: string) => void;
  loadingEntry: string | null;
}) {
  const [listing, setListing] = useState<ZipListing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [visible, setVisible] = useState(ZIP_BROWSER_PAGE_SIZE);

  // Fetch the listing ONCE per archive — cached in state while mounted.
  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/files/${fileId}/zip-list`);
      const data = (await res.json().catch(() => null)) as (ZipListing & { error?: string }) | null;
      if (!res.ok || !data) throw new Error(data?.error || "Could not list the archive");
      setListing(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not list the archive");
    } finally {
      setLoading(false);
    }
  }, [fileId]);

  useEffect(() => {
    void load();
  }, [load]);

  const q = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    const all = listing?.entries ?? [];
    if (!q) return all;
    return all.filter((e) => e.path.toLowerCase().includes(q));
  }, [listing, q]);

  const shown = filtered.slice(0, visible);
  const remaining = filtered.length - shown.length;
  const totalFiles = listing?.fileCount ?? listing?.entryCount;
  const uncompressed = listing?.totalUncompressedBytes;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
        <label className="relative min-w-[160px] flex-1">
          <span className="sr-only">Search archive entries</span>
          <Search
            className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setVisible(ZIP_BROWSER_PAGE_SIZE);
            }}
            placeholder="Search entries…"
            className="h-8 pl-7 text-xs"
            aria-label="Search archive entries"
          />
        </label>
        <span className="text-[11px] text-muted-foreground">
          {listing
            ? `${filtered.length === listing.entries.length ? "" : `${filtered.length} of `}${listing.entryCount ?? listing.entries.length} entr${(listing.entryCount ?? listing.entries.length) === 1 ? "y" : "ies"}${typeof totalFiles === "number" ? ` · ${totalFiles} files` : ""}${typeof uncompressed === "number" ? ` · ${formatBytes(uncompressed)} uncompressed` : ""} · archive ${formatBytes(archiveBytes)}`
            : "…"}
        </span>
      </div>

      {loading && (
        <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
          <Loader2 className="size-4 animate-spin text-primary" aria-hidden />
          Reading archive index…
        </div>
      )}

      {!loading && error && (
        <div className="flex flex-col items-center gap-2 py-6 text-center">
          <p className="text-xs text-muted-foreground">{error}</p>
          <Button size="sm" variant="outline" className="h-7 px-2 text-[11px]" onClick={() => void load()}>
            <RefreshCw className="size-3" aria-hidden />
            Retry
          </Button>
        </div>
      )}

      {!loading && !error && (
        <>
          {listing?.truncated && (
            <p className="border-b bg-muted/40 px-3 py-1.5 text-[11px] text-muted-foreground">
              Showing the first {(listing.maxEntries ?? 2000).toLocaleString()} of{" "}
              {(listing.entryCount ?? 0).toLocaleString()} entries — use search to find a file.
            </p>
          )}
          <div className="max-h-96 overflow-y-auto py-1" role="list" aria-label="Archive entries">
            {shown.map((e) => {
              if (e.isDir) {
                return (
                  <div
                    key={`d:${e.path}`}
                    role="listitem"
                    className="flex items-center gap-1.5 px-3 py-1 text-sm text-muted-foreground"
                  >
                    <Folder className="size-3.5 shrink-0 text-primary/70" aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{e.path}</span>
                    <span className="shrink-0 text-[11px]">folder</span>
                  </div>
                );
              }
              const isLoading = loadingEntry === e.path;
              return (
                <button
                  key={e.path}
                  type="button"
                  role="listitem"
                  disabled={isLoading}
                  onClick={() => onOpenEntry(e.path)}
                  className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-sm transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label={`Open ${e.path}`}
                >
                  {isLoading ? (
                    <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" aria-hidden />
                  ) : (
                    <FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  )}
                  <span className="min-w-0 flex-1 truncate">{e.path}</span>
                  <span className="shrink-0 text-[11px] text-muted-foreground">
                    {formatBytes(e.sizeBytes)}
                  </span>
                </button>
              );
            })}
            {!shown.length && (
              <p className="px-3 py-6 text-center text-xs text-muted-foreground">
                No entries match “{query}”.
              </p>
            )}
          </div>
          {remaining > 0 && (
            <div className="border-t px-3 py-2">
              <Button
                size="sm"
                variant="outline"
                className="h-7 w-full text-[11px]"
                onClick={() => setVisible((v) => v + ZIP_BROWSER_PAGE_SIZE)}
                aria-label={`Load ${Math.min(remaining, ZIP_BROWSER_PAGE_SIZE)} more entries`}
              >
                Load more ({remaining.toLocaleString()} remaining)
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function ZipArchiveCard({
  attachment,
  loadingEntry,
  onOpenEntry,
  onImport,
  importing,
}: {
  attachment: AttachmentRef;
  loadingEntry: string | null;
  onOpenEntry: (path: string) => void;
  onImport?: () => void;
  importing?: boolean;
}) {
  // Legacy small archives carry a pre-built entry tree; large lazy archives
  // (uploads ≥ this fix) keep entries empty and browse via /zip-list instead.
  const storedEntries = useMemo(() => attachment.entries ?? [], [attachment]);
  const tree = useMemo(() => buildZipTree(storedEntries), [storedEntries]);
  const notes = (attachment as AttachmentRef & { notes?: string[] }).notes ?? [];
  const countLabel = storedEntries.length || attachment.entryCount;
  return (
    <div className="rounded-lg border">
      <div className="flex items-center gap-2 border-b bg-muted/50 px-3 py-2">
        <Archive className="size-4 shrink-0 text-primary" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-sm font-medium">
          {attachment.name}
        </span>
        <Badge variant="secondary" className="text-[11px]">
          {typeof countLabel === "number" ? `${countLabel} entries` : "archive"}
        </Badge>
        {onImport && (
          <Button
            size="sm"
            variant="outline"
            className="h-7 gap-1.5 px-2 text-[11px]"
            disabled={importing}
            onClick={onImport}
            aria-label="Import archive into the workspace"
          >
            {importing ? (
              <Loader2 className="size-3 animate-spin" aria-hidden />
            ) : (
              <FolderInput className="size-3" aria-hidden />
            )}
            {importing ? "Importing…" : "Import to workspace"}
          </Button>
        )}
      </div>
      {notes.length > 0 && (
        <div className="border-b bg-muted/30 px-3 py-1.5">
          {notes.map((n, i) => (
            <p key={i} className="truncate text-[11px] text-muted-foreground">{n}</p>
          ))}
        </div>
      )}
      {storedEntries.length > 0 ? (
        <div className="max-h-72 overflow-y-auto py-1">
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
      ) : (
        <ZipBrowser
          fileId={attachment.fileId}
          archiveBytes={attachment.size}
          onOpenEntry={onOpenEntry}
          loadingEntry={loadingEntry}
        />
      )}
    </div>
  );
}

function SessionUploads({ uploads, onImported }: { uploads: AttachmentRef[]; onImported?: () => void }) {
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<UploadPreviewState>({ type: "none" });
  const [loadingEntry, setLoadingEntry] = useState<string | null>(null);
  const [importingId, setImportingId] = useState<string | null>(null);

  // Zip entry preview — images open inline, text uses the server-truncated
  // preview endpoint, anything else offers a download. A big entry (up to
  // 128MB) never floods the browser tab.
  const openEntry = useCallback(async (fileId: string, entry: string, name: string) => {
    setLoadingEntry(entry);
    const e = entryExt(entry);
    try {
      if (IMAGE_ENTRY_EXTS.has(e)) {
        const res = await fetch(`/api/files/${fileId}/raw?entry=${encodeURIComponent(entry)}`);
        if (!res.ok) throw new Error(`Could not read ${name}`);
        const blob = await res.blob();
        const src = URL.createObjectURL(blob);
        setPreview({ type: "image", src, name });
        return;
      }
      const res = await fetch(
        `/api/files/${fileId}/raw?entry=${encodeURIComponent(entry)}&preview=1`,
      );
      const data = (await res.json().catch(() => null)) as
        | { ok?: boolean; text?: string; truncated?: boolean; binary?: boolean; meta?: string; size?: number }
        | null;
      if (!res.ok || !data) throw new Error(`Could not read ${name}`);
      if (data.binary) {
        setPreview({ type: "binary", title: name, meta: data.meta ?? "Binary file", fileId, isEntry: true });
      } else {
        setPreview({ type: "text", title: name, content: data.text ?? "", truncated: Boolean(data.truncated), fileId, isEntry: true });
      }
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
        fileId: att.fileId,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Preview failed");
    } finally {
      setLoadingEntry(null);
    }
  }, []);

  // ZIP → workspace import: extracts the whole archive into the VM so the
  // builder can edit and host it.
  const importZip = useCallback(async (att: AttachmentRef) => {
    setImportingId(att.fileId);
    try {
      const res = await fetch("/api/vm/files", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ importZip: att.fileId, targetDir: "" }),
      });
      const data = (await res.json().catch(() => null)) as
        | { ok?: boolean; imported?: number; skipped?: number; bytes?: number; error?: string; notes?: string[] }
        | null;
      if (!res.ok || !data?.ok) throw new Error(data?.error ?? "Import failed");
      toast.success(
        `Imported ${data.imported ?? 0} file${(data.imported ?? 0) === 1 ? "" : "s"} into the workspace${data.skipped ? ` · ${data.skipped} skipped` : ""}`,
      );
      onImported?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Import failed");
    } finally {
      setImportingId(null);
    }
  }, [onImported]);

  if (!uploads.length) return null;

  if (preview.type === "image") {
    return (
      <div className="flex min-h-[300px] flex-col rounded-lg border">
        <div className="flex items-center gap-2 border-b px-2 py-1.5">
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            onClick={() => {
              if (preview.src.startsWith("blob:")) URL.revokeObjectURL(preview.src);
              setPreview({ type: "none" });
            }}
            aria-label="Back to files"
          >
            <ArrowLeft className="size-4" aria-hidden />
          </Button>
          <p className="min-w-0 truncate text-sm font-medium">
            {preview.name}
          </p>
        </div>
        <div className="flex justify-center p-3">
          <img
            src={preview.src}
            alt={preview.name}
            className="max-h-[50dvh] w-auto max-w-full rounded-lg object-contain"
          />
        </div>
      </div>
    );
  }

  if (preview.type === "text") {
    return (
      <div className="flex min-h-[300px] flex-col rounded-lg border">
        <div className="flex items-center gap-2 border-b px-2 py-1.5">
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
          {preview.fileId && (
            <a
              href={`/api/files/${preview.fileId}/raw${preview.isEntry ? `?entry=${encodeURIComponent(preview.title)}` : ""}&download=1`}
              className="ml-auto flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              download={preview.title}
              aria-label="Download this file"
            >
              <Download className="size-3.5" aria-hidden />
            </a>
          )}
        </div>
        {preview.truncated && (
          <p className="border-b bg-muted/40 px-3 py-1 text-[11px] text-muted-foreground">
            Preview truncated — showing the first 400KB. Download for the full file.
          </p>
        )}
        <pre className="max-h-80 overflow-auto p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words">
          {preview.content || "(empty file)"}
        </pre>
      </div>
    );
  }

  if (preview.type === "binary") {
    return (
      <div className="flex min-h-[300px] flex-col rounded-lg border">
        <div className="flex items-center gap-2 border-b px-2 py-1.5">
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
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <Archive className="size-8 text-muted-foreground" aria-hidden />
          <p className="text-sm text-muted-foreground">{preview.meta}</p>
          <a
            href={`/api/files/${preview.fileId}/raw${preview.isEntry ? `?entry=${encodeURIComponent(preview.title)}` : ""}&download=1`}
            download={preview.title}
            className="flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors hover:bg-accent"
          >
            <Download className="size-3.5" aria-hidden />
            Download file
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="mt-3 border-t border-[var(--border)] pt-2">
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger
          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
          aria-label="Toggle session uploads"
        >
          <ChevronRight
            className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")}
            aria-hidden
          />
          <Archive className="size-3.5 shrink-0" aria-hidden />
          <span>Session uploads ({uploads.length})</span>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="space-y-3 pt-2">
            {uploads.map((att) => {
              if (att.kind === "image") {
                return (
                  <button
                    key={att.fileId}
                    type="button"
                    onClick={() => setPreview({ type: "image", src: `/api/files/${att.fileId}/raw`, name: att.name })}
                    className="group block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    aria-label={`Preview image ${att.name}`}
                  >
                    <div className="overflow-hidden rounded-lg border">
                      <img
                        src={`/api/files/${att.fileId}/raw`}
                        alt={att.name}
                        className="max-h-40 w-full bg-muted object-contain transition-transform group-hover:scale-[1.02]"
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
                    onImport={() => void importZip(att)}
                    importing={importingId === att.fileId}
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
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Monaco editor (client only) + Files tab backed by /api/vm/files
// ---------------------------------------------------------------------------

const MonacoEditor = dynamic(() => import("@monaco-editor/react"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full items-center justify-center">
      <Loader2 className="size-5 animate-spin text-[var(--brand)]" aria-hidden />
    </div>
  ),
});

const EDITABLE_MAX_BYTES = 200 * 1024;

const EXT_ICON_STYLES: Array<{
  exts: string[];
  icon: LucideIcon;
  color: string;
}> = [
  { exts: ["ts", "tsx"], icon: Braces, color: "text-sky-400" },
  { exts: ["js", "jsx", "mjs", "cjs"], icon: FileCode, color: "text-amber-300" },
  { exts: ["json"], icon: FileJson, color: "text-lime-300" },
  { exts: ["py"], icon: FileCode, color: "text-emerald-300" },
  { exts: ["html", "htm"], icon: Globe, color: "text-orange-300" },
  { exts: ["css", "scss", "less"], icon: FileCode, color: "text-fuchsia-300" },
  { exts: ["md", "txt", "rst"], icon: FileText, color: "text-zinc-200" },
  { exts: ["sh", "bash", "zsh"], icon: TerminalSquare, color: "text-emerald-400" },
  { exts: ["sql", "db", "sqlite"], icon: Hash, color: "text-rose-300" },
  { exts: ["java", "kt", "smali"], icon: FileCode, color: "text-red-300" },
  { exts: ["rs"], icon: FileCode, color: "text-orange-400" },
  { exts: ["go"], icon: FileCode, color: "text-cyan-300" },
  { exts: ["yaml", "yml", "toml", "ini", "cfg", "env"], icon: FileText, color: "text-violet-300" },
  { exts: ["apk", "jar", "exe", "bin", "so", "dex"], icon: Archive, color: "text-red-400" },
];

function VmFileIcon({
  node,
  className,
}: {
  node: Pick<VmTreeNode, "path" | "isDir" | "binary" | "mime">;
  className?: string;
}) {
  if (node.isDir) {
    return <Folder className={cn(className, "text-[var(--brand)]/90")} aria-hidden />;
  }
  const kind = vmMediaKind({ path: node.path, mime: node.mime ?? undefined });
  if (kind === "image") return <ImageIcon className={cn(className, "text-[#d9a441]")} aria-hidden />;
  if (kind === "video") return <Film className={cn(className, "text-[#d9a441]")} aria-hidden />;
  if (kind === "audio") return <Music className={cn(className, "text-[#d9a441]")} aria-hidden />;
  const ext = node.path.includes(".") ? node.path.split(".").pop()!.toLowerCase() : "";
  const styled = EXT_ICON_STYLES.find((s) => s.exts.includes(ext));
  if (styled) {
    const Icon = styled.icon;
    return <Icon className={cn(className, styled.color)} aria-hidden />;
  }
  if (node.binary) {
    return <FileText className={cn(className, "text-[var(--muted-foreground)]")} aria-hidden />;
  }
  return <FileCode className={cn(className, "text-[var(--muted-foreground)]")} aria-hidden />;
}

function VmTreeRow({
  node,
  depth,
  index,
  expanded,
  editorPath,
  deletingPath,
  onToggleDir,
  onOpen,
  onEdit,
  onDownload,
  onDelete,
  onRename,
  onDuplicate,
  onCopyPath,
}: {
  node: VmTreeNode;
  depth: number;
  index: number;
  expanded: Set<string>;
  editorPath: string | null;
  deletingPath: string | null;
  onToggleDir: (path: string) => void;
  onOpen: (node: VmTreeNode) => void;
  onEdit: (node: VmTreeNode) => void;
  onDownload: (node: VmTreeNode) => void;
  onDelete: (node: VmTreeNode) => void;
  onRename: (node: VmTreeNode) => void;
  onDuplicate: (node: VmTreeNode) => void;
  onCopyPath: (node: VmTreeNode) => void;
}) {
  if (node.isDir) {
    const open = expanded.has(node.path);
    return (
      <div>
        <motion.button
          type="button"
          onClick={() => onToggleDir(node.path)}
          initial={{ opacity: 0, x: -8 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.22, delay: Math.min(index * 0.025, 0.4), ease: "easeOut" }}
          whileHover={{ x: 2 }}
          whileTap={{ scale: 0.985 }}
          className="flex w-full items-center gap-1.5 rounded-md py-1.5 text-left text-sm transition-colors hover:bg-[var(--accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          style={{ paddingLeft: `${depth * 14 + 8}px`, paddingRight: "8px" }}
          aria-expanded={open}
          aria-label={`Toggle folder ${node.path}`}
        >
          <ChevronRight
            className={cn(
              "size-3.5 shrink-0 text-[var(--muted-foreground)] transition-transform duration-200",
              open && "rotate-90",
            )}
            aria-hidden
          />
          <VmFileIcon node={node} className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1 truncate text-[var(--foreground)]">{node.name}</span>
          <motion.span
            key={node.children.length}
            initial={{ scale: 1.3, color: "var(--brand)" }}
            animate={{ scale: 1, color: "" }}
            transition={{ duration: 0.3 }}
            className="shrink-0 text-[10px] tabular-nums text-[var(--muted-foreground)]"
          >
            {node.children.length}
          </motion.span>
        </motion.button>
        <AnimatePresence initial={false}>
          {open && (
            <motion.div
              key="children"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="overflow-hidden"
            >
              {node.children.map((child, i) => (
                <VmTreeRow
                  key={child.path}
                  node={child}
                  depth={depth + 1}
                  index={i}
                  expanded={expanded}
                  editorPath={editorPath}
                  deletingPath={deletingPath}
                  onToggleDir={onToggleDir}
                  onOpen={onOpen}
                  onEdit={onEdit}
                  onDownload={onDownload}
                  onDelete={onDelete}
                  onRename={onRename}
                  onDuplicate={onDuplicate}
                  onCopyPath={onCopyPath}
                />
              ))}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    );
  }

  const editable = !node.binary && node.size <= EDITABLE_MAX_BYTES && !vmMediaKind(node);
  const isEditorFile = editorPath === node.path;
  const deleting = deletingPath === node.path;

  return (
    <motion.div
      initial={{ opacity: 0, x: -8 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.22, delay: Math.min(index * 0.025, 0.4), ease: "easeOut" }}
      className={cn(
        "group flex items-center gap-1 pr-1.5 transition-colors",
        isEditorFile && "bg-[var(--muted)]",
      )}
      style={{ paddingLeft: `${depth * 14 + 22}px` }}
    >
      <motion.button
        type="button"
        onClick={() => onOpen(node)}
        whileHover={{ x: 2 }}
        whileTap={{ scale: 0.985 }}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-md py-1.5 pl-1.5 text-left text-sm transition-colors hover:bg-[var(--accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`Open ${node.path}`}
      >
        {vmMediaKind({ path: node.path, mime: node.mime ?? undefined }) === "image" ? (
          <img
            src={vmServeUrl(node.path)}
            alt=""
            aria-hidden
            className="size-5 shrink-0 rounded-sm border border-[var(--border)] bg-[var(--secondary)] object-cover"
          />
        ) : (
          <VmFileIcon node={node} className="size-3.5 shrink-0" />
        )}
        <span
          className={cn(
            "min-w-0 flex-1 truncate",
            isEditorFile ? "text-[var(--brand)]" : "text-[var(--foreground)]",
          )}
        >
          {node.name}
        </span>
        <span className="shrink-0 text-[10px] tabular-nums text-[var(--muted-foreground)]">
          {formatBytes(node.size)}
        </span>
      </motion.button>
      <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
        {editable && (
          <button
            type="button"
            onClick={() => onEdit(node)}
            className="flex size-6 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--border)] hover:text-[var(--foreground)]"
            aria-label={`Edit ${node.name}`}
            title="Edit"
          >
            <Pencil className="size-3.5" aria-hidden />
          </button>
        )}
        <button
          type="button"
          onClick={() => onRename(node)}
          className="flex size-6 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--border)] hover:text-[var(--foreground)]"
          aria-label={`Rename or move ${node.name}`}
          title="Rename / move"
        >
          <ArrowUpDown className="size-3.5" aria-hidden />
        </button>
        <button
          type="button"
          onClick={() => onDuplicate(node)}
          className="flex size-6 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--border)] hover:text-[var(--foreground)]"
          aria-label={`Duplicate ${node.name}`}
          title="Duplicate"
        >
          <Copy className="size-3.5" aria-hidden />
        </button>
        <button
          type="button"
          onClick={() => onCopyPath(node)}
          className="flex size-6 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--border)] hover:text-[var(--foreground)]"
          aria-label={`Copy path of ${node.name}`}
          title="Copy path"
        >
          <Hash className="size-3.5" aria-hidden />
        </button>
        <button
          type="button"
          onClick={() => onDownload(node)}
          className="flex size-6 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--border)] hover:text-[var(--foreground)]"
          aria-label={`Download ${node.name}`}
          title="Download"
        >
          <Download className="size-3.5" aria-hidden />
        </button>
        <button
          type="button"
          onClick={() => onDelete(node)}
          disabled={deleting}
          className="flex size-6 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--border)] hover:text-destructive"
          aria-label={`Delete ${node.name}`}
          title="Delete"
        >
          {deleting ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
          ) : (
            <Trash2 className="size-3.5" aria-hidden />
          )}
        </button>
      </div>
    </motion.div>
  );
}

interface VmEditorFile {
  path: string;
  initial: string;
}

type VmSortKey = "name" | "size" | "recent";

function VmFilesToolbar({
  loading,
  onRefresh,
  usage,
  fileCount,
  composer,
  composerValue,
  creating,
  onComposerChange,
  onComposerValueChange,
  onCreate,
  onCancelComposer,
  canHostSite,
  onHostSite,
  search,
  onSearchChange,
  sort,
  onSortChange,
  onUpload,
  uploading,
}: {
  loading: boolean;
  onRefresh: () => void;
  usage: { used: number; quota: number } | null;
  fileCount: number;
  composer: "file" | "folder" | null;
  composerValue: string;
  creating: boolean;
  onComposerChange: (kind: "file" | "folder" | null) => void;
  onComposerValueChange: (value: string) => void;
  onCreate: () => void;
  onCancelComposer: () => void;
  canHostSite: boolean;
  onHostSite: () => void;
  search: string;
  onSearchChange: (value: string) => void;
  sort: VmSortKey;
  onSortChange: (key: VmSortKey) => void;
  onUpload: (files: FileList | null) => void;
  uploading: boolean;
}) {
  const pct =
    usage && usage.quota > 0 ? Math.min(100, (usage.used / usage.quota) * 100) : 0;

  return (
    <div className="shrink-0 border-b border-[var(--border)] px-2.5 py-2">
      <div className="flex items-center gap-1">
        <Button
          size="sm"
          variant="ghost"
          className="h-7 gap-1.5 px-2 text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          onClick={() => onComposerChange("file")}
          aria-label="New file"
        >
          <FilePlus2 className="size-3.5" aria-hidden />
          New file
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="h-7 gap-1.5 px-2 text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          onClick={() => onComposerChange("folder")}
          aria-label="New folder"
        >
          <FolderPlus className="size-3.5" aria-hidden />
          New folder
        </Button>
        <label
          className={cn(
            "flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
            uploading && "pointer-events-none opacity-60",
          )}
          aria-label="Upload files from your computer"
        >
          {uploading ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
          ) : (
            <Upload className="size-3.5" aria-hidden />
          )}
          Upload
          <input
            type="file"
            multiple
            className="sr-only"
            onChange={(e) => {
              onUpload(e.target.files);
              e.currentTarget.value = "";
            }}
          />
        </label>
        <Button
          size="sm"
          variant="ghost"
          className="h-7 gap-1.5 px-2 text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          onClick={onRefresh}
          disabled={loading}
          aria-label="Refresh files"
        >
          <RefreshCw className={cn("size-3.5", loading && "animate-spin")} aria-hidden />
          Refresh
        </Button>
        {canHostSite && (
          <Button
            size="sm"
            variant="ghost"
            className="h-7 gap-1.5 px-2 text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
            onClick={onHostSite}
            aria-label="Host site"
          >
            <Globe className="size-3.5" aria-hidden />
            Host site
          </Button>
        )}
        <span className="ml-auto shrink-0 text-[11px] text-[var(--muted-foreground)]">
          {fileCount} file{fileCount === 1 ? "" : "s"}
        </span>
      </div>

      {/* Search + sort row */}
      <div className="mt-2 flex items-center gap-1.5">
        <div className="relative min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-[var(--faint)]"
            aria-hidden
          />
          <Input
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search files…"
            className="h-7 border-[var(--border)] bg-[var(--muted)] pl-8 pr-7 font-mono text-xs text-[var(--foreground)] placeholder:text-[var(--faint)] focus-visible:ring-[var(--brand)]/50"
            aria-label="Search workspace files"
          />
          {search && (
            <button
              type="button"
              onClick={() => onSearchChange("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--faint)] transition-colors hover:text-[var(--foreground)]"
              aria-label="Clear search"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          )}
        </div>
        <Select value={sort} onValueChange={(v) => onSortChange(v as VmSortKey)}>
          <SelectTrigger
            className="h-7 w-28 shrink-0 border-[var(--border)] bg-[var(--muted)] text-xs text-[var(--muted-foreground)]"
            aria-label="Sort files"
          >
            <span className="flex items-center gap-1.5">
              <ArrowUpDown className="size-3" aria-hidden />
              <SelectValue />
            </span>
          </SelectTrigger>
          <SelectContent className="border-[var(--border)] bg-[var(--muted)] text-xs">
            <SelectItem value="name" className="text-[var(--foreground)]">Name</SelectItem>
            <SelectItem value="size" className="text-[var(--foreground)]">Size</SelectItem>
            <SelectItem value="recent" className="text-[var(--foreground)]">Recent</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <AnimatePresence initial={false}>
        {composer && (
          <motion.div
            key="composer"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="overflow-hidden"
          >
            <div className="mt-2 flex items-center gap-1.5 pt-1">
              <Input
                autoFocus
                value={composerValue}
                onChange={(e) => onComposerValueChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") onCreate();
                  if (e.key === "Escape") onCancelComposer();
                }}
                placeholder={
                  composer === "folder"
                    ? "folder path, e.g. src/components"
                    : "file path, e.g. src/app.js"
                }
                className="h-7 border-[var(--border)] bg-[var(--muted)] font-mono text-xs text-[var(--foreground)] placeholder:text-[var(--faint)] focus-visible:ring-[var(--brand)]/50"
                aria-label="New entry path"
              />
              <Button
                size="sm"
                className="h-7 shrink-0 gap-1.5"
                onClick={onCreate}
                disabled={creating || !composerValue.trim()}
                aria-label="Create entry"
              >
                {creating ? (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                ) : (
                  <Check className="size-3.5" aria-hidden />
                )}
                Create
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 shrink-0"
                onClick={onCancelComposer}
                aria-label="Cancel creating"
              >
                Cancel
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {usage && usage.quota > 0 && (
        <div className="mt-2 flex items-center gap-2">
          <div
            className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-[var(--border)]"
            role="progressbar"
            aria-valuenow={Math.round(pct)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="VM disk usage"
          >
            <motion.div
              className={cn(
                "h-full rounded-full",
                pct > 90 ? "bg-destructive" : "bg-[var(--brand)]",
              )}
              initial={{ width: 0 }}
              animate={{ width: `${pct}%` }}
              transition={{ type: "spring", stiffness: 120, damping: 22 }}
            />
          </div>
          <span className="shrink-0 font-mono text-[10px] tabular-nums text-[var(--muted-foreground)]">
            {formatBytes(usage.used)} / {formatBytes(usage.quota)}
          </span>
        </div>
      )}
    </div>
  );
}

function FilesTab({ attachments }: { attachments: AttachmentRef[] }) {
  const workspaceVersion = useUiStore((s) => s.workspaceVersion);
  const bumpWorkspaceVersion = useUiStore((s) => s.bumpWorkspace);
  const { status: vmStatus } = useVmStatus();

  const [entries, setEntries] = useState<VmFileEntry[] | null>(null);
  const [usage, setUsage] = useState<{ used: number; quota: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const firstLoadRef = useRef(false);

  const [composer, setComposer] = useState<"file" | "folder" | null>(null);
  const [composerValue, setComposerValue] = useState("");
  const [creating, setCreating] = useState(false);

  // smart file manager: search / sort / rename / duplicate / upload
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<VmSortKey>("name");
  const [renaming, setRenaming] = useState<{ from: string; to: string } | null>(null);
  const [movingEntry, setMovingEntry] = useState(false);
  const [uploading, setUploading] = useState(false);

  const [deletingPath, setDeletingPath] = useState<string | null>(null);
  const [imagePreview, setImagePreview] = useState<{ path: string; name: string } | null>(null);
  const [hostingOpen, setHostingOpen] = useState(false);

  const [editorFile, setEditorFile] = useState<VmEditorFile | null>(null);
  const [editorDraft, setEditorDraft] = useState<string | null>(null);
  const [editorLoading, setEditorLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  const loadTree = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/vm/files?tree=1", {
        cache: "no-store",
        headers: authHeaders(),
      });
      if (!res.ok) throw new Error("Could not list VM files");
      const data = (await res.json()) as VmTreeResponse;
      const tree = Array.isArray(data.tree) ? data.tree : [];
      setEntries(tree);
      setUsage({ used: data.used ?? 0, quota: data.quotaBytes ?? 0 });
      if (!firstLoadRef.current) {
        firstLoadRef.current = true;
        setExpanded(
          new Set(tree.filter((e) => e.isDir && !e.path.includes("/")).map((e) => e.path)),
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not list VM files");
      setEntries((cur) => (cur === null ? [] : cur));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTree();
  }, [loadTree, workspaceVersion]);

  const tree = useMemo(() => (entries ? buildVmTree(entries) : []), [entries]);
  const flatCount = useMemo(
    () => (entries ?? []).filter((e) => !e.isDir).length,
    [entries],
  );
  const hasHtml = useMemo(
    () => (entries ?? []).some((e) => !e.isDir && e.path.toLowerCase().endsWith(".html")),
    [entries],
  );

  // Search matches across the full path list; sorted per the sort key.
  const searchMatches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q || !entries) return [];
    return entries
      .filter((e) => !e.isDir && e.path.toLowerCase().includes(q))
      .sort((a, b) => a.path.localeCompare(b.path))
      .slice(0, 60);
  }, [entries, search]);

  const sortTreeRec = useCallback(
    (nodes: VmTreeNode[]): VmTreeNode[] => {
      const dirs = nodes.filter((n) => n.isDir);
      const files = nodes.filter((n) => !n.isDir);
      const cmp: Record<VmSortKey, (a: VmTreeNode, b: VmTreeNode) => number> = {
        name: (a, b) => a.name.localeCompare(b.name),
        size: (a, b) => b.size - a.size,
        recent: (a, b) => {
          const ta = entries?.find((e) => e.path === a.path)?.updatedAt ?? "";
          const tb = entries?.find((e) => e.path === b.path)?.updatedAt ?? "";
          return tb.localeCompare(ta);
        },
      };
      dirs.sort(cmp.name);
      files.sort(cmp[sort]);
      dirs.forEach((d) => {
        d.children = sortTreeRec(d.children);
      });
      return [...dirs, ...files];
    },
    [sort, entries],
  );

  const sortedTree = useMemo(
    () => (sort === "name" ? tree : sortTreeRec(tree)),
    [tree, sort, sortTreeRec],
  );

  const toggleDir = useCallback((path: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  const openInEditor = useCallback(
    async (path: string) => {
      if (
        editorFile &&
        editorDraft !== null &&
        editorDraft !== editorFile.initial &&
        !window.confirm(`Discard unsaved changes to ${editorFile.path}?`)
      ) {
        return;
      }
      setEditorLoading(true);
      try {
        const res = await fetch(`/api/vm/files?path=${encodeURIComponent(path)}`, {
          cache: "no-store",
          headers: authHeaders(),
        });
        const data = (await res.json()) as VmFileContentResponse;
        if (!res.ok || !data.ok) throw new Error(data.error ?? `Could not read ${path}`);
        if (data.binary) {
          toast.error("Binary file — it cannot be edited as text");
          return;
        }
        if ((data.size ?? 0) > EDITABLE_MAX_BYTES) {
          toast.error("File is larger than 200 KB — too big to edit here");
          return;
        }
        setEditorFile({ path, initial: data.content ?? "" });
        setEditorDraft(data.content ?? "");
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Could not open the editor");
      } finally {
        setEditorLoading(false);
      }
    },
    [editorFile, editorDraft],
  );

  const openEntry = useCallback(
    (node: VmTreeNode) => {
      if (node.isDir) return;
      if (vmMediaKind({ path: node.path, mime: node.mime ?? undefined }) === "image") {
        setImagePreview({ path: node.path, name: node.name });
        return;
      }
      if (!node.binary && node.size <= EDITABLE_MAX_BYTES) {
        void openInEditor(node.path);
        return;
      }
      if (!node.binary) {
        toast.error("File is too large to edit (limit 200 KB)");
        return;
      }
      toast.info("Binary file — use the download action to view it");
    },
    [openInEditor],
  );

  const saveRef = useRef<() => void>(() => {});

  const saveEditor = useCallback(async () => {
    const file = editorFile;
    if (!file || editorDraft === null || savingRef.current) return;
    if (editorDraft === file.initial) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const res = await fetch("/api/vm/files", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ path: file.path, content: editorDraft }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;
      if (!res.ok || !data?.ok) throw new Error(data?.error ?? "Save failed");
      setEditorFile({ path: file.path, initial: editorDraft });
      toast.success(`Saved ${file.path}`);
      bumpWorkspaceVersion();
      void loadTree();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Save failed");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [editorFile, editorDraft, bumpWorkspaceVersion, loadTree]);

  useEffect(() => {
    saveRef.current = saveEditor;
  });

  // Ctrl/Cmd+S saves the open file (works inside and outside the editor).
  useEffect(() => {
    if (!editorFile) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        saveRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editorFile]);

  const handleEditorMount: OnMount = (editor, monaco) => {
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => saveRef.current());
  };

  const closeEditor = useCallback(() => {
    if (
      editorFile &&
      editorDraft !== null &&
      editorDraft !== editorFile.initial &&
      !window.confirm(`Discard unsaved changes to ${editorFile.path}?`)
    ) {
      return;
    }
    setEditorFile(null);
    setEditorDraft(null);
  }, [editorFile, editorDraft]);

  const createEntry = useCallback(async () => {
    const kind = composer;
    if (!kind) return;
    const raw = composerValue.trim().replace(/^\/+|\/+$/g, "");
    if (!raw) return;
    if (raw.split("/").some((seg) => seg === "." || seg === "..")) {
      toast.error("Path cannot contain '.' or '..' segments");
      return;
    }
    setCreating(true);
    try {
      const body =
        kind === "folder" ? { mkdir: raw } : { path: raw, content: "" };
      const res = await fetch("/api/vm/files", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;
      if (!res.ok || !data?.ok) throw new Error(data?.error ?? "Create failed");
      toast.success(`Created ${raw}`);
      setComposer(null);
      setComposerValue("");
      const parts = raw.split("/");
      const parents: string[] = [];
      for (let i = 1; i < parts.length; i++) parents.push(parts.slice(0, i).join("/"));
      setExpanded((prev) => new Set([...prev, ...parents]));
      bumpWorkspaceVersion();
      await loadTree();
      if (kind === "file" && !vmMediaKind({ path: raw })) {
        void openInEditor(raw);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Create failed");
    } finally {
      setCreating(false);
    }
  }, [composer, composerValue, bumpWorkspaceVersion, loadTree, openInEditor]);

  const deleteEntry = useCallback(
    async (node: VmTreeNode) => {
      const label = node.isDir ? "folder" : "file";
      if (!window.confirm(`Delete ${label} "${node.path}"? This cannot be undone.`)) return;
      setDeletingPath(node.path);
      try {
        const res = await fetch(`/api/vm/files?path=${encodeURIComponent(node.path)}`, {
          method: "DELETE",
          headers: authHeaders(),
        });
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          error?: string;
        } | null;
        if (!res.ok || !data?.ok) throw new Error(data?.error ?? "Delete failed");
        toast.success(`Deleted ${node.path}`);
        if (
          editorFile &&
          (editorFile.path === node.path || editorFile.path.startsWith(`${node.path}/`))
        ) {
          setEditorFile(null);
          setEditorDraft(null);
        }
        bumpWorkspaceVersion();
        await loadTree();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Delete failed");
      } finally {
        setDeletingPath(null);
      }
    },
    [bumpWorkspaceVersion, loadTree, editorFile],
  );

  const downloadEntry = useCallback(async (node: VmTreeNode) => {
    const kind = vmMediaKind({ path: node.path, mime: node.mime ?? undefined });
    if (kind) {
      // Media streams from the legacy raw endpoint (range-friendly).
      const a = document.createElement("a");
      a.href = `/api/sandbox/files/raw?path=${encodeURIComponent(node.path)}`;
      a.download = node.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    }
    try {
      const res = await fetch(`/api/vm/files?path=${encodeURIComponent(node.path)}`, {
        cache: "no-store",
        headers: authHeaders(),
      });
      const data = (await res.json()) as VmFileContentResponse;
      if (!res.ok || !data.ok || typeof data.content !== "string") {
        throw new Error(data.error ?? "Download failed");
      }
      const mime = data.mime ?? "application/octet-stream";
      const blob = data.binary
        ? base64ToBlob(data.content, mime)
        : new Blob([data.content], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = node.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Download failed");
    }
  }, []);

  // ---- rename / move ----
  const startRename = useCallback((node: VmTreeNode) => {
    setRenaming({ from: node.path, to: node.path });
  }, []);

  const commitRename = useCallback(async () => {
    const cur = renaming;
    if (!cur || movingEntry) return;
    const to = cur.to.trim().replace(/^\/+|\/+$/g, "");
    if (!to || to === cur.from) {
      setRenaming(null);
      return;
    }
    if (to.split("/").some((s) => s === "." || s === "..")) {
      toast.error("Path cannot contain '.' or '..' segments");
      return;
    }
    setMovingEntry(true);
    try {
      const res = await fetch("/api/vm/files", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ action: "move", from: cur.from, to }),
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !data?.ok) throw new Error(data?.error ?? "Rename failed");
      toast.success(`Moved to ${to}`);
      setRenaming(null);
      if (editorFile) {
        if (editorFile.path === cur.from) {
          setEditorFile({ ...editorFile, path: to });
        } else if (editorFile.path.startsWith(`${cur.from}/`)) {
          setEditorFile({ ...editorFile, path: to + editorFile.path.slice(cur.from.length) });
        }
      }
      bumpWorkspaceVersion();
      await loadTree();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Rename failed");
    } finally {
      setMovingEntry(false);
    }
  }, [renaming, movingEntry, editorFile, bumpWorkspaceVersion, loadTree]);

  // ---- duplicate ----
  const duplicateEntry = useCallback(
    async (node: VmTreeNode) => {
      const idx = node.name.lastIndexOf(".");
      const base = idx > 0 ? node.name.slice(0, idx) : node.name;
      const ext = idx > 0 ? node.name.slice(idx) : "";
      const parent = node.path.includes("/") ? node.path.slice(0, node.path.lastIndexOf("/")) : "";
      const candidate = `${parent ? `${parent}/` : ""}${base}-copy${ext}`;
      try {
        const res = await fetch("/api/vm/files", {
          method: "PATCH",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify({ action: "copy", from: node.path, to: candidate }),
        });
        const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
        if (!res.ok || !data?.ok) throw new Error(data?.error ?? "Copy failed");
        toast.success(`Duplicated → ${candidate}`);
        bumpWorkspaceVersion();
        await loadTree();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Copy failed");
      }
    },
    [bumpWorkspaceVersion, loadTree],
  );

  // ---- copy path ----
  const copyPath = useCallback((node: VmTreeNode) => {
    void navigator.clipboard
      .writeText(node.path)
      .then(() => toast.success(`Copied ${node.path}`))
      .catch(() => toast.error("Could not copy the path"));
  }, []);

  // ---- upload from computer ----
  const uploadFiles = useCallback(
    async (files: FileList | null) => {
      if (!files || !files.length) return;
      setUploading(true);
      let okCount = 0;
      try {
        for (const file of Array.from(files).slice(0, 20)) {
          const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
          const target = rel.replace(/^\/+/, "").replace(/\.\.\//g, "");

          // .zip uploads go through the archive pipeline: stored + streamed to
          // disk server-side, then extracted straight into the workspace.
          if (/\.zip$/i.test(file.name)) {
            try {
              const form = new FormData();
              form.append("file", file);
              const up = await fetch("/api/files/upload", {
                method: "POST",
                headers: authHeaders(),
                body: form,
              });
              const upData = (await up.json().catch(() => null)) as
                | { attachment?: { fileId?: string }; error?: string }
                | null;
              if (!up.ok || !upData?.attachment?.fileId) {
                throw new Error(upData?.error ?? "Upload failed");
              }
              const imp = await fetch("/api/vm/files", {
                method: "POST",
                headers: { "Content-Type": "application/json", ...authHeaders() },
                body: JSON.stringify({ importZip: upData.attachment.fileId, targetDir: "" }),
              });
              const impData = (await imp.json().catch(() => null)) as
                | { ok?: boolean; imported?: number; skipped?: number; error?: string }
                | null;
              if (!imp.ok || !impData?.ok) throw new Error(impData?.error ?? "Import failed");
              okCount += impData.imported ?? 0;
              toast.success(
                `Extracted ${impData.imported ?? 0} file${(impData.imported ?? 0) === 1 ? "" : "s"} from ${file.name} into the workspace`,
              );
            } catch (zipErr) {
              toast.error(zipErr instanceof Error ? zipErr.message : `${file.name}: import failed`);
            }
            continue;
          }

          const isText =
            file.size <= 200 * 1024 &&
            (/^text\//.test(file.type) || /\.(txt|md|json|js|jsx|ts|tsx|css|html|xml|yml|yaml|csv|sh|py|c|h|cpp|java|kt|rs|go|toml|ini|env|cfg|log|sql|svg)$/i.test(file.name));
          const body: Record<string, string> = { path: target };
          if (isText) {
            body.content = await file.text();
          } else {
            const buf = await file.arrayBuffer();
            let binary = "";
            const bytes = new Uint8Array(buf);
            const chunk = 0x8000;
            for (let i = 0; i < bytes.length; i += chunk) {
              binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
            }
            body.binaryBase64 = btoa(binary);
          }
          const res = await fetch("/api/vm/files", {
            method: "POST",
            headers: { "Content-Type": "application/json", ...authHeaders() },
            body: JSON.stringify(body),
          });
          const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
          if (res.ok && data?.ok) okCount++;
          else toast.error(`${target}: ${data?.error ?? "upload failed"}`);
        }
        if (okCount) toast.success(`Uploaded ${okCount} file${okCount === 1 ? "" : "s"}`);
        bumpWorkspaceVersion();
        await loadTree();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Upload failed");
      } finally {
        setUploading(false);
      }
    },
    [bumpWorkspaceVersion, loadTree],
  );

  if (imagePreview) {
    return (
      <div className="flex h-full flex-col bg-[var(--background)]">
        <div className="flex items-center gap-2 border-b border-[var(--border)] px-2.5 py-2">
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            onClick={() => setImagePreview(null)}
            aria-label="Back to files"
          >
            <ArrowLeft className="size-4" aria-hidden />
          </Button>
          <p className="min-w-0 truncate font-mono text-sm text-[var(--foreground)]">
            {imagePreview.path}
          </p>
          <a
            href={vmServeUrl(imagePreview.path)}
            target="_blank"
            rel="noopener noreferrer"
            className="ml-auto flex size-7 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--border)] hover:text-[var(--foreground)]"
            aria-label="Open image in a new tab"
          >
            <ExternalLink className="size-3.5" aria-hidden />
          </a>
        </div>
        <ScrollArea className="min-h-0 flex-1">
          <div className="flex min-h-full items-center justify-center p-3">
            <img
              src={vmServeUrl(imagePreview.path)}
              alt={imagePreview.name}
              className="max-h-[70dvh] w-auto max-w-full rounded-lg object-contain"
            />
          </div>
        </ScrollArea>
      </div>
    );
  }

  const renderRow = (node: VmTreeNode, index: number) => (
    <VmTreeRow
      key={node.path}
      node={node}
      depth={0}
      index={index}
      expanded={expanded}
      editorPath={editorFile?.path ?? null}
      deletingPath={deletingPath}
      onToggleDir={toggleDir}
      onOpen={openEntry}
      onEdit={(n) => void openInEditor(n.path)}
      onDownload={(n) => void downloadEntry(n)}
      onDelete={(n) => void deleteEntry(n)}
      onRename={startRename}
      onDuplicate={(n) => void duplicateEntry(n)}
      onCopyPath={copyPath}
    />
  );

  const searchResultsList = search.trim() ? (
    <div className="py-1" role="list" aria-label="Search results">
      <p className="px-2 pb-1 pt-1.5 text-[10px] uppercase tracking-widest text-[var(--faint)]">
        {searchMatches.length} match{searchMatches.length === 1 ? "" : "es"}
      </p>
      {searchMatches.map((entry, i) => {
        const node: VmTreeNode = {
          name: entry.path,
          path: entry.path,
          isDir: false,
          size: entry.size,
          binary: entry.binary,
          mime: entry.mime ?? null,
          children: [],
        };
        return (
          <motion.div
            key={entry.path}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, delay: Math.min(i * 0.02, 0.3) }}
          >
            {renderRow(node, i)}
          </motion.div>
        );
      })}
    </div>
  ) : null;

  const treeList = (
    <div className="py-1" role="tree" aria-label="VM workspace files">
      {sortedTree.map((node, i) => renderRow(node, i))}
    </div>
  );

  const emptyState =
    entries !== null && tree.length === 0 && !search.trim() ? (
      <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
        <FolderOpen className="size-8 text-[var(--faint)]" aria-hidden />
        <p className="text-sm font-medium text-[var(--foreground)]">Your VM workspace is empty</p>
        <p className="max-w-72 text-xs text-[var(--muted-foreground)]">
          Create a file or folder above, or ask the agent to build something — everything it
          writes lands here and persists across sessions.
        </p>
      </div>
    ) : search.trim() && searchMatches.length === 0 ? (
      <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
        <Search className="size-8 text-[var(--faint)]" aria-hidden />
        <p className="text-sm font-medium text-[var(--foreground)]">No files match "{search}"</p>
      </div>
    ) : null;

  const loadingState = entries === null ? (
    <div className="flex justify-center py-8">
      <Loader2 className="size-5 animate-spin text-[var(--brand)]" aria-hidden />
    </div>
  ) : null;

  return (
    <div className="flex h-full flex-col bg-[var(--background)]">
      <VmFilesToolbar
        loading={loading}
        onRefresh={() => void loadTree()}
        usage={usage}
        fileCount={flatCount}
        composer={composer}
        composerValue={composerValue}
        creating={creating}
        onComposerChange={setComposer}
        onComposerValueChange={setComposerValue}
        onCreate={() => void createEntry()}
        onCancelComposer={() => {
          setComposer(null);
          setComposerValue("");
        }}
        canHostSite={hasHtml && vmStatus?.mode === "native"}
        onHostSite={() => setHostingOpen(true)}
        search={search}
        onSearchChange={setSearch}
        sort={sort}
        onSortChange={setSort}
        onUpload={(files) => void uploadFiles(files)}
        uploading={uploading}
      />

      <AnimatePresence initial={false}>
        {renaming && (
          <motion.div
            key="rename"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="overflow-hidden border-b border-[var(--border)] bg-[var(--muted)]"
          >
            <div className="flex items-center gap-1.5 px-2.5 py-2">
              <ArrowUpDown className="size-3.5 shrink-0 text-[var(--brand)]" aria-hidden />
              <Input
                autoFocus
                value={renaming.to}
                onChange={(e) => setRenaming({ ...renaming, to: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void commitRename();
                  if (e.key === "Escape") setRenaming(null);
                }}
                className="h-7 border-[var(--border)] bg-[var(--secondary)] font-mono text-xs text-[var(--foreground)] focus-visible:ring-[var(--brand)]/50"
                aria-label="New path"
              />
              <Button
                size="sm"
                className="h-7 shrink-0 gap-1.5"
                onClick={() => void commitRename()}
                disabled={movingEntry}
                aria-label="Confirm rename"
              >
                {movingEntry ? (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                ) : (
                  <Check className="size-3.5" aria-hidden />
                )}
                Move
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 shrink-0"
                onClick={() => setRenaming(null)}
                aria-label="Cancel rename"
              >
                Cancel
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {editorFile ? (
        <div className="flex min-h-0 flex-1 flex-col">
          {/* Tree (top 40%) */}
          <div className="flex h-[40%] min-h-0 flex-col">
            <ScrollArea className="min-h-0 flex-1">
              <div className="p-1.5">
                {loadingState ?? (search.trim() ? searchResultsList : treeList)}
                <SessionUploads uploads={attachments} onImported={() => { bumpWorkspaceVersion(); void loadTree(); }} />
              </div>
            </ScrollArea>
          </div>

          {/* Editor (bottom 60%) */}
          <div className="flex min-h-0 flex-[3] flex-col border-t border-[var(--border)]">
            <div className="flex items-center gap-2 bg-[var(--muted)] px-2.5 py-1.5">
              <Button
                variant="ghost"
                size="icon"
                className="size-6 text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                onClick={closeEditor}
                aria-label="Close editor"
              >
                <X className="size-3.5" aria-hidden />
              </Button>
              <FileCode className="size-3.5 shrink-0 text-[var(--brand)]" aria-hidden />
              <span className="min-w-0 flex-1 truncate font-mono text-xs text-[var(--foreground)]">
                {editorFile.path}
              </span>
              {editorDraft !== null && editorDraft !== editorFile.initial && (
                <span
                  className="size-1.5 shrink-0 rounded-full bg-amber-400"
                  title="Unsaved changes"
                  aria-label="Unsaved changes"
                />
              )}
              <span className="shrink-0 text-[10px] text-[var(--faint)]">Ctrl+S</span>
              <Button
                size="sm"
                className="h-7 shrink-0 gap-1.5"
                onClick={() => void saveEditor()}
                disabled={saving || editorDraft === null || editorDraft === editorFile.initial}
                aria-label={`Save ${editorFile.path}`}
              >
                {saving ? (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                ) : (
                  <Save className="size-3.5" aria-hidden />
                )}
                Save
              </Button>
            </div>
            <div className="min-h-0 flex-1 bg-[var(--muted)]">
              {editorLoading ? (
                <div className="flex h-full items-center justify-center">
                  <Loader2 className="size-5 animate-spin text-[var(--brand)]" aria-hidden />
                </div>
              ) : (
                <MonacoEditor
                  height="100%"
                  theme="kk-dark"
                  language={monacoLanguage(editorFile.path)}
                  value={editorDraft ?? ""}
                  onChange={(v) => setEditorDraft(v ?? "")}
                  onMount={handleEditorMount}
                  beforeMount={(monaco) => {
                    monaco.editor.defineTheme("kk-dark", {
                      base: "vs-dark",
                      inherit: true,
                      rules: [],
                      colors: {
                        "editor.background": "var(--muted)",
                        "editor.foreground": "var(--ring)",
                        "editorLineNumber.foreground": "#4a4a52",
                        "editorLineNumber.activeForeground": "var(--muted-foreground)",
                        "editorCursor.foreground": "var(--brand)",
                        "editor.selectionBackground": "var(--ring)55",
                        "editor.lineHighlightBackground": "var(--accent)",
                      },
                    });
                  }}
                  options={{
                    fontSize: 13,
                    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                    minimap: { enabled: false },
                    scrollBeyondLastLine: false,
                    automaticLayout: true,
                    wordWrap: "on",
                    tabSize: 2,
                    renderLineHighlight: "line",
                    smoothScrolling: true,
                    padding: { top: 8, bottom: 8 },
                  }}
                />
              )}
            </div>
          </div>
        </div>
      ) : (
        <ScrollArea className="min-h-0 flex-1">
          <div className="p-1.5">
            {loadingState ?? emptyState ?? (search.trim() ? searchResultsList : treeList)}
            <SessionUploads uploads={attachments} onImported={() => { bumpWorkspaceVersion(); void loadTree(); }} />
          </div>
        </ScrollArea>
      )}

      <HostingDialog open={hostingOpen} onOpenChange={setHostingOpen} />
    </div>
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
// Terminal tab — real VM shell via POST /api/vm/exec
// ---------------------------------------------------------------------------

/** Persistent shell state (survives terminal tab remounts). */
let vmTerminalCwd = "~";
const vmTerminalHistory: string[] = [];

const TERM_XTERM = {
  background: "var(--secondary)",
  foreground: "var(--ring)",
  cursor: "var(--brand)",
  cursorAccent: "var(--secondary)",
  selectionBackground: "var(--ring)55",
  black: "var(--border)",
  brightBlack: "var(--faint)",
  red: "#e25c5c",
  green: "#7ec699",
  yellow: "#d9a441",
  magenta: "#c586c0",
  cyan: "#4ec9b0",
  white: "var(--foreground)",
};

function TerminalTab() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const [running, setRunning] = useState(false);
  const { status: vmStatus } = useVmStatus();

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const term = new XTerm({
      theme: TERM_XTERM,
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
      fontSize: 12.5,
      cursorBlink: true,
      scrollback: 4000,
      allowProposedApi: true,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(container);
    try {
      fit.fit();
    } catch {
      /* container not measurable yet */
    }
    termRef.current = term;
    fitRef.current = fit;

    term.writeln(
      "\x1b[90mK K VM shell — type `help` to list the available commands.\x1b[0m",
    );

    let disposed = false;

    const coloredPrompt = () =>
      `\x1b[38;5;208mroot@kk-vm\x1b[0m:\x1b[33m${vmTerminalCwd}\x1b[0m# `;

    const st = {
      line: "",
      cursor: 0,
      histIdx: vmTerminalHistory.length,
      busy: false,
      pending: null as string | null,
    };

    const writePrompt = () => {
      if (!disposed) term.write(`\r\n${coloredPrompt()}`);
    };

    const redrawLine = () => {
      if (disposed) return;
      term.write(`\r\x1b[K${coloredPrompt()}${st.line}`);
      if (st.cursor < st.line.length) {
        term.write(`\x1b[${st.line.length - st.cursor}D`);
      }
    };

    const insert = (text: string) => {
      st.line = st.line.slice(0, st.cursor) + text + st.line.slice(st.cursor);
      st.cursor += text.length;
      if (st.cursor === st.line.length) {
        if (!disposed) term.write(text);
      } else {
        redrawLine();
      }
    };

    const backspace = () => {
      if (st.cursor <= 0) return;
      st.line = st.line.slice(0, st.cursor - 1) + st.line.slice(st.cursor);
      st.cursor -= 1;
      redrawLine();
    };

    const runCommand = async (cmd: string) => {
      st.busy = true;
      setRunning(true);
      let cleared = false;
      try {
        const res = await fetch("/api/vm/exec", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify({ command: cmd }),
        });
        if (disposed) return;
        if (!res.ok) {
          term.writeln(`\x1b[31mexec failed (HTTP ${res.status})\x1b[0m`);
        } else {
          const data = (await res.json()) as VmExecResponse;
          if (disposed) return;
          const out = typeof data.output === "string" ? data.output : "";
          if (out.includes("\x00CLEAR\x00")) {
            term.clear();
            cleared = true;
          } else if (out) {
            const text = out.replace(/\r?\n/g, "\r\n").replace(/\r\n$/, "");
            term.write(text);
            term.write("\r\n");
          }
          if (typeof data.cwd === "string" && data.cwd) vmTerminalCwd = data.cwd;
          if (!data.ok && typeof data.exitCode === "number" && data.exitCode !== 0) {
            term.writeln(`\x1b[90mexit code ${data.exitCode}\x1b[0m`);
          }
        }
      } catch {
        if (!disposed) {
          term.writeln("\x1b[31mnetwork error — could not reach the VM\x1b[0m");
        }
      }
      st.busy = false;
      st.histIdx = vmTerminalHistory.length;
      setRunning(false);
      if (!disposed) {
        if (cleared) term.write(coloredPrompt());
        else writePrompt();
        if (st.pending !== null) {
          const next = st.pending;
          st.pending = null;
          term.write(next);
          term.write("\r\n");
          void runCommand(next);
        }
      }
    };

    const submit = () => {
      const cmd = st.line.trim();
      st.line = "";
      st.cursor = 0;
      if (!cmd) {
        writePrompt();
        return;
      }
      vmTerminalHistory.push(cmd);
      if (vmTerminalHistory.length > 200) vmTerminalHistory.shift();
      st.histIdx = vmTerminalHistory.length;
      void runCommand(cmd);
    };

    const handleData = (data: string) => {
      // CSI escape sequences (arrow keys) arrive as multi-char strings.
      if (data.startsWith("\x1b[")) {
        if (st.busy) return;
        if (data === "\x1b[A") {
          if (st.histIdx > 0) {
            st.histIdx -= 1;
            st.line = vmTerminalHistory[st.histIdx] ?? "";
            st.cursor = st.line.length;
            redrawLine();
          }
          return;
        }
        if (data === "\x1b[B") {
          if (st.histIdx < vmTerminalHistory.length) {
            st.histIdx += 1;
            st.line = vmTerminalHistory[st.histIdx] ?? "";
            st.cursor = st.line.length;
            redrawLine();
          }
          return;
        }
        if (data === "\x1b[C") {
          if (st.cursor < st.line.length) {
            st.cursor += 1;
            term.write("\x1b[C");
          }
          return;
        }
        if (data === "\x1b[D") {
          if (st.cursor > 0) {
            st.cursor -= 1;
            term.write("\x1b[D");
          }
          return;
        }
        return;
      }

      for (const ch of data) {
        if (ch === "\r") {
          if (st.busy) {
            const queued = st.line.trim();
            st.line = "";
            st.cursor = 0;
            term.write("\r\n");
            if (queued && st.pending === null) {
              st.pending = queued;
              term.write("\x1b[90mqueued — runs after the current command\x1b[0m\r\n");
            } else if (queued) {
              term.write("\x1b[90mqueue is full — wait for the current command\x1b[0m\r\n");
            }
            continue;
          }
          term.write("\r\n");
          submit();
          continue;
        }
        if (ch === "\x03") {
          if (st.busy) {
            term.write(
              "\r\n\x1b[90m(cannot interrupt — wait for the VM to finish)\x1b[0m\r\n",
            );
            continue;
          }
          term.write("^C");
          st.line = "";
          st.cursor = 0;
          writePrompt();
          continue;
        }
        if (ch === "\x0c") {
          term.clear();
          redrawLine();
          continue;
        }
        if (ch === "\x7f" || ch === "\x08") {
          backspace();
          continue;
        }
        if (ch === "\x01") {
          st.cursor = 0;
          redrawLine();
          continue;
        }
        if (ch === "\x05") {
          st.cursor = st.line.length;
          redrawLine();
          continue;
        }
        if (ch === "\x15") {
          st.line = "";
          st.cursor = 0;
          redrawLine();
          continue;
        }
        if (ch === "\x0b") {
          st.line = st.line.slice(0, st.cursor);
          redrawLine();
          continue;
        }
        if (ch >= " ") {
          insert(ch);
        }
      }
    };

    writePrompt();
    term.onData(handleData);

    const ro = new ResizeObserver(() => {
      try {
        fit.fit();
      } catch {
        /* hidden container */
      }
    });
    ro.observe(container);
    term.focus();

    return () => {
      disposed = true;
      ro.disconnect();
      termRef.current = null;
      fitRef.current = null;
      term.dispose();
    };
  }, []);

  return (
    <div className="flex h-full flex-col bg-[var(--background)]">
      <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2">
        <SquareTerminal className="size-4 text-[var(--brand)]" aria-hidden />
        <span className="text-sm font-semibold text-[var(--foreground)]">Terminal</span>
        {vmStatus && (
          <span
            className={cn(
              "rounded-full border px-2 py-0.5 text-[10px] font-medium tracking-wide",
              vmStatus.mode === "cloud"
                ? "border-[var(--brand)]/40 bg-[var(--brand)]/10 text-[var(--brand)]"
                : "border-emerald-500/30 bg-emerald-500/10 text-emerald-500",
            )}
          >
            {vmStatus.mode === "cloud" ? "cloud VM" : "full Linux VM · root"}
          </span>
        )}
        {vmStatus?.profile && (
          <span className="hidden rounded-full border border-[var(--border)] bg-[var(--muted)] px-2 py-0.5 text-[10px] font-medium text-[var(--muted-foreground)] md:inline">
            {vmStatus.profile.ramGb} GB RAM · {vmStatus.profile.diskGb} GB disk · {vmStatus.profile.cores} vCPU
          </span>
        )}
        {running && (
          <span className="flex items-center gap-1 text-[10px] tracking-widest text-amber-500">
            <Loader2 className="size-3 animate-spin" aria-hidden />
            BUSY
          </span>
        )}
        <span className="ml-auto hidden text-[10px] text-[var(--faint)] sm:inline">
          Ctrl+C cancel · Ctrl+L clear · Up/Down history
        </span>
        <Button
          size="sm"
          variant="ghost"
          className="h-7 shrink-0 text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          onClick={() => termRef.current?.clear()}
          aria-label="Clear terminal buffer"
        >
          Clear
        </Button>
      </div>
      <div
        ref={containerRef}
        className="min-h-0 flex-1 bg-[var(--secondary)]"
        onClick={() => termRef.current?.focus()}
        role="textbox"
        aria-label="VM interactive terminal — commands run on your virtual machine"
        aria-multiline="true"
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Preview tab (live iframe of the VM workspace index.html)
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
  const [entries, setEntries] = useState<VmFileEntry[] | null>(null);
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  const [reloadKey, setReloadKey] = useState(0);
  const [frameLoading, setFrameLoading] = useState(true);

  const loadTree = useCallback(async () => {
    try {
      const res = await fetch("/api/vm/files?tree=1", {
        cache: "no-store",
        headers: authHeaders(),
      });
      if (!res.ok) throw new Error("Could not list VM files");
      const data = (await res.json()) as VmTreeResponse;
      setEntries(Array.isArray(data.tree) ? data.tree : []);
    } catch {
      setEntries([]);
    }
  }, []);

  useEffect(() => {
    void loadTree();
  }, [loadTree, workspaceVersion]);

  const hasIndex = useMemo(
    () => (entries ?? []).some((e) => !e.isDir && e.path.toLowerCase() === "index.html"),
    [entries],
  );
  const deviceDef = PREVIEW_DEVICES.find((d) => d.id === device) ?? PREVIEW_DEVICES[0];

  if (entries === null) {
    return (
      <div className="flex h-full items-center justify-center bg-[var(--background)]">
        <Loader2 className="size-5 animate-spin text-[var(--brand)]" aria-hidden />
      </div>
    );
  }

  if (!hasIndex) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 bg-[var(--background)] p-6 text-center">
        <Globe className="size-8 text-[var(--faint)]" aria-hidden />
        <p className="text-sm font-medium text-[var(--foreground)]">Nothing to preview yet</p>
        <p className="max-w-80 text-xs text-[var(--muted-foreground)]">
          No index.html in your VM workspace yet — ask the agent to build a site, then preview
          it live here.
        </p>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-[var(--background)]">
      <div className="flex items-center gap-1.5 border-b border-[var(--border)] px-2 py-1.5">
        <span className="flex h-7 min-w-0 items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--muted)] px-2 font-mono text-xs text-[var(--foreground)]">
          <Globe className="size-3.5 shrink-0 text-[var(--brand)]" aria-hidden />
          <span className="truncate">index.html</span>
        </span>

        <div className="ml-auto flex items-center gap-1 rounded-lg bg-[var(--muted)] p-0.5">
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
                    ? "bg-[var(--border)] text-[var(--foreground)]"
                    : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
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
          className="size-7 text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          onClick={() => {
            setReloadKey((k) => k + 1);
            setFrameLoading(true);
          }}
          aria-label="Reload preview"
        >
          <RefreshCw className="size-3.5" aria-hidden />
        </Button>
        <a
          href={vmServeUrl("index.html")}
          target="_blank"
          rel="noopener noreferrer"
          className="flex size-7 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:text-[var(--foreground)]"
          aria-label="Open preview in a new tab"
        >
          <ExternalLink className="size-3.5" aria-hidden />
        </a>
      </div>

      <div className="relative min-h-0 flex-1 overflow-auto bg-[var(--secondary)] bg-[repeating-conic-gradient(var(--card)_0%_25%,var(--secondary)_0%_50%)] bg-[length:16px_16px] p-2">
        <motion.div
          key={`${device}`}
          initial={{ opacity: 0, scale: 0.98 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.25, ease: "easeOut" }}
          className="mx-auto h-full"
          style={{ width: deviceDef.width, maxWidth: "100%" }}
        >
          <div className="relative h-full min-h-[320px] overflow-hidden rounded-lg border border-[var(--border)] bg-white shadow-lg">
            {frameLoading && (
              <div className="absolute inset-0 flex items-center justify-center bg-[var(--muted)]">
                <Loader2 className="size-5 animate-spin text-[var(--brand)]" aria-hidden />
              </div>
            )}
            <iframe
              key={reloadKey}
              src={vmServeUrl("index.html")}
              title="VM workspace preview"
              className="h-full w-full"
              sandbox="allow-scripts allow-forms allow-modals allow-popups"
              onLoad={() => setFrameLoading(false)}
            />
          </div>
        </motion.div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Ports tab (agent-run dev servers, live preview) — native engine only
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

function PortsTabNative() {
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
            href={`/api/vm/port/${openPort}/`}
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
          src={`/api/vm/port/${openPort}/`}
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
                      href={`/api/vm/port/${s.port}/`}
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

function PortsTab() {
  const { status, resolved } = useVmStatus();

  if (!resolved) {
    return (
      <div className="flex h-full items-center justify-center bg-[var(--background)]">
        <Loader2 className="size-5 animate-spin text-[var(--brand)]" aria-hidden />
      </div>
    );
  }

  if (status?.mode !== "native") {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 bg-[var(--background)] p-6 text-center">
        <Cloud className="size-8 text-[var(--faint)]" aria-hidden />
        <p className="text-sm font-medium text-[var(--foreground)]">Ports are not available here</p>
        <p className="max-w-80 text-xs text-[var(--muted-foreground)]">
          Live ports run on the desktop engine — this deployment uses the cloud VM.
        </p>
      </div>
    );
  }

  return <PortsTabNative />;
}

// ---------------------------------------------------------------------------
// Panel shell
// ---------------------------------------------------------------------------

const TAB_TRIGGER_CLASSES =
  "h-10 min-w-0 flex-1 gap-1 rounded-none border-0 border-b-2 border-transparent bg-transparent px-2 text-[11px] font-medium text-[var(--muted-foreground)] shadow-none transition-colors hover:text-[var(--foreground)] dark:text-[var(--muted-foreground)] dark:data-[state=active]:bg-transparent dark:data-[state=active]:text-[var(--foreground)] dark:data-[state=active]:border-[var(--brand)] data-[state=active]:border-[var(--brand)] data-[state=active]:bg-transparent data-[state=active]:text-[var(--foreground)] data-[state=active]:shadow-none";

export function ArtifactPanel({ attachments }: { attachments: AttachmentRef[] }) {
  const activeTab = useUiStore((s) => s.activeArtifactTab);
  const setTab = useUiStore((s) => s.setArtifactTab);

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--background)] text-[var(--foreground)]">
      <Tabs
        value={activeTab}
        onValueChange={(v) => setTab(v as ArtifactTab)}
        className="flex h-full min-h-0 flex-col gap-0"
      >
        <div className="shrink-0 border-b border-[var(--border)] px-1.5">
          <TabsList className="h-10 w-full justify-start gap-0.5 rounded-none border-0 bg-transparent p-0">
            <TabsTrigger value="computer" className={TAB_TRIGGER_CLASSES} title="K K Cloud Computer">
              <Monitor className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">Screen</span>
            </TabsTrigger>
            <TabsTrigger value="files" className={TAB_TRIGGER_CLASSES} title="VM workspace files">
              <Archive className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">Files</span>
            </TabsTrigger>
            <TabsTrigger value="terminal" className={TAB_TRIGGER_CLASSES} title="Live VM terminal">
              <SquareTerminal className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">Terminal</span>
            </TabsTrigger>
            <TabsTrigger value="console" className={TAB_TRIGGER_CLASSES} title="Sandbox console">
              <Terminal className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">Console</span>
            </TabsTrigger>
            <TabsTrigger value="preview" className={TAB_TRIGGER_CLASSES} title="Live site preview">
              <Globe className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">Preview</span>
            </TabsTrigger>
            <TabsTrigger value="ports" className={TAB_TRIGGER_CLASSES} title="Dev server ports">
              <Waypoints className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">Ports</span>
            </TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="computer" className="mt-0 min-h-0 flex-1">
          <ComputerTab />
        </TabsContent>
        {/* forceMount keeps editor state alive while other tabs are open */}
        <TabsContent value="files" forceMount className="mt-0 min-h-0 flex-1">
          <FilesTab attachments={attachments} />
        </TabsContent>
        <TabsContent value="terminal" className="mt-0 min-h-0 flex-1">
          <TerminalTab />
        </TabsContent>
        <TabsContent value="console" className="mt-0 min-h-0 flex-1">
          <ConsoleTab />
        </TabsContent>
        <TabsContent value="preview" className="mt-0 min-h-0 flex-1">
          <PreviewTab />
        </TabsContent>
        <TabsContent value="ports" className="mt-0 min-h-0 flex-1">
          <PortsTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}

export default ArtifactPanel;

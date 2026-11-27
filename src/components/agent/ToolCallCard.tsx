"use client";

import { useMemo, useState } from "react";
import {
  Check,
  ChevronDown,
  FileSearch,
  FileText,
  FolderOpen,
  Globe,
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
import { runCodeAndLog } from "@/lib/store";

interface ToolMeta {
  title: string;
  icon: typeof Terminal;
}

const TOOL_META: Record<string, ToolMeta> = {
  run_javascript: { title: "Run JavaScript", icon: Terminal },
  run_python: { title: "Run Python", icon: Terminal },
  install_packages: { title: "Install packages", icon: Package },
  read_file: { title: "Read file", icon: FileSearch },
  read_workspace_file: { title: "Read workspace file", icon: FileText },
  list_workspace_files: { title: "List workspace files", icon: FolderOpen },
  web_search: { title: "Web search", icon: Globe },
  read_web_page: { title: "Read web page", icon: Globe },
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
    case "install_packages": {
      const pkgs = Array.isArray(args.packages) ? args.packages.map(String) : [];
      const eco = args.ecosystem === "pip" ? "pip" : "npm";
      return pkgs.length ? `${eco}: ${pkgs.join(", ")}` : eco;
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
    case "read_web_page": {
      return typeof args.url === "string" ? args.url : "";
    }
    default:
      return "";
  }
}

export function ToolCallCard({ call }: { call: ToolCallInfo }) {
  const [open, setOpen] = useState(false);
  const [rerunning, setRerunning] = useState(false);

  const meta = TOOL_META[call.name] ?? { title: call.name, icon: Terminal };
  const Icon = meta.icon;
  const args = useMemo(() => parseArgs(call.args), [call.args]);
  const summary = useMemo(() => argSummary(call.name, args), [call.name, args]);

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
      <div
        className={cn(
          "w-full rounded-lg border bg-card transition-colors",
          isRunning ? "border-primary/40" : "border-border",
        )}
      >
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
              <span className="truncate text-sm font-medium">{meta.title}</span>
              <span className="hidden truncate text-xs text-muted-foreground sm:block">
                {summary}
              </span>
            </span>
          </span>

          <span className="flex shrink-0 items-center gap-1.5">
            {isRunning && <Loader2 className="size-4 animate-spin text-primary" aria-hidden />}
            {!isRunning && call.ok === true && (
              <Check className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden />
            )}
            {!isRunning && call.ok === false && (
              <X className="size-4 text-destructive" aria-hidden />
            )}
            <ChevronDown
              className={cn(
                "size-4 text-muted-foreground transition-transform duration-200",
                open && "rotate-180",
              )}
              aria-hidden
            />
          </span>
        </CollapsibleTrigger>

        <CollapsibleContent>
          <div className="space-y-2 px-3 py-2.5">
            <div>
              <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Arguments
              </p>
              <pre className="max-h-48 overflow-auto rounded-md bg-muted p-2 font-mono text-xs leading-relaxed">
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
        </CollapsibleContent>
      </div>
    </Collapsible>
  );
}

export default ToolCallCard;

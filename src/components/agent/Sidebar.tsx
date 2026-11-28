"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatDistanceToNow } from "date-fns";
import {
  ChevronRight,
  Coins,
  Crown,
  Loader2,
  MessageSquare,
  Moon,
  Pencil,
  Plus,
  Search,
  Settings,
  Sun,
  Trash2,
} from "lucide-react";
import { useTheme } from "next-themes";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { authHeaders } from "@/lib/auth-token";
import type { ConversationSummary } from "@/lib/types";
import { PLAN_LABELS, useCreditsStore, useSettingsStore, useUiStore } from "@/lib/store";

export function ThemeToggle() {
  const { setTheme } = useTheme();

  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-8"
      onClick={() => setTheme(document.documentElement.classList.contains("dark") ? "light" : "dark")}
      aria-label="Toggle theme"
    >
      <Sun className="size-4 hidden dark:block" aria-hidden />
      <Moon className="size-4 dark:hidden" aria-hidden />
    </Button>
  );
}

export function Sidebar({
  activeId,
  onSelect,
  onNewChat,
}: {
  activeId: string | null;
  onSelect: (id: string) => void;
  onNewChat: () => void;
}) {
  const queryClient = useQueryClient();
  const setSettingsOpen = useUiStore((s) => s.setSettingsOpen);
  const setCreditsOpen = useUiStore((s) => s.setCreditsOpen);
  const setPlansOpen = useUiStore((s) => s.setPlansOpen);
  const wallet = useCreditsStore((s) => s.wallet);
  const loadWallet = useCreditsStore((s) => s.load);
  const provider = useSettingsStore((s) => s.settings.provider);
  const [search, setSearch] = useState("");
  const [renaming, setRenaming] = useState<ConversationSummary | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [deleting, setDeleting] = useState<ConversationSummary | null>(null);

  const conversationsQuery = useQuery({
    queryKey: ["conversations"],
    queryFn: async (): Promise<ConversationSummary[]> => {
      const res = await fetch("/api/conversations", {
        cache: "no-store",
        headers: authHeaders(),
      });
      if (!res.ok) throw new Error("Failed to load conversations");
      const data = (await res.json()) as { conversations: ConversationSummary[] };
      return data.conversations;
    },
  });

  const renameMutation = useMutation({
    mutationFn: async ({ id, title }: { id: string; title: string }) => {
      const res = await fetch(`/api/conversations/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ title }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? "Rename failed");
      }
      return res.json() as Promise<{ conversation: ConversationSummary }>;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["conversations"] });
      void queryClient.invalidateQueries({ queryKey: ["conversation"] });
      toast.success("Conversation renamed");
      setRenaming(null);
    },
    onError: (err) => toast.error(err.message),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/conversations/${id}`, {
        method: "DELETE",
        headers: authHeaders(),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? "Delete failed");
      }
    },
    onSuccess: (_data, id) => {
      void queryClient.invalidateQueries({ queryKey: ["conversations"] });
      queryClient.removeQueries({ queryKey: ["conversation", id] });
      setDeleting(null);
      if (id === activeId) onNewChat();
      toast.success("Conversation deleted");
    },
    onError: (err) => toast.error(err.message),
  });

  const conversations = conversationsQuery.data ?? [];
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((c) => c.title.toLowerCase().includes(q));
  }, [conversations, search]);

  const openRename = (c: ConversationSummary) => {
    setRenaming(c);
    setRenameValue(c.title);
  };

  useEffect(() => {
    if (activeId !== null || conversations.length === 0) void loadWallet();
  }, [activeId, conversations.length, loadWallet]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-sidebar text-sidebar-foreground">
      {/* Brand */}
      <div className="flex items-center gap-2.5 px-4 pb-2 pt-4">
        <img
          src="/logo.png"
          alt="Frek Ai logo"
          className="size-8 shrink-0 rounded-xl"
          aria-hidden
        />
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold leading-tight">Frek Ai</p>
          <p className="truncate text-[10px] text-muted-foreground">
            by Chauhan Muzammil
          </p>
        </div>
      </div>

      {/* Plan card (Manus-style) */}
      <div className="px-3 pb-2 pt-1">
        <div className="rounded-xl border bg-card p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-sm font-semibold">
                <Crown className="size-3.5 text-primary" aria-hidden />
                {PLAN_LABELS[wallet?.plan ?? "FREE"] ?? "Free"}
              </p>
              <p className="text-[10px] text-muted-foreground">Personal workspace</p>
            </div>
            <Button
              size="sm"
              className="h-7 px-3 text-xs"
              onClick={() => setPlansOpen(true)}
              aria-label="Upgrade plan"
            >
              Upgrade
            </Button>
          </div>
          <div className="my-2 border-t border-sidebar-border" />
          <button
            type="button"
            className="flex w-full items-center gap-2 text-xs font-medium transition-colors hover:text-foreground"
            onClick={() => setCreditsOpen(true)}
            aria-label="Open credits and rewards"
          >
            <Coins className="size-3.5 shrink-0 text-primary" aria-hidden />
            Credits
            <span className="ml-auto flex items-center gap-1 font-mono tabular-nums text-muted-foreground">
              {wallet?.balance ?? "…"}
              <ChevronRight className="size-3" aria-hidden />
            </span>
          </button>
        </div>
      </div>

      {/* New chat */}
      <div className="p-3">
        <Button
          onClick={onNewChat}
          className="w-full justify-start gap-2 font-medium"
          aria-label="Start a new chat"
        >
          <Plus className="size-4" aria-hidden />
          New chat
        </Button>
      </div>

      {/* Search */}
      <div className="px-3 pb-2">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search chats…"
            aria-label="Search conversations"
            className="h-9 bg-background/60 pl-8 text-sm"
          />
        </div>
      </div>

      {/* Conversation list */}
      <nav className="min-h-0 flex-1" aria-label="Conversations">
        <ScrollArea className="h-full">
          <div className="flex flex-col gap-0.5 px-3 pb-3">
            {conversationsQuery.isLoading && (
              <div className="space-y-2 pt-1">
                {Array.from({ length: 6 }).map((_, i) => (
                  <Skeleton key={i} className="h-12 w-full rounded-lg" />
                ))}
              </div>
            )}

            {conversationsQuery.isError && (
              <p className="px-1 py-4 text-xs text-destructive">
                Could not load conversations. Pull to retry later.
              </p>
            )}

            {!conversationsQuery.isLoading &&
              !conversationsQuery.isError &&
              filtered.length === 0 && (
                <p className="px-1 py-6 text-center text-xs text-muted-foreground">
                  {search.trim() ? "No chats match your search." : "No conversations yet."}
                </p>
              )}

            {filtered.map((c) => {
              const active = c.id === activeId;
              return (
                <div
                  key={c.id}
                  className={cn(
                    "group relative flex items-center rounded-lg transition-colors",
                    active ? "bg-sidebar-accent" : "hover:bg-sidebar-accent/60",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => onSelect(c.id)}
                    className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    aria-current={active ? "true" : undefined}
                  >
                    <MessageSquare
                      className={cn(
                        "size-4 shrink-0",
                        active ? "text-primary" : "text-muted-foreground",
                      )}
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium leading-tight">
                        {c.title || "Untitled"}
                      </span>
                      <span className="block text-[11px] text-muted-foreground">
                        {formatDistanceToNow(new Date(c.updatedAt), { addSuffix: true })}
                      </span>
                    </span>
                  </button>

                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-7 shrink-0 opacity-0 focus-visible:opacity-100 group-hover:opacity-100"
                        aria-label={`Options for ${c.title || "conversation"}`}
                      >
                        <Pencil className="size-3.5" aria-hidden />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-40">
                      <DropdownMenuItem onClick={() => openRename(c)}>
                        <Pencil className="size-3.5" aria-hidden />
                        Rename
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        variant="destructive"
                        onClick={() => setDeleting(c)}
                      >
                        <Trash2 className="size-3.5" aria-hidden />
                        Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              );
            })}
          </div>
        </ScrollArea>
      </nav>

      {/* Footer */}
      <div className="border-t border-sidebar-border p-3">
        <div className="flex items-center justify-between gap-2">
          <Button
            variant="ghost"
            className="h-9 flex-1 justify-start gap-2 text-sm"
            onClick={() => setSettingsOpen(true)}
          >
            <Settings className="size-4" aria-hidden />
            Settings
            <span className="ml-auto text-[11px] capitalize text-muted-foreground">
              {provider}
            </span>
          </Button>
          <ThemeToggle />
        </div>
        <p className="mt-1.5 text-center text-[10px] text-muted-foreground">
          Made by <span className="font-medium">Chauhan Muzammil</span>
        </p>
      </div>

      {/* Rename dialog */}
      <Dialog open={!!renaming} onOpenChange={(o) => !o && setRenaming(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Rename conversation</DialogTitle>
            <DialogDescription>Give this chat a clearer name.</DialogDescription>
          </DialogHeader>
          <Input
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && renameValue.trim()) {
                renameMutation.mutate({ id: renaming!.id, title: renameValue.trim() });
              }
            }}
            aria-label="Conversation title"
            autoFocus
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenaming(null)}>
              Cancel
            </Button>
            <Button
              onClick={() =>
                renaming && renameValue.trim() && renameMutation.mutate({
                  id: renaming.id,
                  title: renameValue.trim(),
                })
              }
              disabled={!renameValue.trim() || renameMutation.isPending}
            >
              {renameMutation.isPending && (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              )}
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirm */}
      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent className="sm:max-w-sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete conversation?</AlertDialogTitle>
            <AlertDialogDescription>
              &ldquo;{deleting?.title || "Untitled"}&rdquo; and its messages will be
              permanently removed. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                if (deleting) deleteMutation.mutate(deleting.id);
              }}
              disabled={deleteMutation.isPending}
            >
              {deleteMutation.isPending && (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              )}
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export default Sidebar;

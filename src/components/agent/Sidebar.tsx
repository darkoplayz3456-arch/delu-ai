"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  Activity,
  ChevronDown,
  Clock,
  Cloud,
  FolderPlus,
  Home,
  Loader2,
  LogOut,
  Pencil,
  Plug,
  Plus,
  Settings,
  Smartphone,
  Trash2,
  Wand2,
} from "lucide-react";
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
import { SkillsDialog } from "@/components/agent/SkillsDialog";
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
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { slideInLeft, springSnappy, staggerContainer, staggerItem } from "@/lib/motion";
import { authHeaders } from "@/lib/auth-token";
import type { ConversationSummary } from "@/lib/types";
import { useAuthStore, useUsageStore, useUiStore } from "@/lib/store";
import { ScheduledView } from "@/components/agent/ScheduledView";
import { CloudView } from "@/components/agent/CloudView";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";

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

function NavItem({
  icon: Icon,
  label,
  active,
  onClick,
  trailing,
}: {
  icon: typeof Home;
  label: string;
  active?: boolean;
  onClick: () => void;
  trailing?: React.ReactNode;
}) {
  return (
    <motion.button
      type="button"
      onClick={onClick}
      variants={slideInLeft}
      whileTap={{ scale: 0.97 }}
      className={cn(
        "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[15px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        active
          ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
          : "text-sidebar-foreground/85 hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground",
      )}
      aria-current={active ? "page" : undefined}
    >
      <Icon className="size-[18px] shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {trailing}
    </motion.button>
  );
}

function SectionHeader({
  label,
  onAdd,
  addLabel,
}: {
  label: string;
  onAdd?: () => void;
  addLabel?: string;
}) {
  return (
    <motion.div
      className="flex items-center justify-between px-3 pb-1 pt-5"
      variants={slideInLeft}
      initial="hidden"
      animate="show"
    >
      <span className="flex items-center gap-1 text-[13px] font-medium text-muted-foreground">
        {label}
        <ChevronDown className="size-3.5 opacity-60" aria-hidden />
      </span>
      {onAdd && (
        <Button
          variant="ghost"
          size="icon"
          className="size-7 text-muted-foreground hover:text-foreground"
          onClick={onAdd}
          aria-label={addLabel ?? `Add to ${label}`}
        >
          <FolderPlus className="size-4" aria-hidden />
        </Button>
      )}
    </motion.div>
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
  const user = useAuthStore((s) => s.user);
  const signOut = useAuthStore((s) => s.signOut);
  const setSettingsOpen = useUiStore((s) => s.setSettingsOpen);
  const setUsageOpen = useUiStore((s) => s.setCreditsOpen);
  const usageSummary = useUsageStore((s) => s.summary);
  const loadUsage = useUsageStore((s) => s.load);
  const [renaming, setRenaming] = useState<ConversationSummary | null>(null);
  const [skillsOpen, setSkillsOpen] = useState(false);
  const [scheduledOpen, setScheduledOpen] = useState(false);
  const [cloudOpen, setCloudOpen] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [deleting, setDeleting] = useState<ConversationSummary | null>(null);
  const [installEvt, setInstallEvt] = useState<Event | null>(null);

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
  const recents = useMemo(() => conversations.slice(0, 40), [conversations]);

  useEffect(() => {
    void loadUsage();
  }, [loadUsage]);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setInstallEvt(e);
    };
    window.addEventListener("beforeinstallprompt", handler);
    return () => window.removeEventListener("beforeinstallprompt", handler);
  }, []);

  const installApp = async () => {
    if (!installEvt) return;
    const promptEvt = installEvt as Event & { prompt: () => Promise<void> };
    await promptEvt.prompt();
    setInstallEvt(null);
  };

  const displayName = user?.name || user?.email?.split("@")[0] || "You";
  const usageLabel = `${usageSummary?.today.messages ?? 0} runs today`;

  const openRename = (c: ConversationSummary) => {
    setRenaming(c);
    setRenameValue(c.title);
  };

  const comingSoon = () => toast("Coming soon — this space is reserved.");
  return (
    <div className="flex h-full min-h-0 flex-col bg-sidebar text-sidebar-foreground">
      {/* Brand */}
      <div className="flex items-center gap-2.5 px-4 pb-1.5 pt-4">
        <img
          src="/logo.png"
          alt="Open Claude logo"
          className="size-8 shrink-0 rounded-lg"
          aria-hidden
        />
        <span className="truncate text-[15px] font-semibold tracking-tight">Open Claude</span>
      </div>

      {/* Primary nav */}
      <motion.nav
        className="mt-2 px-2"
        aria-label="Main navigation"
        variants={staggerContainer(0.05)}
        initial="hidden"
        animate="show"
      >
        <NavItem icon={Home} label="Home" active={activeId === null} onClick={onNewChat} />
        <NavItem icon={Clock} label="Scheduled" onClick={() => setScheduledOpen(true)} />
        <NavItem icon={Cloud} label="Cloud" onClick={() => setCloudOpen(true)} />
        <NavItem icon={Plug} label="Plugins" onClick={() => useUiStore.getState().setPluginsOpen(true)} />
      </motion.nav>

      {/* Projects */}
      <SectionHeader label="Projects" onAdd={comingSoon} addLabel="New project" />
      <button
        type="button"
        onClick={comingSoon}
        className="mx-2 flex items-center gap-3 rounded-xl px-3 py-2 text-left text-[14px] text-muted-foreground transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground"
      >
        <Plus className="size-4 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 truncate">New project</span>
      </button>

      {/* Recents */}
      <SectionHeader label="Recents" />
      <nav className="min-h-0 flex-1" aria-label="Recent conversations">
        <ScrollArea className="h-full oc-scroll scroll-fade-y">
          <motion.div
            className="flex flex-col gap-0.5 px-2 pb-3"
            variants={staggerContainer(0.04)}
            initial="hidden"
            animate="show"
          >
            {conversationsQuery.isLoading && (
              <div className="space-y-2 px-1 pt-1">
                {Array.from({ length: 6 }).map((_, i) => (
                  <Skeleton key={i} className="h-9 w-full rounded-lg" />
                ))}
              </div>
            )}

            {conversationsQuery.isError && (
              <p className="px-2 py-4 text-xs text-destructive">
                Could not load conversations.
              </p>
            )}

            {!conversationsQuery.isLoading &&
              !conversationsQuery.isError &&
              recents.length === 0 && (
                <p className="px-2 py-6 text-center text-xs text-muted-foreground">
                  No conversations yet.
                </p>
              )}

            {recents.map((c) => {
              const active = c.id === activeId;
              return (
                <motion.div
                  key={c.id}
                  variants={staggerItem}
                  whileHover={{ x: 3, transition: springSnappy }}
                  className={cn(
                    "group relative flex items-center rounded-xl transition-colors",
                    active ? "bg-sidebar-accent" : "hover:bg-sidebar-accent/60",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => onSelect(c.id)}
                    className="flex min-w-0 flex-1 items-center gap-2.5 px-3 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    aria-current={active ? "true" : undefined}
                  >
                    <motion.span
                      className={cn(
                        "size-2 shrink-0 rounded-full",
                        active ? "bg-primary" : "bg-muted-foreground/35",
                      )}
                      animate={
                        active
                          ? { scale: [1, 1.45, 1], opacity: [1, 0.5, 1] }
                          : { scale: 1, opacity: 1 }
                      }
                      transition={
                        active
                          ? { duration: 1.8, repeat: Infinity, ease: "easeInOut" }
                          : { duration: 0.2 }
                      }
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1 truncate text-sm leading-snug">
                      {c.title || "Untitled"}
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
                </motion.div>
              );
            })}
          </motion.div>
        </ScrollArea>
      </nav>

      {/* Profile footer */}
      <div className="border-t border-sidebar-border p-2.5">
        <div className="flex items-center gap-1">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl p-1.5 text-left transition-colors hover:bg-sidebar-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label="Account menu"
              >
                <span
                  className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground"
                  aria-hidden
                >
                  {displayName.charAt(0).toUpperCase()}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium leading-tight">
                    {displayName}
                  </span>
                  <span className="block truncate text-[11px] text-muted-foreground">
                    {usageLabel}
                  </span>
                </span>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" side="top" className="w-60">
              <DropdownMenuItem onClick={() => setSkillsOpen(true)}>
                <Wand2 className="size-4" aria-hidden />
                Skill library
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setUsageOpen(true)}>
                <Activity className="size-4" aria-hidden />
                Usage dashboard
              </DropdownMenuItem>
              {installEvt && (
                <DropdownMenuItem onClick={() => void installApp()}>
                  <Smartphone className="size-4" aria-hidden />
                  Install app
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => void signOut()}>
                <LogOut className="size-4" aria-hidden />
                Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <Button
            variant="ghost"
            size="icon"
            className="size-9 shrink-0 text-muted-foreground hover:text-foreground"
            onClick={() => setSettingsOpen(true)}
            aria-label="Settings"
          >
            <Settings className="size-4.5" aria-hidden />
          </Button>
        </div>
        <p className="pb-0.5 pt-1.5 text-center text-[10px] text-muted-foreground">
          Open Claude — a <span className="font-medium">PhysiX</span> company by <span className="font-medium">Chauhan Muzammil</span>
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

      {/* Skill library browser */}
      <SkillsDialog open={skillsOpen} onOpenChange={setSkillsOpen} />

      {/* Scheduled runs + Cloud sites */}
      <ScheduledView open={scheduledOpen} onOpenChange={setScheduledOpen} />
      <CloudView open={cloudOpen} onOpenChange={setCloudOpen} />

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

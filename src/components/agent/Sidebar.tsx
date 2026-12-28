"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  Blocks,
  BookOpen,
  Boxes,
  ChevronDown,
  Clock,
  Cloud,
  Crown,
  Globe,
  Loader2,
  LogOut,
  Pencil,
  Plug,
  Search,
  Settings,
  ShieldCheck,
  Smartphone,
  SquarePen,
  Trash2,
  Wand2,
  X,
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
import { EASE, fadeUp, fadeIn, LiveDot, slideInLeft, springPop, staggerContainer, staggerItem, touchPress, useIsTouchLike, usePressGestures } from "@/lib/motion";
import { authHeaders } from "@/lib/auth-token";
import type { ConversationSummary } from "@/lib/types";
import { useAuthStore, useUsageStore, useUiStore } from "@/lib/store";
import { ScheduledView } from "@/components/agent/ScheduledView";
import { CloudView } from "@/components/agent/CloudView";
import { HostingDialog } from "@/components/agent/HostingDialog";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";

export function ThemeToggle() {
  const { setTheme } = useTheme();
  const press = usePressGestures();

  return (
    <motion.div className="inline-flex" {...press({ scale: 1.06 }, { scale: 0.92 })}>
      <Button
        variant="ghost"
        size="icon"
        className={cn("size-9 sm:size-8", touchPress)}
        onClick={() => setTheme(document.documentElement.classList.contains("dark") ? "light" : "dark")}
        aria-label="Toggle theme"
      >
        <Sun className="size-4 hidden dark:block" aria-hidden />
        <Moon className="size-4 dark:hidden" aria-hidden />
      </Button>
    </motion.div>
  );
}

function NavItem({
  icon: Icon,
  label,
  active,
  onClick,
  trailing,
}: {
  icon: typeof Clock;
  label: string;
  active?: boolean;
  onClick: () => void;
  trailing?: React.ReactNode;
}) {
  // Touch-aware gestures: the sidebar also renders inside the mobile sheet,
  // where JS hover/tap listeners only add paint cost while touch-scrolling.
  const press = usePressGestures();
  return (
    <motion.button
      type="button"
      onClick={onClick}
      variants={slideInLeft}
      {...press({ x: 2 }, { scale: 0.97 })}
      className={cn(
        "flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-[14px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        touchPress,
        active
          ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
          : "text-sidebar-foreground/80 hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground",
      )}
      aria-current={active ? "page" : undefined}
    >
      <Icon className="size-[17px] shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {trailing}
    </motion.button>
  );
}

function SectionHeader({ label }: { label: string }) {
  return (
    <motion.div
      className="flex items-center justify-between px-4 pb-1 pt-5"
      variants={slideInLeft}
      initial="hidden"
      animate="show"
    >
      <span className="flex items-center gap-1 text-[12px] font-medium uppercase tracking-[0.08em] text-faint">
        {label}
        <ChevronDown className="size-3 opacity-60" aria-hidden />
      </span>
    </motion.div>
  );
}

/**
 * Account switch: sign out, then land DIRECTLY on the sign-in screen so a
 * different account can be used immediately (session flag drives the
 * ChatApp stage initializer on the fresh page). A full reload also wipes
 * every in-memory store — conversations, drafts, queries — cleanly.
 */
function signOutAndSwitch(signOut: () => Promise<void>) {
  try {
    window.sessionStorage.setItem("kk-stage", "auth");
  } catch {
    /* storage unavailable — plain sign out still works */
  }
  void signOut().finally(() => {
    window.location.assign("/");
  });
}

export function Sidebar({
  activeId,
  onSelect,
  onNewChat,
  onOpenAdmin,
}: {
  activeId: string | null;
  onSelect: (id: string) => void;
  onNewChat: () => void;
  onOpenAdmin?: () => void;
}) {
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const signOut = useAuthStore((s) => s.signOut);
  const setSettingsOpen = useUiStore((s) => s.setSettingsOpen);
  const setUsageOpen = useUiStore((s) => s.setCreditsOpen);
  const setPlansOpen = useUiStore((s) => s.setPlansOpen);
  const isAdmin = (user as (typeof user & { role?: string }) | null)?.role === "ADMIN";
  const usageSummary = useUsageStore((s) => s.summary);
  const loadUsage = useUsageStore((s) => s.load);
  const [renaming, setRenaming] = useState<ConversationSummary | null>(null);
  const [skillsOpen, setSkillsOpen] = useState(false);
  const [scheduledOpen, setScheduledOpen] = useState(false);
  const [cloudOpen, setCloudOpen] = useState(false);
  const [sitesOpen, setSitesOpen] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [deleting, setDeleting] = useState<ConversationSummary | null>(null);
  const [installEvt, setInstallEvt] = useState<Event | null>(null);
  const [filter, setFilter] = useState("");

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
  // Client-side title filter — the list itself stays server-backed, so model
  // switches and refetches never wipe it.
  const recents = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const base = q
      ? conversations.filter((c) => (c.title || "").toLowerCase().includes(q))
      : conversations;
    return base.slice(0, 40);
  }, [conversations, filter]);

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

  /** Downloads the K K Harness ZIP (agent CLI + bootstrap + skills) via the API. */
  const downloadHarness = async () => {
    try {
      toast.loading("Packaging K K Harness…", { id: "kk-harness", duration: 8000 });
      const res = await fetch("/api/harness/zip", { headers: authHeaders() });
      if (!res.ok) {
        toast.error(res.status === 401 ? "Sign in to download K K Harness" : "Could not build the harness package — try again", { id: "kk-harness" });
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "kk-harness.zip";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success("K K Harness downloaded — unzip it on your phone (Termux) or desktop and run bootstrap.sh", { id: "kk-harness", duration: 6000 });
    } catch {
      toast.error("Download failed — check your connection and try again", { id: "kk-harness" });
    }
  };

  const displayName = user?.name || user?.email?.split("@")[0] || "You";
  const usageLabel = `${usageSummary?.today.messages ?? 0} runs today`;
  const isTouch = useIsTouchLike();
  const press = usePressGestures();

  const openRename = (c: ConversationSummary) => {
    setRenaming(c);
    setRenameValue(c.title);
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-sidebar text-sidebar-foreground">
      {/* Brand — Z.ai-style black tile wordmark */}
      <motion.div
        className="flex items-center gap-2.5 px-4 pb-2 pt-4"
        variants={fadeUp}
        initial="hidden"
        animate="show"
      >
        <motion.span
          className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary font-serif-display text-[17px] font-semibold text-primary-foreground shadow-sm"
          initial={{ scale: 0.6, opacity: 0, rotate: -8 }}
          animate={{ scale: 1, opacity: 1, rotate: 0 }}
          transition={springPop}
          {...press({ scale: 1.1, rotate: -5 })}
          aria-hidden
        >
          P
        </motion.span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold leading-tight tracking-tight">
            K K
          </span>
          <span className="block text-[11px] leading-tight text-muted-foreground">
            <LiveDot tone="green" className="mr-1.5" />
            K K Cloud
          </span>
        </span>
      </motion.div>

      {/* New chat — Z.ai-style quiet nav item (house-icon row) */}
      <div className="px-2 pt-2">
        <NavItem
          icon={SquarePen}
          label="New chat"
          active={false}
          onClick={onNewChat}
        />
      </div>

      {/* Primary nav — Sites / Toolchains / Scheduled / Cloud / Docs / Plugins */}
      <motion.nav
        className="mt-1 px-2"
        aria-label="Main navigation"
        variants={staggerContainer(0.05)}
        initial="hidden"
        animate="show"
      >
        <NavItem icon={Globe} label="Sites" onClick={() => setSitesOpen(true)} />
        <NavItem
          icon={Blocks}
          label="Toolchains"
          onClick={() => useUiStore.getState().setToolchainsOpen(true)}
        />
        <NavItem icon={Clock} label="Scheduled" onClick={() => setScheduledOpen(true)} />
        <NavItem icon={Cloud} label="Cloud VM" onClick={() => setCloudOpen(true)} />
        <NavItem
          icon={BookOpen}
          label="Documentation"
          onClick={() => useUiStore.getState().setDocsOpen(true)}
        />
        <NavItem
          icon={Plug}
          label="Plugins"
          onClick={() => useUiStore.getState().setPluginsOpen(true)}
        />
        <NavItem
          icon={Boxes}
          label="K K Harness"
          onClick={() => void downloadHarness()}
        />
      </motion.nav>

      {/* Recents */}
      <SectionHeader label="Recents" />
      {conversations.length > 0 && (
        <motion.div
          className="px-3 pb-1"
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, ease: EASE }}
        >
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-faint" aria-hidden />
            <Input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Search chats…"
              aria-label="Filter conversations by title"
              className="h-8 rounded-lg border-transparent bg-muted/60 pl-8 pr-7 text-xs focus-visible:border-border"
            />
            {filter && (
              <motion.button
                type="button"
                initial={{ opacity: 0, scale: 0.8 }}
                animate={{ opacity: 1, scale: 1 }}
                {...press({ scale: 1.1 }, { scale: 0.9 })}
                onClick={() => setFilter("")}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground/60 transition-colors hover:text-foreground"
                aria-label="Clear filter"
              >
                <X className="size-3.5" aria-hidden />
              </motion.button>
            )}
          </div>
        </motion.div>
      )}
      <nav className="min-h-0 flex-1" aria-label="Recent conversations">
        <ScrollArea className="h-full oc-scroll scroll-fade-y">
          <motion.div
            className="flex flex-col gap-0.5 px-2 pb-3"
            // Stagger capped: up to 40 rows × 0.015s keeps the whole reveal
            // under ~1s instead of a 1.6s tail that blocked interaction feel.
            variants={staggerContainer(0.015)}
            initial="hidden"
            animate="show"
          >
            {conversationsQuery.isLoading && (
              <motion.div className="space-y-2 px-1 pt-1" variants={fadeIn}>
                {Array.from({ length: 6 }).map((_, i) => (
                  <Skeleton key={i} className="h-9 w-full rounded-lg" />
                ))}
              </motion.div>
            )}

            {conversationsQuery.isError && (
              <motion.p className="px-2 py-4 text-xs text-destructive" variants={fadeIn}>
                Could not load conversations.
              </motion.p>
            )}

            {!conversationsQuery.isLoading &&
              !conversationsQuery.isError &&
              recents.length === 0 && (
                <motion.p className="px-2 py-6 text-center text-xs text-muted-foreground" variants={fadeIn}>
                  {filter ? `No chats match “${filter}”.` : "No conversations yet."}
                </motion.p>
              )}

            <AnimatePresence initial={false}>
              {recents.map((c) => {
                const active = c.id === activeId;
                return (
                  <motion.div
                    key={c.id}
                    // layout projections are desktop-only — inside the mobile
                    // sheet they measure the whole list on open and jank scroll.
                    layout={!isTouch}
                    variants={staggerItem}
                    exit={{ opacity: 0, x: -16, transition: { duration: 0.18, ease: EASE } }}
                    {...press({ x: 3 }, { scale: 0.99 })}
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
                        active ? "bg-brand" : "bg-muted-foreground/30",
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
                    <span className="min-w-0 flex-1 truncate text-sm leading-snug text-sidebar-foreground/90">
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
            </AnimatePresence>
          </motion.div>
        </ScrollArea>
      </nav>

      {/* Profile footer */}
      <motion.div
        className="border-t border-sidebar-border p-2.5"
        variants={fadeUp}
        initial="hidden"
        animate="show"
      >
        <div className="flex items-center gap-1">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <motion.button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl p-1.5 text-left transition-colors hover:bg-sidebar-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                {...press({ scale: 1.01 }, { scale: 0.98 })}
                aria-label="Account menu"
              >
                <motion.span
                  className="flex size-8 shrink-0 items-center justify-center rounded-full border border-border bg-secondary text-xs font-semibold text-foreground"
                  initial={{ scale: 0.6, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={springPop}
                  aria-hidden
                >
                  {displayName.charAt(0).toUpperCase()}
                </motion.span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium leading-tight">
                    {displayName}
                  </span>
                  <span className="block truncate text-[11px] text-muted-foreground">
                    {usageLabel}
                  </span>
                </span>
              </motion.button>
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
              <DropdownMenuItem onClick={() => setPlansOpen(true)}>
                <Crown className="size-4" aria-hidden />
                Plans &amp; Beast Network
              </DropdownMenuItem>
              {isAdmin && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={() => onOpenAdmin?.()}
                    className="text-primary focus:text-primary"
                  >
                    <ShieldCheck className="size-4" aria-hidden />
                    Super Admin
                  </DropdownMenuItem>
                </>
              )}
              {installEvt && (
                <DropdownMenuItem onClick={() => void installApp()}>
                  <Smartphone className="size-4" aria-hidden />
                  Install app
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => void signOutAndSwitch(signOut)}>
                <LogOut className="size-4" aria-hidden />
                Sign out — switch account
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <motion.div className="inline-flex" {...press({ scale: 1.06 }, { scale: 0.94 })}>
            {/* Dedicated sign-out control — visible without opening any menu. */}
            <Button
              variant="ghost"
              size="icon"
              className={cn(
                "size-9 shrink-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive",
                touchPress,
              )}
              onClick={() => void signOutAndSwitch(signOut)}
              aria-label="Sign out and switch account"
            >
              <LogOut className="size-4.5" aria-hidden />
            </Button>
          </motion.div>

          <motion.div className="inline-flex" {...press({ scale: 1.06 }, { scale: 0.94 })}>
            <Button
              variant="ghost"
              size="icon"
              className={cn(
                "size-9 shrink-0 text-muted-foreground hover:text-foreground",
                touchPress,
              )}
              onClick={() => setSettingsOpen(true)}
              aria-label="Settings"
            >
              <Settings className="size-4.5" aria-hidden />
            </Button>
          </motion.div>
        </div>
        <motion.p className="pb-0.5 pt-1.5 text-center text-[10px] text-faint" variants={fadeIn}>
          Built by Chauhan Muzammil
        </motion.p>
      </motion.div>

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

      {/* Scheduled runs + Cloud sites + In-built hosting (Sites) */}
      <ScheduledView open={scheduledOpen} onOpenChange={setScheduledOpen} />
      <CloudView open={cloudOpen} onOpenChange={setCloudOpen} />
      <HostingDialog open={sitesOpen} onOpenChange={setSitesOpen} />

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

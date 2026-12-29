"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import { EASE, fadeUp, slideInRight, springPop, springSoft, touchPress, useIsTouchLike, usePressGestures, ViewTransition } from "@/lib/motion";
import {
  Activity,
  LogOut,
  Moon,
  PanelLeft,
  PanelRight,
  ShieldCheck,
  ShieldOff,
  Smartphone,
  SquarePen,
  Sun,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { toast } from "sonner";
import { useTheme } from "next-themes";
import { cn } from "@/lib/utils";
import { authHeaders } from "@/lib/auth-token";
import type { AttachmentRef } from "@/lib/types";
import { useAuthStore, useUsageStore, useUiStore } from "@/lib/store";
import Sidebar, { ThemeToggle } from "@/components/agent/Sidebar";
import ChatMessages from "@/components/agent/ChatMessages";
import ChatInput from "@/components/agent/ChatInput";
import HomeView from "@/components/agent/HomeView";
import ArtifactPanel from "@/components/agent/ArtifactPanel";
import AuthScreen from "@/components/agent/AuthScreen";
import LandingView from "@/components/agent/LandingView";
import AnnouncementBanner from "@/components/agent/AnnouncementBanner";
import { AdminDialog } from "@/components/agent/AdminDialog";
import { SettingsDialog } from "@/components/agent/SettingsDialog";
import { DocsDialog } from "@/components/agent/DocsDialog";
import { UsageDialog } from "@/components/agent/UsageDialog";
import { PlansDialog } from "@/components/agent/PlansDialog";
import { PluginsView } from "@/components/agent/PluginsView";
import { ToolchainsView } from "@/components/agent/ToolchainsView";
import { ScheduleTicker } from "@/components/agent/ScheduledView";
import { useAgentRuntime, useIsDesktop } from "@/components/agent/use-agent-runtime";

/**
 * Account switch (header menu variant): sign out and land directly on the
 * sign-in screen so a different account can be used immediately.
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

function UserMenu({ onOpenAdmin }: { onOpenAdmin?: () => void }) {
  const user = useAuthStore((s) => s.user);
  const signOut = useAuthStore((s) => s.signOut);
  const setUsageOpen = useUiStore((s) => s.setCreditsOpen);
  const { resolvedTheme, setTheme } = useTheme();
  const press = usePressGestures();
  const displayName = user?.name || user?.email?.split("@")[0] || "You";
  const initial = displayName.charAt(0).toUpperCase();
  const [installEvt, setInstallEvt] = useState<Event | null>(null);
  // The API enriches the session with plan/role — role 'ADMIN' is the super admin.
  const isAdmin = (user as (typeof user & { role?: string }) | null)?.role === "ADMIN";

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

  return (
    <motion.div className="inline-flex" {...press({ scale: 1.06 }, { scale: 0.94 })}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className={cn("size-10 rounded-full sm:size-9", touchPress)}
            aria-label="Account menu"
          >
            <span
              className="flex size-7 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground"
              aria-hidden
            >
              {initial}
            </span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuLabel className="flex flex-col">
            <span className="flex items-center gap-1.5 truncate text-sm font-medium">
              {displayName}
            </span>
            {user?.email && (
              <span className="truncate text-xs font-normal text-muted-foreground">
                {user.email}
              </span>
            )}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setUsageOpen(true)}>
            <Activity className="size-4" aria-hidden />
            Usage dashboard
          </DropdownMenuItem>
          {/* The header ThemeToggle is hidden on phones — this item replaces it. */}
          <DropdownMenuItem
            onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
            className="sm:hidden"
          >
            {resolvedTheme === "dark" ? (
              <Sun className="size-4" aria-hidden />
            ) : (
              <Moon className="size-4" aria-hidden />
            )}
            {resolvedTheme === "dark" ? "Light theme" : "Dark theme"}
          </DropdownMenuItem>
          {installEvt && (
            <DropdownMenuItem onClick={() => void installApp()}>
              <Smartphone className="size-4" aria-hidden />
              Install app (Android / Desktop)
            </DropdownMenuItem>
          )}
          {isAdmin && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => onOpenAdmin?.()} className="text-primary focus:text-primary">
                <ShieldCheck className="size-4" aria-hidden />
                Super Admin
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => void signOutAndSwitch(signOut)}>
            <LogOut className="size-4" aria-hidden />
            Sign out — switch account
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </motion.div>
  );
}

function UsageBadge() {
  const summary = useUsageStore((s) => s.summary);
  const load = useUsageStore((s) => s.load);
  const setUsageOpen = useUiStore((s) => s.setCreditsOpen);
  const press = usePressGestures();

  useEffect(() => {
    void load();
  }, [load]);

  const msgs = summary?.today.messages ?? 0;
  const tokens = summary?.today.tokens ?? 0;
  const label =
    tokens > 0
      ? `${msgs} msg · ${tokens >= 1000 ? `${(tokens / 1000).toFixed(1)}k` : tokens} tok`
      : `${msgs} today`;

  return (
    <motion.div className="inline-flex" {...press({ scale: 1.04 }, { scale: 0.95 })}>
      <Button
        variant="ghost"
        size="sm"
        className={cn(
          "h-10 gap-1.5 rounded-full px-2.5 font-mono text-[12px] text-muted-foreground hover:bg-accent hover:text-foreground sm:h-9",
          touchPress,
        )}
        onClick={() => setUsageOpen(true)}
        aria-label="Open usage dashboard"
      >
        <Activity className="size-4 shrink-0" aria-hidden />
        {/* Text hidden on phones — icon-only keeps the 360px header on one row. */}
        <span className="hidden tabular-nums sm:inline">{label}</span>
      </Button>
    </motion.div>
  );
}

/** Full-screen lockout shown when /api/me/session-state reports a suspension. */
function SuspendedScreen({ reason }: { reason: string | null }) {
  const signOut = useAuthStore((s) => s.signOut);
  const press = usePressGestures();
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.98 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.35, ease: EASE }}
      className="flex h-dvh w-full flex-col items-center justify-center bg-background px-4"
      role="alert"
    >
      <motion.div
        initial={{ scale: 0.8, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ ...springPop, delay: 0.1 }}
        className="flex size-14 items-center justify-center rounded-2xl border border-destructive/40 bg-destructive/10"
      >
        <ShieldOff className="size-7 text-destructive" aria-hidden />
      </motion.div>
      <h1 className="mt-4 text-xl font-semibold">Account suspended</h1>
      <p className="mt-1 max-w-sm text-center text-sm text-muted-foreground">
        {reason
          ? `This account has been suspended by the administrator: ${reason}`
          : "This account has been suspended by the administrator of this deployment."}
      </p>
      <motion.div {...press({ scale: 1.03 }, { scale: 0.96 })} className="mt-6">
        <Button variant="outline" onClick={() => void signOut()}>
          <LogOut className="size-4" aria-hidden />
          Sign out
        </Button>
      </motion.div>
    </motion.div>
  );
}

function ChatAppInner() {
  const runtime = useAgentRuntime();
  const isDesktop = useIsDesktop();
  const [draft, setDraft] = useState("");
  const [artifactSheetOpen, setArtifactSheetOpen] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);
  // Touch devices skip framer hover/tap gestures — JS transform listeners
  // thrash paint during touch scroll; desktop keeps the rich micro-motion.
  const press = usePressGestures();
  // Suspension state from GET /api/me/session-state — when suspended, the
  // whole app is replaced by the lockout screen.
  const [sessionState, setSessionState] = useState<{
    suspended: boolean;
    suspendedReason: string | null;
    plan?: string;
    role?: string;
  } | null>(null);

  // Google/GitHub OAuth round-trips: callbacks redirect back to /?error=<code>
  // or /?connected=<provider>. Surface one human toast per param and strip
  // both from the URL.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const err = params.get("error");
    const connected = params.get("connected");
    if (!err && !connected) return;
    if (err) {
      const messages: Record<string, string> = {
        google_state: "Google sign-in session expired — try again.",
        google_exchange: "Google rejected the sign-in exchange — try again.",
        google_profile: "Could not read your Google profile — try again.",
        google_no_email: "Your Google account has no email we can use.",
        google_email_unverified: "Verify your email with Google first, then retry.",
        google_unconfigured: "Google login is not configured on this deployment yet.",
        google_cancelled: "Google sign-in was cancelled.",
        github_state: "GitHub sign-in session expired — try again.",
        github_exchange: "GitHub rejected the sign-in exchange — try again.",
        github_profile: "Could not read your GitHub profile — try again.",
        github_no_email: "Your GitHub account has no verified email we can use.",
        github_unconfigured: "GitHub login is not configured on this deployment yet.",
        github_cancelled: "GitHub sign-in was cancelled.",
        github_failed: "GitHub sign-in failed — try again.",
        suspended: "This account is suspended — contact the administrator.",
        connector_auth_required: "Sign in first, then connect the account.",
        connector_unknown: "Unknown connector provider.",
        connector_unconfigured: "That connector is not configured on this deployment yet.",
        google_connector_state: "Google connect session expired — try again.",
        google_connector_exchange: "Google rejected the connect exchange — try again.",
        google_connector_cancelled: "Google connect was cancelled.",
        google_connector_failed: "Google connect failed — try again.",
        github_connector_state: "GitHub connect session expired — try again.",
        github_connector_exchange: "GitHub rejected the connect exchange — try again.",
        github_connector_cancelled: "GitHub connect was cancelled.",
        github_connector_failed: "GitHub connect failed — try again.",
      };
      toast.error(messages[err] ?? "Sign-in failed — try again.");
      params.delete("error");
    }
    if (connected) {
      const providerLabels: Record<string, string> = {
        github: "GitHub",
        google: "Google",
      };
      toast.success(
        `${providerLabels[connected] ?? connected} connected — the agent can use it now.`,
      );
      params.delete("connected");
    }
    const clean = params.toString();
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${clean ? `?${clean}` : ""}`,
    );
  }, []);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const res = await fetch("/api/me/session-state", {
          cache: "no-store",
          headers: authHeaders(),
        });
        if (!res.ok) throw new Error();
        const data = (await res.json()) as {
          suspended: boolean;
          suspendedReason: string | null;
          plan?: string;
          role?: string;
        };
        if (alive) setSessionState(data);
      } catch {
        if (alive) setSessionState({ suspended: false, suspendedReason: null });
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  // Unseen admin warnings: one sonner toast each, then mark them seen (POST ids).
  const warningsFetched = useRef(false);
  useEffect(() => {
    if (warningsFetched.current) return;
    warningsFetched.current = true;
    void (async () => {
      try {
        const res = await fetch("/api/me/warnings", {
          cache: "no-store",
          headers: authHeaders(),
        });
        if (!res.ok) return;
        const data = (await res.json()) as {
          warnings: { id: string; message: string; createdAt: string }[];
        };
        const warnings = Array.isArray(data.warnings) ? data.warnings : [];
        if (warnings.length === 0) return;
        warnings.forEach((w, i) => {
          setTimeout(() => {
            toast.warning(w.message, {
              description: "A message from the administrator of this deployment",
            });
          }, 600 + i * 900);
        });
        await fetch("/api/me/warnings", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify({ ids: warnings.map((w) => w.id) }),
        });
      } catch {
        /* warnings are best-effort — never block the app */
      }
    })();
  }, []);

  // Cloud VM heartbeat: while the app is open, ping /api/vm/keepalive every
  // 4 minutes so the Daytona sandbox never goes idle and stops. Fire-and-
  // forget — failures are silent (the built-in sandbox covers outages).
  useEffect(() => {
    const ping = () => {
      void fetch("/api/vm/keepalive", { method: "POST", headers: authHeaders() }).catch(() => {});
    };
    const initial = setTimeout(ping, 8_000);
    const timer = setInterval(ping, 4 * 60_000);
    const wake = () => {
      if (document.visibilityState === "visible") ping();
    };
    document.addEventListener("visibilitychange", wake);
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", wake);
    };
  }, []);

  const sidebarCollapsed = useUiStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const mobileSidebarOpen = useUiStore((s) => s.mobileSidebarOpen);
  const setMobileSidebarOpen = useUiStore((s) => s.setMobileSidebarOpen);
  const artifactPanelOpen = useUiStore((s) => s.artifactPanelOpen);
  const setArtifactPanelOpen = useUiStore((s) => s.setArtifactPanelOpen);

  // Unique attachments across the active conversation (order preserved).
  const attachments = useMemo<AttachmentRef[]>(() => {
    const seen = new Set<string>();
    const out: AttachmentRef[] = [];
    for (const m of runtime.messages) {
      for (const a of m.attachments ?? []) {
        if (!seen.has(a.fileId)) {
          seen.add(a.fileId);
          out.push(a);
        }
      }
    }
    return out;
  }, [runtime.messages]);

  const onSelect = (id: string) => {
    void runtime.selectConversation(id);
    setMobileSidebarOpen(false);
  };

  const onNewChat = () => {
    runtime.newChat();
    setMobileSidebarOpen(false);
    setDraft("");
  };

  const isHome = runtime.conversationId === null && runtime.messages.length === 0;

  if (sessionState?.suspended) {
    return <SuspendedScreen reason={sessionState.suspendedReason} />;
  }

  const chatColumn = (
    <div className="flex h-full min-w-0 flex-1 flex-col">
      <AnnouncementBanner />
      <motion.header
        className="flex h-14 shrink-0 items-center gap-1 px-2 sm:gap-1.5 sm:px-3"
        variants={fadeUp}
        initial="hidden"
        animate="show"
      >
        <motion.div className="inline-flex lg:hidden" {...press({ scale: 1.06 }, { scale: 0.94 })}>
          <Button
            variant="ghost"
            size="icon"
            className={cn(
              "size-10 rounded-full text-muted-foreground hover:text-foreground lg:hidden sm:size-9",
              touchPress,
            )}
            onClick={() => setMobileSidebarOpen(true)}
            aria-label="Open conversations"
          >
            <PanelLeft className="size-4.5" aria-hidden />
          </Button>
        </motion.div>
        <motion.div className="hidden lg:inline-flex" {...press({ scale: 1.06 }, { scale: 0.94 })}>
          <Button
            variant="ghost"
            size="icon"
            className="hidden size-9 rounded-full text-muted-foreground hover:text-foreground lg:inline-flex"
            onClick={toggleSidebar}
            aria-label={sidebarCollapsed ? "Show sidebar" : "Hide sidebar"}
          >
            <PanelLeft className="size-4.5" aria-hidden />
          </Button>
        </motion.div>

        {!isHome && (
          <>
            <motion.div className="hidden sm:inline-flex" {...press({ scale: 1.06 }, { scale: 0.94 })}>
              <Button
                variant="ghost"
                size="icon"
                className="hidden size-9 rounded-full text-muted-foreground hover:text-foreground sm:inline-flex"
                onClick={onNewChat}
                aria-label="Start a new chat"
              >
                <SquarePen className="size-4.5" aria-hidden />
              </Button>
            </motion.div>
            <motion.h1
              key={runtime.title ?? "New chat"}
              className="min-w-0 flex-1 truncate px-1 text-sm font-medium text-foreground/90"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, ease: EASE }}
            >
              {runtime.title ?? "New chat"}
            </motion.h1>
          </>
        )}
        {isHome && <div className="min-w-0 flex-1" />}

        <UsageBadge />
        {/* Theme toggle lives in the UserMenu on phones — the header would
            otherwise overflow / cramp on a 360px screen. */}
        <div className="hidden sm:inline-flex">
          <ThemeToggle />
        </div>
        <UserMenu onOpenAdmin={() => setAdminOpen(true)} />

        {!isHome && (
          <>
            <motion.div className="inline-flex lg:hidden" {...press({ scale: 1.06 }, { scale: 0.94 })}>
              <Button
                variant="ghost"
                size="icon"
                className={cn(
                  "size-10 rounded-full text-muted-foreground hover:text-foreground lg:hidden sm:size-9",
                  touchPress,
                )}
                onClick={() => setArtifactSheetOpen(true)}
                aria-label="Open files panel"
              >
                <PanelRight className="size-4.5" aria-hidden />
              </Button>
            </motion.div>
            <motion.div
              className="hidden lg:inline-flex"
              {...press({ scale: 1.06 }, { scale: 0.94 })}
              animate={{ scale: artifactPanelOpen ? 1.12 : 1 }}
              transition={springPop}
            >
              <Button
                variant="ghost"
                size="icon"
                className={cn(
                  "hidden size-9 rounded-full text-muted-foreground hover:text-foreground lg:inline-flex",
                  artifactPanelOpen && "text-primary",
                )}
                onClick={() => setArtifactPanelOpen(!artifactPanelOpen)}
                aria-label={artifactPanelOpen ? "Hide files panel" : "Show files panel"}
              >
                <PanelRight className="size-4.5" aria-hidden />
              </Button>
            </motion.div>
          </>
        )}
      </motion.header>

      <ViewTransition
        viewKey={isHome ? "home" : "chat"}
        className="flex h-full min-h-0 min-w-0 flex-1 flex-col"
      >
        {isHome ? (
          <HomeView
            draft={draft}
            onDraftChange={setDraft}
            isStreaming={runtime.isStreaming}
            onSend={runtime.sendMessage}
            onStop={runtime.stopStreaming}
          />
        ) : (
          <>
            <ChatMessages
              messages={runtime.messages}
              isStreaming={runtime.isStreaming}
              isThinking={runtime.isThinking}
              isLoading={runtime.isLoading}
            />

            <ChatInput
              draft={draft}
              onDraftChange={setDraft}
              isStreaming={runtime.isStreaming}
              onSend={runtime.sendMessage}
              onStop={runtime.stopStreaming}
            />
          </>
        )}
      </ViewTransition>
    </div>
  );

  return (
    /* `layout` is desktop-only: framer's projection measurements ran on every
       keyboard open / dvh change on phones and were a major source of jank. */
    <motion.div layout={isDesktop} transition={springSoft} className="flex h-dvh w-full overflow-hidden bg-background">
      {/* Desktop sidebar */}
      <AnimatePresence>
        {!sidebarCollapsed && (
          <motion.aside
            key="desktop-sidebar"
            className="hidden w-[260px] shrink-0 border-r lg:block"
            initial={{ opacity: 0, x: -24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -24, transition: { duration: 0.2, ease: EASE } }}
            transition={springSoft}
          >
            <Sidebar
              activeId={runtime.conversationId}
              onSelect={onSelect}
              onNewChat={onNewChat}
              onOpenAdmin={() => setAdminOpen(true)}
            />
          </motion.aside>
        )}
      </AnimatePresence>

      {/* Mobile sidebar (overlay sheet) */}
      <Sheet open={mobileSidebarOpen} onOpenChange={setMobileSidebarOpen}>
        <SheetContent side="left" className="w-[280px] gap-0 border-r-0 p-0">
          <SheetHeader className="sr-only">
            <SheetTitle>Conversations</SheetTitle>
            <SheetDescription>Your chat history</SheetDescription>
          </SheetHeader>
          <Sidebar
            activeId={runtime.conversationId}
            onSelect={onSelect}
            onNewChat={onNewChat}
            onOpenAdmin={() => setAdminOpen(true)}
          />
        </SheetContent>
      </Sheet>

      {/* Main column + artifact panel */}
      {isDesktop && artifactPanelOpen && !isHome ? (
        <ResizablePanelGroup direction="horizontal" className="min-w-0 flex-1">
          <ResizablePanel defaultSize={64} minSize={40}>
            {chatColumn}
          </ResizablePanel>
          <ResizableHandle withHandle />
          <ResizablePanel defaultSize={36} minSize={22}>
            <motion.div
              className="h-full"
              variants={slideInRight}
              initial="hidden"
              animate="show"
            >
              <ArtifactPanel attachments={attachments} />
            </motion.div>
          </ResizablePanel>
        </ResizablePanelGroup>
      ) : (
        /* No layout animation on mobile — plain static flex container. */
        <motion.div layout={isDesktop} transition={springSoft} className="flex min-w-0 flex-1">
          {chatColumn}
        </motion.div>
      )}

      {/* Mobile artifact panel (overlay sheet) */}
      <Sheet open={artifactSheetOpen} onOpenChange={setArtifactSheetOpen}>
        <SheetContent side="right" className="w-[88vw] max-w-md gap-0 border-r-0 p-0">
          <SheetHeader className="sr-only">
            <SheetTitle>Files, console and workspace</SheetTitle>
            <SheetDescription>Site files and preview panel</SheetDescription>
          </SheetHeader>
          <motion.div className="h-full" variants={slideInRight} initial="hidden" animate="show">
            <ArtifactPanel attachments={attachments} />
          </motion.div>
        </SheetContent>
      </Sheet>

      <SettingsDialog />
      <DocsDialog />
      <UsageDialog />
      <PlansDialog />
      <AdminDialog open={adminOpen} onOpenChange={setAdminOpen} />
      <PluginsView />
      <ToolchainsView />
      {/* Drives scheduled agent runs while the app is open */}
      <ScheduleTicker />
    </motion.div>
  );
}

function ChatAppShell() {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { staleTime: 15_000, retry: 1, refetchOnWindowFocus: false },
        },
      }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <ChatAppInner />
    </QueryClientProvider>
  );
}

export function ChatApp() {
  const status = useAuthStore((s) => s.status);
  const user = useAuthStore((s) => s.user);
  const load = useAuthStore((s) => s.load);
  // Animated blur over the whole app tree repaints everything per frame —
  // keep it desktop-only; phones fade+slide without the filter.
  const noBlur = useIsTouchLike();
  // Beginners land on the marketing page first — the app is one click away.
  // `stageOverride` is ONLY set by user actions ("Get started" / "← back"),
  // and the effective view is derived from it + auth status. No sync effects.
  const [stageOverride, setStageOverride] = useState<"auth" | null>(() => {
    if (typeof window === "undefined") return null;
    try {
      return window.sessionStorage.getItem("kk-stage") === "auth" ? "auth" : null;
    } catch {
      return null;
    }
  });

  useEffect(() => {
    void load();
  }, [load]);

  const enterAuth = () => {
    setStageOverride("auth");
    try {
      window.sessionStorage.setItem("kk-stage", "auth");
    } catch {
      /* storage unavailable */
    }
  };

  const backToLanding = () => {
    setStageOverride(null);
    try {
      window.sessionStorage.removeItem("kk-stage");
    } catch {
      /* storage unavailable */
    }
  };

  const view =
    status === "loading"
      ? "splash"
      : status === "authed" && user
        ? "app"
        : stageOverride === "auth"
          ? "auth"
          : "landing";

  return (
    <AnimatePresence mode="wait" initial={false}>
      {view === "splash" ? (
        <motion.div
          key="splash"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.2, ease: EASE } }}
          className="flex h-dvh w-full flex-col items-center justify-center gap-3 bg-background"
          role="status"
          aria-label="K K Cloud is starting"
        >
          <motion.span
            className="size-2 rounded-full bg-muted-foreground"
            animate={{ opacity: [0.3, 1, 0.3] }}
            transition={{ duration: 1.2, repeat: Infinity, ease: "easeInOut" }}
            aria-hidden
          />
          <span className="font-mono text-[11px] uppercase tracking-[0.22em] text-muted-foreground">
            K K Cloud
          </span>
          <span className="text-xs text-muted-foreground/80">Starting your builder…</span>
        </motion.div>
      ) : view === "landing" ? (
        <motion.div
          key="landing"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.25, ease: EASE } }}
        >
          <LandingView onGetStarted={enterAuth} />
        </motion.div>
      ) : view === "auth" ? (
        <motion.div
          key="auth"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -10 }}
          transition={{ duration: 0.25 }}
        >
          <AuthScreen onBackToLanding={backToLanding} />
        </motion.div>
      ) : (
        <motion.div
          key={`app-${user?.id ?? "anon"}`}
          initial={noBlur ? { opacity: 0, y: 14 } : { opacity: 0, y: 14, filter: "blur(6px)" }}
          animate={noBlur ? { opacity: 1, y: 0 } : { opacity: 1, y: 0, filter: "blur(0px)" }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.35, ease: EASE }}
        >
          <ChatAppShell />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export default ChatApp;

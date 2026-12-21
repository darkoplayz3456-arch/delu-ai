"use client";

import { useEffect, useMemo, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import { EASE, fadeUp, Reveal, slideInRight, springPop, springSnappy, springSoft, ViewTransition } from "@/lib/motion";
import {
  Activity,
  LogOut,
  PanelLeft,
  PanelRight,
  Smartphone,
  SquarePen,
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
import { cn } from "@/lib/utils";
import { authHeaders } from "@/lib/auth-token";
import type { AttachmentRef } from "@/lib/types";
import { useAuthStore, useUsageStore, useUiStore, isDeviceEmail } from "@/lib/store";
import Sidebar, { ThemeToggle } from "@/components/agent/Sidebar";
import ChatMessages from "@/components/agent/ChatMessages";
import ChatInput from "@/components/agent/ChatInput";
import HomeView from "@/components/agent/HomeView";
import ArtifactPanel from "@/components/agent/ArtifactPanel";
import AuthScreen, { AuthSplash } from "@/components/agent/AuthScreen";
import { SettingsDialog } from "@/components/agent/SettingsDialog";
import { DocsDialog } from "@/components/agent/DocsDialog";
import { UsageDialog } from "@/components/agent/UsageDialog";
import { PlansDialog } from "@/components/agent/PlansDialog";
import { PluginsView } from "@/components/agent/PluginsView";
import { ScheduleTicker } from "@/components/agent/ScheduledView";
import { useAgentRuntime, useIsDesktop } from "@/components/agent/use-agent-runtime";

function UserMenu() {
  const user = useAuthStore((s) => s.user);
  const signOut = useAuthStore((s) => s.signOut);
  const setUsageOpen = useUiStore((s) => s.setCreditsOpen);
  const displayName = user?.name || user?.email?.split("@")[0] || "You";
  const initial = displayName.charAt(0).toUpperCase();
  const [installEvt, setInstallEvt] = useState<Event | null>(null);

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
    <motion.div
      className="inline-flex"
      whileHover={{ scale: 1.06 }}
      whileTap={{ scale: 0.94 }}
      transition={springSnappy}
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="size-9 rounded-full"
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
            {user?.email && !isDeviceEmail(user.email) && (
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
          {installEvt && (
            <DropdownMenuItem onClick={() => void installApp()}>
              <Smartphone className="size-4" aria-hidden />
              Install app (Android / Desktop)
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => void signOut()}>
            <LogOut className="size-4" aria-hidden />
            Sign out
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
    <motion.div
      className="inline-flex"
      whileHover={{ scale: 1.04 }}
      whileTap={{ scale: 0.95 }}
      transition={springSnappy}
    >
      <Button
        variant="ghost"
        size="sm"
        className="h-9 gap-1.5 rounded-full px-2.5 font-mono text-[12px] text-muted-foreground hover:bg-accent hover:text-foreground"
        onClick={() => setUsageOpen(true)}
        aria-label="Open usage dashboard"
      >
        <Activity className="size-4 shrink-0" aria-hidden />
        <span className="hidden tabular-nums sm:inline">{label}</span>
      </Button>
    </motion.div>
  );
}

function ChatAppInner() {
  const runtime = useAgentRuntime();
  const isDesktop = useIsDesktop();
  const [draft, setDraft] = useState("");
  const [artifactSheetOpen, setArtifactSheetOpen] = useState(false);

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

  const chatColumn = (
    <div className="flex h-full min-w-0 flex-1 flex-col">
      <motion.header
        className="flex h-14 shrink-0 items-center gap-1 px-2 sm:gap-1.5 sm:px-3"
        variants={fadeUp}
        initial="hidden"
        animate="show"
      >
        <motion.div
          className="inline-flex lg:hidden"
          whileHover={{ scale: 1.06 }}
          whileTap={{ scale: 0.94 }}
          transition={springSnappy}
        >
          <Button
            variant="ghost"
            size="icon"
            className="size-9 rounded-full text-muted-foreground hover:text-foreground lg:hidden"
            onClick={() => setMobileSidebarOpen(true)}
            aria-label="Open conversations"
          >
            <PanelLeft className="size-4.5" aria-hidden />
          </Button>
        </motion.div>
        <motion.div
          className="hidden lg:inline-flex"
          whileHover={{ scale: 1.06 }}
          whileTap={{ scale: 0.94 }}
          transition={springSnappy}
        >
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
            <motion.div
              className="hidden sm:inline-flex"
              whileHover={{ scale: 1.06 }}
              whileTap={{ scale: 0.94 }}
              transition={springSnappy}
            >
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
        <ThemeToggle />
        <UserMenu />

        {!isHome && (
          <>
            <motion.div
              className="inline-flex lg:hidden"
              whileHover={{ scale: 1.06 }}
              whileTap={{ scale: 0.94 }}
              transition={springSnappy}
            >
              <Button
                variant="ghost"
                size="icon"
                className="size-9 rounded-full text-muted-foreground hover:text-foreground lg:hidden"
                onClick={() => setArtifactSheetOpen(true)}
                aria-label="Open files panel"
              >
                <PanelRight className="size-4.5" aria-hidden />
              </Button>
            </motion.div>
            <motion.div
              className="hidden lg:inline-flex"
              whileHover={{ scale: 1.06 }}
              whileTap={{ scale: 0.94 }}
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

            <Reveal
              delay={0.2}
              className="shrink-0 pb-2 text-center text-[11px] text-muted-foreground"
            >
              PhysiX — Android Agent · owned by Chauhan Muzammil
            </Reveal>
          </>
        )}
      </ViewTransition>
    </div>
  );

  return (
    <motion.div
      layout
      transition={springSoft}
      className="flex h-dvh w-full overflow-hidden bg-background"
    >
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
        <motion.div layout transition={springSoft} className="flex min-w-0 flex-1">
          {chatColumn}
        </motion.div>
      )}

      {/* Mobile artifact panel (overlay sheet) */}
      <Sheet open={artifactSheetOpen} onOpenChange={setArtifactSheetOpen}>
        <SheetContent side="right" className="w-[88vw] max-w-md gap-0 border-r-0 p-0">
          <SheetHeader className="sr-only">
            <SheetTitle>Files, console and workspace</SheetTitle>
            <SheetDescription>Agent artifacts panel</SheetDescription>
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
      <PluginsView />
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

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <AnimatePresence mode="wait" initial={false}>
      {status === "loading" ? (
        <motion.div
          key="splash"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
        >
          <AuthSplash />
        </motion.div>
      ) : status === "guest" || !user ? (
        <motion.div
          key="auth"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -10 }}
          transition={{ duration: 0.25 }}
        >
          <AuthScreen />
        </motion.div>
      ) : (
        <motion.div
          key={`app-${user.id}`}
          initial={{ opacity: 0, y: 14, filter: "blur(6px)" }}
          animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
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

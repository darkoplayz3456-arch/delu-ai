"use client";

import { useEffect, useMemo, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  BrainCircuit,
  Check,
  ChevronsUpDown,
  Coins,
  Crown,
  Gift,
  Loader2,
  LogOut,
  PanelLeft,
  PanelRight,
  Settings2,
  Smartphone,
  Sparkles,
  Zap,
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
import { MODEL_LABELS, PROVIDER_LABELS, PROVIDER_MODELS } from "@/lib/models";
import type { AttachmentRef } from "@/lib/types";
import { PLAN_LABELS, useAuthStore, useCreditsStore, useSettingsStore, useUiStore } from "@/lib/store";
import Sidebar, { ThemeToggle } from "@/components/agent/Sidebar";
import ChatMessages from "@/components/agent/ChatMessages";
import ChatInput from "@/components/agent/ChatInput";
import ArtifactPanel from "@/components/agent/ArtifactPanel";
import AuthScreen, { AuthSplash } from "@/components/agent/AuthScreen";
import { SettingsDialog } from "@/components/agent/SettingsDialog";
import { CreditsDialog, PlansDialog } from "@/components/agent/CreditsDialog";
import { useAgentRuntime, useIsDesktop } from "@/components/agent/use-agent-runtime";

function modelBadgeLabel(provider: string, model: string, deepThink?: boolean): string {
  if (provider === "zai") return deepThink ? "Frek Deep Think" : "Frek Engine (Auto)";
  return MODEL_LABELS[model] ?? model ?? "";
}

/** Quick model switcher — no need to open the full settings dialog. */
function ModelPicker() {
  const settings = useSettingsStore((s) => s.settings);
  const setSettings = useSettingsStore((s) => s.setSettings);
  const setSettingsOpen = useUiStore((s) => s.setSettingsOpen);

  const models = PROVIDER_MODELS[settings.provider] ?? [];
  const current = settings.provider === "zai" ? "" : settings.model || models[0] || "";
  const isBuiltIn = settings.provider === "zai";
  const deepThink = settings.deepThink ?? true;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="h-8 max-w-44 gap-1.5 px-2.5 sm:max-w-56"
          aria-label="Switch model"
        >
          <Sparkles className="size-3.5 shrink-0 text-primary" aria-hidden />
          <span className="truncate text-xs">
            {isBuiltIn
              ? deepThink
                ? "Frek Deep Think"
                : "Frek Engine (Auto)"
              : modelBadgeLabel(settings.provider, settings.model) ||
                PROVIDER_LABELS[settings.provider as keyof typeof PROVIDER_LABELS] ||
                settings.provider}
          </span>
          <ChevronsUpDown className="size-3 shrink-0 text-muted-foreground" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        {isBuiltIn ? (
          <>
            <DropdownMenuItem
              onClick={() => setSettings({ deepThink: true })}
              className="justify-between"
            >
              <span className="flex min-w-0 flex-col">
                <span className="flex items-center gap-1.5">
                  <BrainCircuit className="size-3.5 shrink-0 text-primary" aria-hidden />
                  Frek Deep Think
                </span>
                <span className="truncate text-[11px] text-muted-foreground">
                  Reasons before every step — strongest planning &amp; research
                </span>
              </span>
              {deepThink && <Check className="size-3.5 shrink-0 text-primary" aria-hidden />}
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => setSettings({ deepThink: false })}
              className="justify-between"
            >
              <span className="flex min-w-0 flex-col">
                <span className="flex items-center gap-1.5">
                  <Zap className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  Frek Engine (Fast)
                </span>
                <span className="truncate text-[11px] text-muted-foreground">
                  Quick replies — 10 credits instead of 16
                </span>
              </span>
              {!deepThink && <Check className="size-3.5 shrink-0 text-primary" aria-hidden />}
            </DropdownMenuItem>
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
              The built-in engine runs the GLM flagship — no key needed. Add a
              provider key below for explicit model selection.
            </DropdownMenuLabel>
          </>
        ) : (
          models.map((m) => (
            <DropdownMenuItem
              key={m}
              onClick={() => setSettings({ model: m })}
              className="justify-between"
            >
              <span className="min-w-0 truncate">{MODEL_LABELS[m] ?? m}</span>
              {current === m && <Check className="size-3.5 shrink-0 text-primary" aria-hidden />}
            </DropdownMenuItem>
          ))
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => setSettingsOpen(true)}>
          <Settings2 className="size-4" aria-hidden />
          Model settings…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function UserMenu() {
  const user = useAuthStore((s) => s.user);
  const signOut = useAuthStore((s) => s.signOut);
  const setCreditsOpen = useUiStore((s) => s.setCreditsOpen);
  const setPlansOpen = useUiStore((s) => s.setPlansOpen);
  const wallet = useCreditsStore((s) => s.wallet);
  const loadCredits = useCreditsStore((s) => s.load);
  const displayName = user?.name || user?.email?.split("@")[0] || "You";
  const initial = displayName.charAt(0).toUpperCase();
  const [installEvt, setInstallEvt] = useState<Event | null>(null);

  useEffect(() => {
    void loadCredits();
  }, [loadCredits]);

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
            <span className="inline-flex items-center gap-0.5 rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
              <Crown className="size-2.5" aria-hidden />
              {PLAN_LABELS[wallet?.plan ?? user?.plan ?? "FREE"] ?? "Free"}
            </span>
          </span>
          {user?.email && (
            <span className="truncate text-xs font-normal text-muted-foreground">
              {user.email}
            </span>
          )}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => setCreditsOpen(true)}>
          <Coins className="size-4" aria-hidden />
          {wallet?.balance ?? user?.credits ?? "…"} credits — rewards
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setPlansOpen(true)}>
          <Zap className="size-4" aria-hidden />
          Upgrade plan
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setCreditsOpen(true)}>
          <Gift className="size-4" aria-hidden />
          Refer & earn +500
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
  );
}

function CreditsBadge() {
  const wallet = useCreditsStore((s) => s.wallet);
  const load = useCreditsStore((s) => s.load);
  const setCreditsOpen = useUiStore((s) => s.setCreditsOpen);
  const loadCredits = useCreditsStore((s) => s.load);

  useEffect(() => {
    void loadCredits();
  }, [loadCredits]);

  useEffect(() => {
    if (wallet?.canClaimNow) void load();
  }, [wallet?.canClaimNow, load]);

  return (
    <Button
      variant="outline"
      size="sm"
      className="relative h-8 gap-1.5 px-2.5"
      onClick={() => setCreditsOpen(true)}
      aria-label="Open credits and rewards"
    >
      <Coins className="size-3.5 shrink-0 text-primary" aria-hidden />
      <span className="font-mono text-xs font-semibold tabular-nums">
        {wallet?.balance ?? "…"}
      </span>
      {wallet?.canClaimNow && (
        <span
          className="absolute -right-0.5 -top-0.5 flex size-2.5"
          aria-label="Daily bonus ready to claim"
        >
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-60" />
          <span className="relative inline-flex size-2.5 rounded-full bg-primary" />
        </span>
      )}
    </Button>
  );
}

function ChatAppInner() {
  const runtime = useAgentRuntime();
  const isDesktop = useIsDesktop();
  const [draft, setDraft] = useState("");
  const [artifactSheetOpen, setArtifactSheetOpen] = useState(false);

  const sidebarCollapsed = useUiStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const mobileSidebarOpen = useUiStore((s) => s.mobileSidebarOpen);
  const setMobileSidebarOpen = useUiStore((s) => s.setMobileSidebarOpen);
  const artifactPanelOpen = useUiStore((s) => s.artifactPanelOpen);
  const setArtifactPanelOpen = useUiStore((s) => s.setArtifactPanelOpen);
  const setSettingsOpen = useUiStore((s) => s.setSettingsOpen);
  const settings = useSettingsStore((s) => s.settings);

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

  const chatColumn = (
    <div className="flex h-full min-w-0 flex-1 flex-col">
      <header className="flex h-14 shrink-0 items-center gap-1 border-b px-2 sm:gap-1.5 sm:px-3">
        <Button
          variant="ghost"
          size="icon"
          className="size-9 lg:hidden"
          onClick={() => setMobileSidebarOpen(true)}
          aria-label="Open conversations"
        >
          <PanelLeft className="size-4.5" aria-hidden />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="hidden size-9 lg:inline-flex"
          onClick={toggleSidebar}
          aria-label={sidebarCollapsed ? "Show sidebar" : "Hide sidebar"}
        >
          <PanelLeft className="size-4.5" aria-hidden />
        </Button>

        <h1 className="min-w-0 flex-1 truncate px-1 text-sm font-medium">
          {runtime.title ?? "Frek Ai"}
        </h1>

        <ModelPicker />

        <CreditsBadge />
        <ThemeToggle />
        <UserMenu />

        <Button
          variant="ghost"
          size="icon"
          className="size-9 lg:hidden"
          onClick={() => setArtifactSheetOpen(true)}
          aria-label="Open files panel"
        >
          <PanelRight className="size-4.5" aria-hidden />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className={cn(
            "hidden size-9 lg:inline-flex",
            artifactPanelOpen && "text-primary",
          )}
          onClick={() => setArtifactPanelOpen(!artifactPanelOpen)}
          aria-label={artifactPanelOpen ? "Hide files panel" : "Show files panel"}
        >
          <PanelRight className="size-4.5" aria-hidden />
        </Button>
      </header>

      <ChatMessages
        messages={runtime.messages}
        isStreaming={runtime.isStreaming}
        isThinking={runtime.isThinking}
        isLoading={runtime.isLoading}
        onSuggestion={setDraft}
      />

      <ChatInput
        draft={draft}
        onDraftChange={setDraft}
        isStreaming={runtime.isStreaming}
        onSend={runtime.sendMessage}
        onStop={runtime.stopStreaming}
      />

      <footer className="shrink-0 pb-2 text-center text-[11px] text-muted-foreground">
        Frek Ai &mdash; made by Chauhan Muzammil
      </footer>
    </div>
  );

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-background">
      {/* Desktop sidebar */}
      {!sidebarCollapsed && (
        <aside className="hidden w-[260px] shrink-0 border-r lg:block">
          <Sidebar
            activeId={runtime.conversationId}
            onSelect={onSelect}
            onNewChat={onNewChat}
          />
        </aside>
      )}

      {/* Mobile sidebar (overlay sheet) */}
      <Sheet open={mobileSidebarOpen} onOpenChange={setMobileSidebarOpen}>
        <SheetContent side="left" className="w-[280px] gap-0 p-0">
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
      {isDesktop && artifactPanelOpen ? (
        <ResizablePanelGroup direction="horizontal" className="min-w-0 flex-1">
          <ResizablePanel defaultSize={64} minSize={40}>
            {chatColumn}
          </ResizablePanel>
          <ResizableHandle withHandle />
          <ResizablePanel defaultSize={36} minSize={22}>
            <ArtifactPanel attachments={attachments} />
          </ResizablePanel>
        </ResizablePanelGroup>
      ) : (
        <div className="flex min-w-0 flex-1">{chatColumn}</div>
      )}

      {/* Mobile artifact panel (overlay sheet) */}
      <Sheet open={artifactSheetOpen} onOpenChange={setArtifactSheetOpen}>
        <SheetContent side="right" className="w-[88vw] max-w-md gap-0 p-0">
          <SheetHeader className="sr-only">
            <SheetTitle>Files, console and workspace</SheetTitle>
            <SheetDescription>Agent artifacts panel</SheetDescription>
          </SheetHeader>
          <ArtifactPanel attachments={attachments} />
        </SheetContent>
      </Sheet>

      <SettingsDialog />
      <CreditsDialog />
      <PlansDialog />
    </div>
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
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.25 }}
        >
          <ChatAppShell />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export default ChatApp;

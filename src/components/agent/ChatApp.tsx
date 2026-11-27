"use client";

import { useMemo, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PanelLeft, PanelRight, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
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
import type { AttachmentRef } from "@/lib/types";
import { useSettingsStore, useUiStore } from "@/lib/store";
import Sidebar, { ThemeToggle } from "@/components/agent/Sidebar";
import ChatMessages from "@/components/agent/ChatMessages";
import ChatInput from "@/components/agent/ChatInput";
import ArtifactPanel from "@/components/agent/ArtifactPanel";
import { SettingsDialog } from "@/components/agent/SettingsDialog";
import { useAgentRuntime, useIsDesktop } from "@/components/agent/use-agent-runtime";

function modelBadgeLabel(provider: string, model: string): string {
  if (provider === "zai") return "Z.ai engine";
  if (model) return model;
  return provider.charAt(0).toUpperCase() + provider.slice(1);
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
          {runtime.title ?? "Agent Studio"}
        </h1>

        <Button
          variant="outline"
          size="sm"
          className="h-8 max-w-44 gap-1.5 px-2.5 sm:max-w-56"
          onClick={() => setSettingsOpen(true)}
          aria-label="Open model settings"
        >
          <Sparkles className="size-3.5 shrink-0 text-primary" aria-hidden />
          <span className="truncate text-xs">{modelBadgeLabel(settings.provider, settings.model)}</span>
        </Button>

        <ThemeToggle />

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
    </div>
  );
}

export function ChatApp() {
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

export default ChatApp;

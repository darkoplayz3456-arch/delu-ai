"use client";

import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { streamChat, type StreamChatHandle } from "@/lib/chat-client";
import { authHeaders } from "@/lib/auth-token";
import { consoleEntryFromToolOutput, useCreditsStore, useSettingsStore, useUiStore } from "@/lib/store";
import type {
  AttachmentRef,
  ConversationDetail,
  StoredMessage,
} from "@/lib/types";

const SANDBOX_TOOLS = new Set(["run_javascript", "run_python", "run_shell", "install_packages"]);

function localId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

let desktopMq: MediaQueryList | null = null;
function getDesktopMq(): MediaQueryList | null {
  if (typeof window === "undefined") return null;
  if (!desktopMq) desktopMq = window.matchMedia("(min-width: 1024px)");
  return desktopMq;
}

/** Tracks the (min-width: 1024px) media query; SSR-safe (server snapshot false). */
export function useIsDesktop(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = getDesktopMq();
      if (!mq) return () => {};
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => getDesktopMq()?.matches ?? false,
    () => false,
  );
}

export function useAgentRuntime() {
  const queryClient = useQueryClient();

  const [conversationId, setConversationId] = useState<string | null>(null);
  const [title, setTitle] = useState<string | null>(null);
  const [messages, setMessages] = useState<StoredMessage[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  /** True while the model streams its reasoning (Deep Think) before the visible answer. */
  const [isThinking, setIsThinking] = useState(false);

  const conversationIdRef = useRef<string | null>(null);
  const abortRef = useRef<StreamChatHandle | null>(null);
  const isStreamingRef = useRef(false);

  const setConv = useCallback((id: string | null) => {
    conversationIdRef.current = id;
    setConversationId(id);
  }, []);

  const setStreaming = useCallback((streaming: boolean) => {
    isStreamingRef.current = streaming;
    setIsStreaming(streaming);
  }, []);

  /** Fetches the authoritative conversation detail and applies it if still active. */
  const refetchDetail = useCallback(
    async (id: string) => {
      try {
        const detail = await queryClient.fetchQuery({
          queryKey: ["conversation", id],
          staleTime: 0,
          queryFn: async (): Promise<ConversationDetail> => {
            const res = await fetch(`/api/conversations/${id}`, {
              cache: "no-store",
              headers: authHeaders(),
            });
            if (!res.ok) throw new Error("Failed to load conversation");
            const data = (await res.json()) as { conversation: ConversationDetail };
            return data.conversation;
          },
        });
        if (conversationIdRef.current === id) {
          setMessages(detail.messages ?? []);
          setTitle(detail.title);
        }
        return detail;
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Failed to sync conversation");
        return null;
      }
    },
    [queryClient],
  );

  const newChat = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
    setIsThinking(false);
    setConv(null);
    setTitle(null);
    setMessages([]);
    setIsLoading(false);
  }, [setConv, setStreaming]);

  const selectConversation = useCallback(
    async (id: string) => {
      if (conversationIdRef.current === id && !isLoading) return;
      abortRef.current?.abort();
      abortRef.current = null;
      setStreaming(false);
      setIsThinking(false);
      setIsLoading(true);
      setConv(id);
      await refetchDetail(id);
      setIsLoading(false);
    },
    [isLoading, refetchDetail, setConv, setStreaming],
  );

  const stopStreaming = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
    setIsThinking(false);
  }, [setStreaming]);

  const sendMessage = useCallback(
    (text: string, attachmentIds: string[], attachments: AttachmentRef[]) => {
      if (isStreamingRef.current) return;
      const trimmed = text.trim();
      if (!trimmed && attachmentIds.length === 0) return;

      const tempUserId = localId("u");
      const tempAssistantId = localId("a");
      const now = new Date().toISOString();

      setMessages((prev) => [
        ...prev,
        {
          id: tempUserId,
          role: "user",
          content: trimmed,
          attachments: attachments.length ? attachments : undefined,
          createdAt: now,
        },
        {
          id: tempAssistantId,
          role: "assistant",
          content: "",
          toolCalls: [],
          createdAt: now,
        },
      ]);

      let activeUserId = tempUserId;
      let activeAssistantId = tempAssistantId;
      let convId = conversationIdRef.current;
      const toolNameById = new Map<string, string>();

      const ensureConversation = async (): Promise<string> => {
        if (convId) return convId;
        const res = await fetch("/api/conversations", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify({}),
        });
        if (!res.ok) throw new Error("Could not start a new conversation");
        const data = (await res.json()) as { conversation: ConversationDetail };
        convId = data.conversation.id;
        setConv(convId);
        setTitle(data.conversation.title);
        void queryClient.invalidateQueries({ queryKey: ["conversations"] });
        return convId;
      };

      const start = async () => {
        setStreaming(true);
        setIsThinking(false);
        try {
          const id = await ensureConversation();
          const handle = streamChat(
            {
              conversationId: id,
              message: trimmed,
              attachmentIds,
              settings: useSettingsStore.getState().settings,
            },
            {
              onMeta: (serverConvId, userMessageId, assistantMessageId) => {
                activeUserId = userMessageId;
                activeAssistantId = assistantMessageId;
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === tempUserId
                      ? { ...m, id: userMessageId }
                      : m.id === tempAssistantId
                        ? { ...m, id: assistantMessageId }
                        : m,
                  ),
                );
                if (serverConvId && serverConvId !== conversationIdRef.current) {
                  setConv(serverConvId);
                }
              },
              onThinking: () => {
                setIsThinking(true);
              },
              onThinkingEnd: () => {
                setIsThinking(false);
              },
              onDelta: (t) => {
                setIsThinking(false);
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === activeAssistantId ? { ...m, content: m.content + t } : m,
                  ),
                );
              },
              onToolStart: (toolCallId, name, args) => {
                setIsThinking(false);
                toolNameById.set(toolCallId, name);
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === activeAssistantId
                      ? {
                          ...m,
                          toolCalls: [
                            ...(m.toolCalls ?? []),
                            { id: toolCallId, name, args },
                          ],
                        }
                      : m,
                  ),
                );
              },
              onToolEnd: (toolCallId, ok, output) => {
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === activeAssistantId
                      ? {
                          ...m,
                          toolCalls: (m.toolCalls ?? []).map((tc) =>
                            tc.id === toolCallId ? { ...tc, result: output, ok } : tc,
                          ),
                        }
                      : m,
                  ),
                );
                const ui = useUiStore.getState();
                const toolName = toolNameById.get(toolCallId) ?? "";
                if (SANDBOX_TOOLS.has(toolName)) {
                  const sandboxTool = toolName as "run_javascript" | "run_python" | "run_shell" | "install_packages";
                  ui.pushConsoleEntry(consoleEntryFromToolOutput(sandboxTool, output, ok));
                  ui.setArtifactTab("console");
                  ui.setArtifactPanelOpen(true);
                  ui.bumpWorkspace();
                }
              },
              onError: (message) => {
                toast.error(message);
              },
              onTitle: (t) => {
                setTitle(t);
                void queryClient.invalidateQueries({ queryKey: ["conversations"] });
              },
              onCredits: (balance) => {
                useCreditsStore.getState().setBalance(balance);
              },
              onVoucher: (code, credits) => {
                toast.success(`Bonus voucher ${code} — +${credits} credits waiting in your wallet`, {
                  duration: 8000,
                });
                void useCreditsStore.getState().load();
              },
              onDone: () => {
                abortRef.current = null;
                setStreaming(false);
                setIsThinking(false);
                void useCreditsStore.getState().load();
                if (convId) {
                  void queryClient.invalidateQueries({ queryKey: ["conversations"] });
                  void refetchDetail(convId);
                }
              },
            },
          );
          abortRef.current = handle;
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "Could not send message");
          setStreaming(false);
          setIsThinking(false);
          // drop the empty optimistic assistant placeholder
          setMessages((prev) =>
            prev.filter((m) => m.id !== tempAssistantId || m.content.length > 0),
          );
        }
      };

      void start();
    },
    [queryClient, refetchDetail, setConv, setStreaming],
  );

  return {
    conversationId,
    title,
    messages,
    isStreaming,
    isThinking,
    isLoading,
    newChat,
    selectConversation,
    sendMessage,
    stopStreaming,
  };
}

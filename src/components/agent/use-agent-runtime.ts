"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { streamChat, type StreamChatHandle, type StreamChatHandlers } from "@/lib/chat-client";
import { authHeaders } from "@/lib/auth-token";
import {
  consoleEntryFromToolOutput,
  trySilentReauth,
  useSettingsStore,
  useUiStore,
  type ComputerEvent,
} from "@/lib/store";
import type {
  AttachmentRef,
  ConversationDetail,
  StoredMessage,
} from "@/lib/types";

const SANDBOX_TOOLS = new Set(["run_javascript", "run_python", "run_shell", "install_packages"]);

/** Stream handlers extended with the live "Android Agent Computer" delta feed. */
type RuntimeStreamHandlers = StreamChatHandlers & {
  onToolDelta?: (toolCallId: string, chunk: string) => void;
};

function localId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Derives the Android Agent Computer feed entry for a tool call from its parsed
 * arguments and pushes it onto the live screen as "running".
 */
function computerEventForTool(name: string, a: Record<string, unknown>, id: string): void {
  const str = (v: unknown, fallback = ""): string =>
    v === undefined || v === null ? fallback : String(v);
  const clip = (v: unknown, max = 80, fallback = ""): string => str(v, fallback).slice(0, max);

  let kind: ComputerEvent["kind"] = "info";
  let title = name;

  switch (name) {
    case "run_shell":
      kind = "command";
      title = str(a.command ?? a.cmd, "shell");
      break;
    case "run_javascript":
    case "run_python":
      kind = "command";
      title = clip(a.code, 80, `${name}()`);
      break;
    case "install_packages":
      kind = "command";
      title = `bun add ${str(a.packages)}`.trim();
      break;
    case "web_search":
      kind = "web";
      title = str(a.query);
      break;
    case "read_web_page":
      kind = "web";
      title = str(a.url);
      break;
    case "watch_video":
    case "watch_youtube":
      kind = "media";
      title = str(a.url ?? a.file_id);
      break;
    case "generate_image":
    case "generate_video":
    case "generate_speech":
    case "search_images":
      kind = "media";
      title = clip(a.prompt ?? a.filename ?? a.file_path);
      break;
    case "write_file":
    case "edit_file":
    case "read_file":
      kind = "file";
      title = str(a.path ?? a.file_path);
      break;
    case "create_zip":
      kind = "file";
      title = str(a.name, "archive.zip");
      break;
    case "publish_website":
      kind = "info";
      title = `publish /s/${str(a.slug)}`;
      break;
    case "dev_server":
      kind = "info";
      title = `dev server :${str(a.port)} ${str(a.action)}`.trim();
      break;
    case "plugin_call":
      kind = "plugin";
      title = `${str(a.plugin)}.${str(a.action)}`;
      break;
    case "spawn_agent":
      kind = "info";
      title = `spawn ${str(a.agent)}`;
      break;
    case "update_plan":
      kind = "info";
      title = "plan update";
      break;
    case "save_memory":
    case "recall_memories":
      kind = "info";
      title = "memory";
      break;
    default:
      kind = "info";
      title = name;
      break;
  }

  useUiStore.getState().pushComputerEvent({
    id,
    ts: Date.now(),
    kind,
    title,
    detail: name,
    status: "running",
  });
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
  /**
   * Boot-restore gate: while a localStorage conversation restore is still
   * validating its id against the server, the id in conversationIdRef is NOT
   * trustworthy (it may be a dead foreign id that resetOnFail is about to
   * clear). A send that fires during that window used to grab the stale id
   * and POST /api/chat would 404 forever. sendMessage waits for this gate.
   */
  const restoringRef = useRef(false);

  const setConv = useCallback((id: string | null) => {
    conversationIdRef.current = id;
    setConversationId(id);
    // Persist the active chat so a real page reload (user pull-to-refresh,
    // OS kill, browser restart) restores the SAME conversation instead of
    // dropping the user back on the home screen. This pairs with the
    // PwaRegister no-reload fix to make "chat reset" impossible.
    try {
      if (id) window.localStorage.setItem("lastConversationId", id);
      else window.localStorage.removeItem("lastConversationId");
    } catch {
      /* storage unavailable */
    }
  }, []);

  const setStreaming = useCallback((streaming: boolean) => {
    isStreamingRef.current = streaming;
    // Publish streaming state for the PWA controller: the service worker must
    // never force-reload the page mid-run (that was the "chat reset" bug).
    (window as typeof window & { __kkRuntime?: { streaming: boolean } }).__kkRuntime =
      { streaming };
    setIsStreaming(streaming);
  }, [setIsStreaming]);

  /**
   * Union-merges a fetched server thread with the local optimistic one.
   * After a reply finishes, the refetch can hit a serverless instance whose
   * durable snapshot still LAGS the stream — a blind replace used to delete
   * the just-written reply off-screen ("I said hi, it replied, then it all
   * reset"). Server rows are authoritative for shared ids EXCEPT when the
   * local copy is visibly richer (longer content / more tool calls), and
   * local-only rows are always kept.
   */
  function mergeServerMessages(local: StoredMessage[], server: StoredMessage[]): StoredMessage[] {
    const byId = new Map<string, StoredMessage>();
    for (const m of server) byId.set(m.id, m);
    for (const m of local) {
      const s = byId.get(m.id);
      if (!s) {
        byId.set(m.id, m);
        continue;
      }
      const localRicher =
        m.content.length > s.content.length ||
        (m.toolCalls?.length ?? 0) > (s.toolCalls?.length ?? 0) ||
        (!s.thinking && !!m.thinking);
      byId.set(m.id, localRicher ? { ...s, ...m } : s);
    }
    return [...byId.values()].sort((a, b) =>
      a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0,
    );
  }

  /**
   * Fetches the authoritative conversation detail and applies it if still active.
   * `resetOnFail` (boot-restore path): a dead/foreign conversation id (e.g. a
   * localStorage id left by a DIFFERENT account that signed in on this browser)
   * must reset the runtime to a fresh new-chat instead of leaving a poisoned
   * conversationIdRef that makes POST /api/chat 404 forever.
   * `merge` (post-run refresh): union with the local thread instead of
   * replacing it, so a lagging server snapshot can never wipe the reply the
   * user just watched stream in.
   */
  const refetchDetail = useCallback(
    async (id: string, opts?: { resetOnFail?: boolean; merge?: boolean }) => {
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
          setMessages((prev) =>
            opts?.merge ? mergeServerMessages(prev, detail.messages ?? []) : (detail.messages ?? []),
          );
          setTitle(detail.title);
        }
        return detail;
      } catch (err) {
        if (opts?.resetOnFail) {
          // Dead restore — silently start clean (never surface a toast for it).
          if (conversationIdRef.current === id) {
            setConv(null);
            setTitle(null);
            setMessages([]);
            setIsLoading(false);
          }
          return null;
        }
        toast.error(err instanceof Error ? err.message : "Failed to sync conversation");
        return null;
      }
    },
    [queryClient, setConv],
  );

  const newChat = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
    setIsThinking(false);
    useUiStore.getState().setStreamInterrupted(false);
    setConv(null);
    setTitle(null);
    setMessages([]);
    setIsLoading(false);
  }, [setConv, setStreaming]);

  const selectConversation = useCallback(
    async (id: string, opts?: { resetOnFail?: boolean }) => {
      if (conversationIdRef.current === id && !isLoading) return;
      abortRef.current?.abort();
      abortRef.current = null;
      setStreaming(false);
      setIsThinking(false);
      useUiStore.getState().setStreamInterrupted(false);
      setIsLoading(true);
      setConv(id);
      restoringRef.current = true;
      try {
        await refetchDetail(id, opts);
      } finally {
        restoringRef.current = false;
      }
      setIsLoading(false);
    },
    [isLoading, refetchDetail, setConv, setStreaming],
  );

  // Boot-time restore: if the app was reloaded mid-chat, reopen the last
  // active conversation automatically (runs once per mount). Deferred with a
  // macrotask so the restore never races the first render.
  const restoreTried = useRef(false);
  useEffect(() => {
    if (restoreTried.current) return;
    restoreTried.current = true;
    const t = setTimeout(() => {
      let id: string | null = null;
      try {
        id = window.localStorage.getItem("lastConversationId");
      } catch {
        id = null;
      }
      if (id) void selectConversation(id, { resetOnFail: true });
    }, 0);
    return () => clearTimeout(t);
  }, [selectConversation]);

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
        // The composer stores the chosen project in sessionStorage
        // ('activeProjectId') and broadcasts 'project-changed' — attach the new
        // conversation to it when one is selected.
        let projectId: string | null = null;
        try {
          projectId = window.sessionStorage.getItem("activeProjectId");
        } catch {
          /* storage unavailable — create without a project */
        }
        const create = async (): Promise<Response> =>
          fetch("/api/conversations", {
            method: "POST",
            headers: { "Content-Type": "application/json", ...authHeaders() },
            body: JSON.stringify(projectId ? { projectId } : {}),
          });

        let res: Response;
        try {
          res = await create();
        } catch {
          // One network retry (cold start / radio hiccup) before giving up.
          await new Promise((r) => setTimeout(r, 700));
          res = await create();
        }
        // A dead session (expired cookie / evicted token) used to surface as
        // "Could not start a new conversation" — heal silently, then retry.
        if (!res.ok && res.status === 401) {
          if (await trySilentReauth()) res = await create();
        } else if (!res.ok && res.status >= 500) {
          // Server cold start (snapshot sync) can transiently 500 — one retry.
          await new Promise((r) => setTimeout(r, 900));
          res = await create();
        }
        if (!res.ok) throw new Error("Could not start a new conversation — check your connection and try again");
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
        useUiStore.getState().setStreamInterrupted(false);
        try {
          // Restore gate: never send against an id that boot-restore is still
          // validating — it may be a dead foreign id about to be cleared.
          for (let i = 0; i < 130 && restoringRef.current; i++) {
            await new Promise((r) => setTimeout(r, 150));
          }
          convId = conversationIdRef.current;
          const id = await ensureConversation();
          /** One-shot self-heal flag: only the FIRST stream may trigger it. */
          let healed = false;
          const runtimeHandlers: RuntimeStreamHandlers = {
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
              onThinking: (t) => {
                setIsThinking(true);
                // Accumulate reasoning into the message — the live Thought
                // Process block streams exactly like chat.z.ai.
                if (t) {
                  setMessages((prev) =>
                    prev.map((m) =>
                      m.id === activeAssistantId
                        ? { ...m, thinking: (m.thinking ?? '') + t }
                        : m,
                    ),
                  );
                }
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

                // Android Agent Computer: live screen entry for this tool call.
                let parsedArgs: Record<string, unknown> = {};
                try {
                  const parsed: unknown = args ? JSON.parse(args) : {};
                  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                    parsedArgs = parsed as Record<string, unknown>;
                  }
                } catch {
                  // args may be malformed or partially streamed — fall back to an empty map
                }
                computerEventForTool(name, parsedArgs, toolCallId);
              },
              onToolDelta: (toolCallId, chunk) => {
                // Stream tool output into the live screen, capped so long
                // runs never grow unbounded.
                const current = useUiStore
                  .getState()
                  .computerEvents.find((e) => e.id === toolCallId);
                const output = `${current?.output ?? ""}${chunk}`.slice(-4000);
                useUiStore.getState().updateComputerEvent(toolCallId, { output });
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
                  // NOTE: no forced tab switch — the Android Agent Computer screen
                  // is the default stage; the Console tab is a click away.
                  ui.bumpWorkspace();
                }

                // Android Agent Computer: finish the live screen entry, keeping
                // streamed output if any, else a truncated slice of the result.
                const current = ui.computerEvents.find((e) => e.id === toolCallId);
                ui.updateComputerEvent(toolCallId, {
                  status: ok ? "ok" : "error",
                  output: current?.output ? current.output : output.slice(0, 1200),
                });
              },
              onInterrupted: () => {
                // Partial reply is saved server-side; offer a one-tap Continue.
                useUiStore.getState().setStreamInterrupted(true);
              },
              onError: (message) => {
                // SELF-HEAL: a dead/stale conversation id (lost snapshot,
                // foreign restore, pruned row) must never dead-end a send.
                // Once — and only once — transparently start a fresh
                // conversation and re-send the exact same message; the user
                // just sees the reply arrive.
                if (/conversation not found|HTTP 404/i.test(message) && convId && !healed) {
                  healed = true;
                  void (async () => {
                    try {
                      setConv(null);
                      convId = null;
                      const freshId = await ensureConversation();
                      setStreaming(true);
                      abortRef.current = streamChat(
                        {
                          conversationId: freshId,
                          message: trimmed,
                          attachmentIds,
                          settings: useSettingsStore.getState().settings,
                        },
                        runtimeHandlers,
                      );
                    } catch {
                      toast.error(message);
                      setStreaming(false);
                    }
                  })();
                  return;
                }
                toast.error(message);
              },
              onNotice: (message) => {
                // Continuity notices get their own voice — a VM refresh or a
                // project-context load is a headline event, not "routing".
                if (message.startsWith("Your VM was refreshed")) {
                  toast.success("Continuity restored", {
                    description: message,
                    duration: 7000,
                  });
                } else if (message.startsWith("Fresh chat")) {
                  toast.message("Project context loaded", {
                    description: message,
                    duration: 6000,
                  });
                } else if (message.startsWith("Guardrail blocked")) {
                  toast.warning("Guardrail", { description: message, duration: 6000 });
                } else {
                  toast.message("Routing", { description: message, duration: 6000 });
                }
              },
              onIdle: (seconds) => {
                toast.info("Still working", {
                  description: `A long operation is running (${seconds}s so far) — installs and builds can take a few minutes. The chat will continue automatically.`,
                  duration: 8000,
                });
              },
              onTitle: (t) => {
                setTitle(t);
                void queryClient.invalidateQueries({ queryKey: ["conversations"] });
              },
              onDone: () => {
                abortRef.current = null;
                setStreaming(false);
                setIsThinking(false);
                // Keep streamInterrupted as-is — the interrupted flag was set
                // by onInterrupted before done; a clean run leaves it false.
                if (convId) {
                  void queryClient.invalidateQueries({ queryKey: ["conversations"] });
                  // Merge-mode refresh: the server copy may lag the stream on a
                  // cold multi-instance deploy — never let it wipe the reply.
                  void refetchDetail(convId, { merge: true });
                }
              },
          };
          abortRef.current = streamChat(
            {
              conversationId: id,
              message: trimmed,
              attachmentIds,
              settings: useSettingsStore.getState().settings,
            },
            runtimeHandlers,
          );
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

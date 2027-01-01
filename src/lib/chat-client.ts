"use client";

import type { ChatStreamEvent, ChatUsage, ModelSettings } from "@/lib/types";
import { authHeaders } from "@/lib/auth-token";

export interface StreamChatHandlers {
  onMeta?: (conversationId: string, userMessageId: string, assistantMessageId: string) => void;
  onDelta?: (text: string) => void;
  onThinking?: (text: string) => void;
  onThinkingEnd?: () => void;
  onToolStart?: (id: string, name: string, args: string) => void;
  /** Live tool activity (terminal chunks, URLs, files) — powers the Android Agent Computer screen. */
  onToolDelta?: (id: string, chunk: string) => void;
  onToolEnd?: (id: string, ok: boolean, output: string) => void;
  onError?: (message: string) => void;
  /** The run ended early (connection hiccup) with the partial reply kept — UI offers Continue. */
  onInterrupted?: () => void;
  /** Non-fatal routing notice from the server (e.g. NVIDIA NIM fallback on external deployments). */
  onNotice?: (message: string) => void;
  /** Fired once when no frames arrive for a while (long installs/builds) so the UI can reassure. */
  onIdle?: (seconds: number) => void;
  onTitle?: (title: string) => void;
  onUsage?: (messages: number, tokens: number) => void;
  onDone?: (usage?: ChatUsage) => void;
}

export interface StreamChatBody {
  conversationId: string | null;
  message: string;
  attachmentIds: string[];
  settings: ModelSettings;
}

export interface StreamChatHandle {
  abort: () => void;
}

function dispatchEvent(event: ChatStreamEvent, handlers: StreamChatHandlers) {
  switch (event.type) {
    case "meta":
      handlers.onMeta?.(event.conversationId, event.userMessageId, event.assistantMessageId);
      break;
    case "delta":
      handlers.onDelta?.(event.text);
      break;
    case "thinking":
      handlers.onThinking?.(event.text);
      break;
    case "thinking_end":
      handlers.onThinkingEnd?.();
      break;
    case "tool_start":
      handlers.onToolStart?.(event.id, event.name, event.args);
      break;
    case "tool_delta":
      handlers.onToolDelta?.(event.id, event.chunk);
      break;
    case "tool_end":
      handlers.onToolEnd?.(event.id, event.ok, event.output);
      break;
    case "error":
      handlers.onError?.(event.message);
      break;
    case "stream_interrupted":
      handlers.onInterrupted?.();
      break;
    case "notice":
      handlers.onNotice?.(event.message);
      break;
    case "title":
      handlers.onTitle?.(event.title);
      break;
    case "usage":
      handlers.onUsage?.(event.messages, event.tokens);
      break;
    case "done":
      handlers.onDone?.(event.usage);
      break;
  }
}

/**
 * POSTs to /api/chat and consumes the SSE stream. Robust against partial
 * chunks (buffers until "\n\n") and malformed JSON lines. Returns a handle
 * whose `abort()` cancels the request (the server persists partial text).
 */
export function streamChat(
  body: StreamChatBody,
  handlers: StreamChatHandlers,
): StreamChatHandle {
  const controller = new AbortController();
  // Shared so the catch block can always clear the idle watchdog safely.
  const idleTimerRef: { current: ReturnType<typeof setInterval> | undefined } = { current: undefined };

  void (async () => {
    let res: Response | null = null;
    // "Conversation not found" 404 race: the conversation was just created on
    // another serverless instance whose durable snapshot this one hasn't merged
    // yet. The server force-refreshes internally; give the whole request two
    // extra shots before surfacing the error to the user.
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 1500 * attempt));
      res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ ...body, conversationId: body.conversationId ?? undefined }),
        signal: controller.signal,
      });
      if (res.status !== 404) break;
    }
    try {
      if (!res || !res.ok || !res.body) {
        let message = `Request failed (HTTP ${res?.status ?? 0})`;
        try {
          const data = (await res?.json()) as { error?: string };
          if (data?.error) message = data.error;
        } catch {
          // keep default message
        }
        handlers.onError?.(message);
        handlers.onDone?.();
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      // Idle watchdog: heartbeats keep frames flowing, but if the stream truly
      // goes silent (huge silent tool run) reassure the user instead of
      // leaving a frozen-looking chat that invites a page refresh.
      let lastFrameAt = Date.now();
      let idleNotified = false;
      const idleTimer = setInterval(() => {
        const idleFor = Math.round((Date.now() - lastFrameAt) / 1000);
        if (!idleNotified && idleFor >= 30) {
          idleNotified = true;
          handlers.onIdle?.(idleFor);
        }
      }, 10_000);
      // visible to the catch block below (ReferenceError guard)
      idleTimerRef.current = idleTimer;

      const processChunk = (chunk: string) => {
        lastFrameAt = Date.now();
        buffer += chunk;
        // SSE frames are separated by a blank line
        let sepIdx: number;
        while ((sepIdx = buffer.indexOf("\n\n")) !== -1) {
          const frame = buffer.slice(0, sepIdx);
          buffer = buffer.slice(sepIdx + 2);
          for (const line of frame.split("\n")) {
            const trimmed = line.trim();
            if (!trimmed.startsWith("data:")) continue;
            const payload = trimmed.slice(5).trim();
            if (!payload) continue;
            try {
              const event = JSON.parse(payload) as ChatStreamEvent;
              dispatchEvent(event, handlers);
            } catch {
              // malformed frame — skip it rather than crashing the stream
            }
          }
        }
      };

      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        processChunk(decoder.decode(value, { stream: true }));
      }
      // flush any final buffered frame without a trailing "\n\n"
      if (buffer.trim()) processChunk("\n\n");
      clearInterval(idleTimer);
      idleTimerRef.current = undefined;
      handlers.onDone?.();
    } catch (err) {
      if (idleTimerRef.current) {
        clearInterval(idleTimerRef.current);
        idleTimerRef.current = undefined;
      }
      if (err instanceof DOMException && err.name === "AbortError") {
        handlers.onDone?.();
        return;
      }
      handlers.onError?.(err instanceof Error ? err.message : "Network error");
      handlers.onDone?.();
    }
  })();

  return { abort: () => controller.abort() };
}

"use client";

import { useCallback, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Archive,
  FileText,
  Loader2,
  Paperclip,
  SendHorizontal,
  Square,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { authHeaders } from "@/lib/auth-token";
import type { AttachmentRef } from "@/lib/types";

interface PendingAttachment {
  localId: string;
  uploading: boolean;
  attachment?: AttachmentRef;
}

function makeLocalId(): string {
  return `pending-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function ChatInput({
  draft,
  onDraftChange,
  isStreaming,
  onSend,
  onStop,
}: {
  draft: string;
  onDraftChange: (value: string) => void;
  isStreaming: boolean;
  onSend: (text: string, attachmentIds: string[], attachments: AttachmentRef[]) => void;
  onStop: () => void;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  const [dragging, setDragging] = useState(false);

  const adjustHeight = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 192)}px`;
  }, []);

  const uploadFiles = useCallback(async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (!list.length) return;
    const locals: PendingAttachment[] = list.map((f) => ({
      localId: makeLocalId(),
      uploading: true,
    }));
    setAttachments((prev) => [...prev, ...locals]);

    await Promise.all(
      list.map(async (file, i) => {
        const localId = locals[i].localId;
        try {
          const form = new FormData();
          form.append("file", file);
          const res = await fetch("/api/files/upload", {
            method: "POST",
            headers: authHeaders(),
            body: form,
          });
          const data = (await res.json().catch(() => null)) as
            | { attachment?: AttachmentRef; error?: string }
            | null;
          if (!res.ok || !data?.attachment) {
            throw new Error(data?.error || `Upload failed (HTTP ${res.status})`);
          }
          setAttachments((prev) =>
            prev.map((a) =>
              a.localId === localId ? { ...a, uploading: false, attachment: data.attachment } : a,
            ),
          );
        } catch (err) {
          toast.error(
            err instanceof Error ? err.message : `Could not upload ${file.name}`,
          );
          setAttachments((prev) => prev.filter((a) => a.localId !== localId));
        }
      }),
    );
  }, []);

  const removeAttachment = (localId: string) => {
    setAttachments((prev) => prev.filter((a) => a.localId !== localId));
  };

  const anyUploading = attachments.some((a) => a.uploading);
  const readyAttachments = attachments
    .map((a) => a.attachment)
    .filter((a): a is AttachmentRef => !!a);
  const canSend = (draft.trim().length > 0 || readyAttachments.length > 0) && !anyUploading;

  const doSend = useCallback(() => {
    if (!canSend || isStreaming) return;
    onSend(
      draft.trim(),
      readyAttachments.map((a) => a.fileId),
      readyAttachments,
    );
    onDraftChange("");
    setAttachments([]);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.style.height = "auto";
        el.focus();
      }
    });
  }, [canSend, isStreaming, onSend, draft, readyAttachments, onDraftChange]);

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      doSend();
    }
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.clipboardData?.files ?? []);
    if (files.length > 0) {
      e.preventDefault();
      void uploadFiles(files);
    }
  };

  return (
    <div className="shrink-0 px-3 pb-3 sm:px-6 sm:pb-4">
      <div className="mx-auto w-full max-w-3xl">
        <div
          className={cn(
            "relative rounded-2xl border bg-card shadow-sm transition-colors",
            dragging && "border-primary bg-primary/5",
          )}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            if (e.dataTransfer.files?.length) void uploadFiles(e.dataTransfer.files);
          }}
        >
          {dragging && (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-2xl border-2 border-dashed border-primary bg-background/80 text-sm font-medium text-primary">
              Drop files to attach
            </div>
          )}

          {/* attachment chips */}
          <AnimatePresence>
            {attachments.length > 0 && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                className="flex flex-wrap gap-2 px-3 pt-3"
              >
                {attachments.map((a) => {
                  const att = a.attachment;
                  return (
                    <span
                      key={a.localId}
                      className="group relative flex h-14 items-center gap-2 rounded-lg border bg-muted pl-2 pr-7"
                    >
                      {att?.kind === "image" ? (
                        <img
                          src={`/api/files/${att.fileId}/raw`}
                          alt={att.name}
                          className="size-11 rounded-md object-cover"
                        />
                      ) : att?.kind === "zip" ? (
                        <span className="flex size-11 items-center justify-center rounded-md bg-background">
                          <Archive className="size-5 text-muted-foreground" aria-hidden />
                        </span>
                      ) : (
                        <span className="flex size-11 items-center justify-center rounded-md bg-background">
                          <FileText className="size-5 text-muted-foreground" aria-hidden />
                        </span>
                      )}
                      <span className="flex min-w-0 flex-col">
                        <span className="max-w-32 truncate text-xs font-medium">
                          {att?.name ?? "Uploading…"}
                        </span>
                        {a.uploading ? (
                          <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                            <Loader2 className="size-3 animate-spin" aria-hidden />
                            uploading
                          </span>
                        ) : att?.kind === "zip" && att.entries ? (
                          <span className="text-[11px] text-muted-foreground">
                            {att.entries.length} entries
                          </span>
                        ) : (
                          <span className="text-[11px] text-muted-foreground">attached</span>
                        )}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeAttachment(a.localId)}
                        className="absolute right-1 top-1 flex size-5 items-center justify-center rounded-full bg-background/80 text-muted-foreground transition-colors hover:text-foreground"
                        aria-label={`Remove ${att?.name ?? "attachment"}`}
                      >
                        <X className="size-3" aria-hidden />
                      </button>
                    </span>
                  );
                })}
              </motion.div>
            )}
          </AnimatePresence>

          {/* composer row */}
          <div className="flex items-end gap-1.5 p-2">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) void uploadFiles(e.target.files);
                e.target.value = "";
              }}
              aria-hidden
              tabIndex={-1}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-11 shrink-0 text-muted-foreground hover:text-foreground"
              onClick={() => fileInputRef.current?.click()}
              disabled={isStreaming}
              aria-label="Attach files"
            >
              <Paperclip className="size-5" aria-hidden />
            </Button>

            <textarea
              ref={textareaRef}
              value={draft}
              onChange={(e) => {
                onDraftChange(e.target.value);
                adjustHeight();
              }}
              onKeyDown={onKeyDown}
              onPaste={onPaste}
              rows={1}
              placeholder="Message Frek Ai…"
              aria-label="Message Frek Ai"
              className="max-h-48 min-h-11 flex-1 resize-none bg-transparent px-1.5 py-2.5 text-[15px] leading-relaxed placeholder:text-muted-foreground focus-visible:outline-none"
            />

            {isStreaming ? (
              <Button
                type="button"
                size="icon"
                className="size-11 shrink-0"
                onClick={onStop}
                aria-label="Stop generating"
              >
                <Square className="size-4 fill-current" aria-hidden />
              </Button>
            ) : (
              <Button
                type="button"
                size="icon"
                className="size-11 shrink-0"
                onClick={doSend}
                disabled={!canSend}
                aria-label="Send message"
              >
                {anyUploading ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <SendHorizontal className="size-4" aria-hidden />
                )}
              </Button>
            )}
          </div>
        </div>

        <p className="mt-2 text-center text-[11px] text-muted-foreground">
          Frek Ai can browse the web, run code and install packages in its
          sandbox. Made by Chauhan Muzammil.
        </p>
      </div>
    </div>
  );
}

export default ChatInput;

"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Archive,
  ArrowUp,
  BrainCircuit,
  Check,
  ChevronsUpDown,
  FileText,
  Film,
  FolderOpen,
  Globe,
  ImageIcon,
  Loader2,
  Mic,
  MonitorDown,
  Plug,
  Plus,
  Square,
  Terminal,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { toast } from "sonner";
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
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { authHeaders } from "@/lib/auth-token";
import { BUILTIN_MODELS, MODEL_LABELS, NVIDIA_MODELS, PROVIDER_LABELS, PROVIDER_MODELS } from "@/lib/models";
import {
  AUTO_SPEAK_KEY,
  initVoiceSpeak,
  isAutoSpeakEnabled,
  stopSpeaking,
} from "@/components/agent/voice-speak";
import { useSettingsStore, useUiStore } from "@/lib/store";
import type { AttachmentRef, CustomProvider } from "@/lib/types";
import { GlowRing, springSnappy } from "@/lib/motion";
import { EngineStatus } from "@/components/agent/EngineStatus";

// Motion-enhanced shadcn Button: renders the same <Button> (all props,
// handlers, disabled logic and aria attributes unchanged) while adding
// framer-motion gesture props (whileHover / whileTap / animate).
const MotionButton = motion.create(Button);

interface PendingAttachment {
  localId: string;
  uploading: boolean;
  attachment?: AttachmentRef;
}

function makeLocalId(): string {
  return `pending-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

// ---------------------------------------------------------------------------
// Model chip ("GLM-4.6 Max ▾" inside the composer) — real SDK models + Deep
// Think mode toggle + bring-your-own-key models from Settings.
// ---------------------------------------------------------------------------

export function ModelPicker({ compact = false }: { compact?: boolean }) {
  const settings = useSettingsStore((s) => s.settings);
  const setSettings = useSettingsStore((s) => s.setSettings);
  const customProviders = useSettingsStore((s) => s.customProviders);
  const deepThink = settings.deepThink ?? true;

  // Models from a BYOK provider configured in Settings (OpenAI, Claude, etc.).
  const byokProvider = settings.provider !== "zai" ? settings.provider : null;
  const byokModels = byokProvider ? (PROVIDER_MODELS[byokProvider] ?? []) : [];
  const activeLabel =
    MODEL_LABELS[settings.model] ??
    (settings.model ? settings.model.replace(/^(z-ai|openai|anthropic|deepseek)\//, "") : "GLM-4.6");

  const pick = (model: string) => setSettings({ model });
  const pickNvidia = (model: string) => setSettings({ provider: "nvidia", model });
  const pickCustom = (p: CustomProvider, model: string) =>
    setSettings({ provider: "custom", baseUrl: p.baseUrl, apiKey: p.apiKey, model });
  const activeCustom = customProviders.find(
    (p) => settings.provider === "custom" && p.baseUrl === settings.baseUrl,
  );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className={cn(
            "h-9 gap-1.5 rounded-xl px-2 text-muted-foreground hover:bg-accent hover:text-foreground",
            compact && "h-8 px-2",
          )}
          aria-label="Switch model"
        >
          <span className="truncate text-[14px] font-medium text-foreground">{activeLabel}</span>
          {deepThink && <span className="text-[13px] text-muted-foreground">Max</span>}
          <ChevronsUpDown className="size-3.5 shrink-0 opacity-60" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80">
        <DropdownMenuLabel className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          Model — included, no key
        </DropdownMenuLabel>
        <div className="px-2 pb-1.5">
          <EngineStatus compact />
        </div>
        <div className="oc-scroll max-h-72 overflow-y-auto">
          {BUILTIN_MODELS.map((m) => {
            const active = (settings.model || "glm-4.6") === m.id;
            return (
              <DropdownMenuItem
                key={m.id}
                onClick={() => pick(m.id)}
                className="justify-between gap-2"
              >
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="flex items-center gap-1.5 text-sm font-medium">
                    {m.label}
                    {m.badges.map((b) => (
                      <span
                        key={b}
                        className="rounded-full border border-primary/30 bg-primary/10 px-1.5 py-px text-[9px] font-semibold uppercase tracking-wide text-primary"
                      >
                        {b}
                      </span>
                    ))}
                  </span>
                  <span className="text-[11px] leading-snug text-muted-foreground">
                    {m.blurb}
                  </span>
                </span>
                {active && <Check className="size-4 shrink-0 text-primary" aria-hidden />}
              </DropdownMenuItem>
            );
          })}
        </div>

        {settings.provider !== "nvidia" && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              NVIDIA NIM — included, no key
            </DropdownMenuLabel>
            <div className="oc-scroll max-h-56 overflow-y-auto">
              {NVIDIA_MODELS.map((m) => {
                const active = settings.model === m.id;
                return (
                  <DropdownMenuItem
                    key={m.id}
                    onClick={() => pickNvidia(m.id)}
                    className="justify-between gap-2"
                  >
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="flex items-center gap-1.5 text-sm font-medium">
                        {m.label}
                        {m.badges.map((b) => (
                          <span
                            key={b}
                            className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-px text-[9px] font-semibold uppercase tracking-wide text-emerald-500"
                          >
                            {b}
                          </span>
                        ))}
                      </span>
                      <span className="text-[11px] leading-snug text-muted-foreground">
                        {m.blurb}
                      </span>
                    </span>
                    {active && <Check className="size-4 shrink-0 text-primary" aria-hidden />}
                  </DropdownMenuItem>
                );
              })}
            </div>
          </>
        )}

        {byokModels.length > 0 && byokProvider && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              {byokProvider === "nvidia"
                ? "NVIDIA NIM — included, no key"
                : `${PROVIDER_LABELS[byokProvider]} — your key`}
            </DropdownMenuLabel>
            {byokModels.map((id) => {
              const active = settings.model === id;
              return (
                <DropdownMenuItem
                  key={id}
                  onClick={() => pick(id)}
                  className="justify-between gap-2"
                >
                  <span className="truncate text-sm font-medium">
                    {MODEL_LABELS[id] ?? id}
                  </span>
                  {active && <Check className="size-4 shrink-0 text-primary" aria-hidden />}
                </DropdownMenuItem>
              );
            })}
          </>
        )}

        {customProviders.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              Your providers
            </DropdownMenuLabel>
            {customProviders.map((p) => (
              <div key={p.id}>
                <p className="px-2 pt-1.5 text-[11px] font-semibold text-foreground/80">
                  {p.label}
                </p>
                {p.models.map((id) => {
                  const active = activeCustom?.id === p.id && settings.model === id;
                  return (
                    <DropdownMenuItem
                      key={`${p.id}-${id}`}
                      onClick={() => pickCustom(p, id)}
                      className="justify-between gap-2"
                    >
                      <span className="truncate text-sm font-medium">{id}</span>
                      {active && <Check className="size-4 shrink-0 text-primary" aria-hidden />}
                    </DropdownMenuItem>
                  );
                })}
              </div>
            ))}
          </>
        )}

        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={() => setSettings({ deepThink: !deepThink })}
          className="justify-between gap-2"
        >
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="flex items-center gap-1.5 text-sm font-medium">
              <BrainCircuit className="size-4 shrink-0 text-primary" aria-hidden />
              Deep Think {deepThink ? "(on)" : "(off)"}
            </span>
            <span className="text-[11px] leading-snug text-muted-foreground">
              Streams its full Thought Process, reasons before every step, self-heals
              errors and verifies its work.
            </span>
          </span>
          {deepThink && <Check className="size-4 shrink-0 text-primary" aria-hidden />}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-[11px] font-normal leading-snug text-muted-foreground">
          Model freedom: GLM + NVIDIA NIM included by default — add an OpenAI,
          Anthropic, OpenRouter, Groq or DeepSeek key in Settings, or connect your
          own provider (any OpenAI-compatible URL) under Settings → Your providers.
        </DropdownMenuLabel>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ---------------------------------------------------------------------------
// Plugins popover — the agent's MCP-style toolbelt
// ---------------------------------------------------------------------------

const PLUGINS: { icon: typeof Globe; name: string; desc: string }[] = [
  { icon: Globe, name: "Web Search", desc: "Live research with 2026 recency filters" },
  { icon: FileText, name: "Page Reader", desc: "Reads any web page in full" },
  { icon: Terminal, name: "Code Sandbox", desc: "JavaScript + Python + persistent files" },
  { icon: Archive, name: "Package Installer", desc: "npm and pip installs" },
  { icon: Plug, name: "Shell & SDKs", desc: "git, curl, toolchains — 10 min runs" },
  { icon: ImageIcon, name: "Image Generation", desc: "AI art saved into the workspace" },
  { icon: MonitorDown, name: "App Packaging", desc: "Windows .exe builds, APK pipelines" },
  { icon: FolderOpen, name: "Files & ZIP", desc: "Real project files, ZIP export (Pro)" },
];

function PluginsButton() {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-8 gap-1.5 rounded-full px-2.5 text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
          aria-label="Agent plugins and tools"
        >
          <Plug className="size-4" aria-hidden />
          Plugins
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-2">
        <p className="px-2 pb-1.5 pt-1 text-xs font-medium text-muted-foreground">
          Built-in tools — Android Agent uses these automatically
        </p>
        <div className="grid gap-0.5">
          {PLUGINS.map((p) => {
            const Icon = p.icon;
            return (
              <div key={p.name} className="flex items-start gap-2.5 rounded-lg px-2 py-1.5 hover:bg-accent/60">
                <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                  <Icon className="size-3.5" aria-hidden />
                </span>
                <span className="min-w-0">
                  <span className="block text-[13px] font-medium leading-tight">{p.name}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">{p.desc}</span>
                </span>
              </div>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

// ---------------------------------------------------------------------------
// Voice input (Jarvis mode) — MediaRecorder + /api/voice/transcribe
// ---------------------------------------------------------------------------

const MIN_RECORD_MS = 400;
const SILENCE_STOP_MS = 1200;
const NO_SPEECH_TIMEOUT_MS = 6000;
const RMS_THRESHOLD = 12;

function pickMimeType(): string {
  if (typeof MediaRecorder === "undefined") return "";
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
      /* keep looking */
    }
  }
  return "";
}

function useVoiceInput(draft: string, onDraftChange: (value: string) => void) {
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const rafRef = useRef<number | null>(null);
  const startedAtRef = useRef(0);
  const mimeRef = useRef("");
  const spokeRef = useRef(false);
  const stopScheduledRef = useRef(false);
  const draftRef = useRef(draft);
  const onDraftChangeRef = useRef(onDraftChange);

  useEffect(() => {
    draftRef.current = draft;
    onDraftChangeRef.current = onDraftChange;
  }, [draft, onDraftChange]);

  const releaseMic = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    const ctx = audioCtxRef.current;
    audioCtxRef.current = null;
    if (ctx) void ctx.close().catch(() => undefined);
  }, []);

  const finalize = useCallback(async () => {
    releaseMic();
    recorderRef.current = null;
    const chunks = chunksRef.current;
    chunksRef.current = [];
    spokeRef.current = false;
    if (!chunks.length) return;
    const blob = new Blob(chunks, { type: mimeRef.current || "audio/webm" });
    if (blob.size === 0) return;

    setTranscribing(true);
    try {
      const form = new FormData();
      form.append("audio", blob, "speech.webm");
      const res = await fetch("/api/voice/transcribe", {
        method: "POST",
        headers: authHeaders(),
        body: form,
      });
      const data = (await res.json().catch(() => null)) as
        | { text?: string; error?: string }
        | null;
      if (!res.ok) {
        throw new Error(
          data?.error || `Transcription failed (HTTP ${res.status})`,
        );
      }
      const text = (data?.text ?? "").trim();
      if (!text) {
        toast("Nothing heard — try speaking a bit louder.");
        return;
      }
      const existing = draftRef.current.trim();
      onDraftChangeRef.current(existing ? `${existing} ${text}` : text);
      toast("Voice captured");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Could not transcribe audio",
      );
    } finally {
      setTranscribing(false);
    }
  }, [releaseMic]);

  const stopRecording = useCallback(() => {
    if (stopScheduledRef.current) return;
    const elapsed = Date.now() - startedAtRef.current;
    const finish = () => {
      stopScheduledRef.current = false;
      setRecording(false);
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        recorder.stop(); // onstop -> finalize
      } else {
        releaseMic();
        recorderRef.current = null;
      }
    };
    // Keep every recording at least MIN_RECORD_MS long.
    if (elapsed < MIN_RECORD_MS) {
      stopScheduledRef.current = true;
      window.setTimeout(finish, MIN_RECORD_MS - elapsed);
    } else {
      finish();
    }
  }, [releaseMic]);

  const startSilenceWatcher = useCallback(
    (stream: MediaStream) => {
      try {
        const Ctor =
          window.AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (!Ctor) return;
        const ctx = new Ctor();
        audioCtxRef.current = ctx;
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        ctx.createMediaStreamSource(stream).connect(analyser);
        const bins = new Uint8Array(analyser.frequencyBinCount);
        const started = Date.now();
        let lastVoice = 0;

        const tick = () => {
          const recorder = recorderRef.current;
          if (!recorder || recorder.state === "inactive") return;
          analyser.getByteFrequencyData(bins);
          let sum = 0;
          for (let i = 0; i < bins.length; i += 1) sum += bins[i] * bins[i];
          const rms = Math.sqrt(sum / bins.length);
          const now = Date.now();
          if (rms > RMS_THRESHOLD) {
            spokeRef.current = true;
            lastVoice = now;
          }
          if (now - started > MIN_RECORD_MS) {
            if (spokeRef.current && lastVoice && now - lastVoice > SILENCE_STOP_MS) {
              stopRecording();
              return;
            }
            if (!spokeRef.current && now - started > NO_SPEECH_TIMEOUT_MS) {
              stopRecording();
              return;
            }
          }
          rafRef.current = requestAnimationFrame(tick);
        };
        rafRef.current = requestAnimationFrame(tick);
      } catch {
        /* analyser unavailable — manual stop still works */
      }
    },
    [stopRecording],
  );

  const startRecording = useCallback(async () => {
    if (
      typeof MediaRecorder === "undefined" ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      toast.error("Voice input is not supported in this browser.");
      return;
    }
    if (recorderRef.current) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mimeType = pickMimeType();
      mimeRef.current = mimeType;
      chunksRef.current = [];
      spokeRef.current = false;
      stopScheduledRef.current = false;
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        void finalize();
      };
      recorder.start();
      recorderRef.current = recorder;
      startedAtRef.current = Date.now();
      setRecording(true);
      startSilenceWatcher(stream);
    } catch {
      releaseMic();
      toast.error("Microphone access denied — check browser permissions.");
    }
  }, [finalize, releaseMic, startSilenceWatcher]);

  // Release the mic and cancel playback when the composer unmounts.
  useEffect(() => {
    return () => {
      const rec = recorderRef.current;
      if (rec) {
        rec.onstop = null;
        if (rec.state !== "inactive") rec.stop();
      }
      recorderRef.current = null;
      chunksRef.current = [];
      releaseMic();
      stopSpeaking();
    };
  }, [releaseMic]);

  return { recording, transcribing, startRecording, stopRecording };
}

// ---------------------------------------------------------------------------
// The composer
// ---------------------------------------------------------------------------

export function ChatInput({
  draft,
  onDraftChange,
  isStreaming,
  onSend,
  onStop,
  variant = "chat",
}: {
  draft: string;
  onDraftChange: (value: string) => void;
  isStreaming: boolean;
  onSend: (text: string, attachmentIds: string[], attachments: AttachmentRef[]) => void;
  onStop: () => void;
  variant?: "home" | "chat";
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  const [dragging, setDragging] = useState(false);
  const { recording, transcribing, startRecording, stopRecording } =
    useVoiceInput(draft, onDraftChange);

  const [autoSpeak, setAutoSpeak] = useState(false);
  useEffect(() => {
    initVoiceSpeak();
    setAutoSpeak(isAutoSpeakEnabled());
  }, []);

  const toggleAutoSpeak = () => {
    const next = !autoSpeak;
    setAutoSpeak(next);
    try {
      window.localStorage.setItem(AUTO_SPEAK_KEY, next ? "1" : "0");
    } catch {
      /* storage unavailable */
    }
    if (!next) stopSpeaking();
    toast(next ? "Android Agent will speak replies aloud" : "Voice replies muted");
  };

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
    <div className={cn("w-full", variant === "chat" && "shrink-0 px-3 pb-3 sm:px-6 sm:pb-4")}>
      <div className="mx-auto w-full max-w-3xl">
        <GlowRing active={isStreaming} className="rounded-3xl">
        <div
          className={cn(
            "glow-composer group relative rounded-3xl border bg-card transition-colors",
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
          {/* focus glow — pulses in whenever the composer is focused */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 rounded-3xl oc-glow-overlay oc-glow-border opacity-0 transition-opacity group-focus-within:opacity-100"
          />

          {dragging && (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-3xl border-2 border-dashed border-primary bg-background/80 text-sm font-medium text-primary">
              Drop files to attach
            </div>
          )}

          {/* top action row */}
          <div className="flex items-center gap-1 px-3 pt-2.5">
            <PluginsButton />
            <button
              type="button"
              onClick={() => toast("Projects are coming soon — for now every chat has its own workspace.")}
              className="hidden h-8 items-center gap-1.5 rounded-full px-2.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground sm:flex"
              aria-label="Choose project"
            >
              <FolderOpen className="size-4" aria-hidden />
              Choose project
            </button>
            <div className="min-w-0 flex-1" />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8 shrink-0 rounded-full text-muted-foreground hover:text-foreground"
              onClick={toggleAutoSpeak}
              aria-label={
                autoSpeak
                  ? "Mute Android Agent voice replies"
                  : "Speak Android Agent replies aloud"
              }
              aria-pressed={autoSpeak}
            >
              {autoSpeak ? (
                <Volume2 className="size-4" aria-hidden />
              ) : (
                <VolumeX className="size-4" aria-hidden />
              )}
            </Button>
          </div>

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
                      className="anim-pop group relative flex h-14 items-center gap-2 rounded-lg border bg-muted pl-2 pr-7"
                    >
                      {att?.kind === "image" ? (
                        <img
                          src={`/api/files/${att.fileId}/raw`}
                          alt={att.name}
                          className="size-11 rounded-md object-cover"
                        />
                      ) : att?.kind === "video" ? (
                        <span className="flex size-11 items-center justify-center rounded-md bg-background">
                          <Film className="size-5 text-muted-foreground" aria-hidden />
                        </span>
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

          {/* textarea */}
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
            placeholder="Send a Message"
            aria-label="Send a message"
            className="max-h-48 w-full resize-none bg-transparent px-4 pt-3 pb-1 text-[15px] leading-relaxed placeholder:text-muted-foreground/70 focus-visible:outline-none"
            onClick={adjustHeight}
          />

          {/* bottom action row */}
          <div className="flex items-center gap-1 px-2.5 pb-2.5 pt-1">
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
              className="size-9 shrink-0 rounded-full text-muted-foreground hover:text-foreground"
              onClick={() => fileInputRef.current?.click()}
              disabled={isStreaming}
              aria-label="Attach files"
            >
              <Plus className="size-5" aria-hidden />
            </Button>

            <div className="min-w-0 flex-1" />

            {/* z.ai-style `</>` button — jumps straight to the live console */}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-9 shrink-0 rounded-full text-muted-foreground hover:text-foreground"
              onClick={() => {
                useUiStore.getState().setArtifactTab("console");
                useUiStore.getState().setArtifactPanelOpen(true);
              }}
              aria-label="Open live console"
            >
              <Terminal className="size-5" aria-hidden />
            </Button>

            {recording ? (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-9 shrink-0 rounded-full text-red-500 hover:bg-red-500/10 hover:text-red-400"
                onClick={stopRecording}
                aria-label="Stop voice capture"
              >
                <span className="relative flex size-4 items-center justify-center">
                  <span
                    className="absolute inline-flex size-4 animate-ping rounded-full bg-red-500/50"
                    aria-hidden
                  />
                  <Square className="relative size-3 fill-current" aria-hidden />
                </span>
              </Button>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-9 shrink-0 rounded-full text-muted-foreground hover:text-foreground"
                onClick={() => void startRecording()}
                disabled={transcribing}
                aria-label={transcribing ? "Transcribing voice" : "Speak to Android Agent"}
              >
                {transcribing ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <Mic className="size-5" aria-hidden />
                )}
              </Button>
            )}

            <ModelPicker compact />

            {isStreaming ? (
              <MotionButton
                type="button"
                size="icon"
                className="size-9 shrink-0 rounded-full bg-white text-black shadow-md hover:bg-white/90"
                onClick={onStop}
                aria-label="Stop generating"
                animate={{ scale: [1, 1.05, 1] }}
                transition={{ duration: 1.4, repeat: Infinity }}
              >
                <Square className="size-3.5 fill-current" aria-hidden />
              </MotionButton>
            ) : (
              <MotionButton
                type="button"
                size="icon"
                className="size-9 shrink-0 rounded-full bg-white text-black shadow-md hover:bg-white/90 disabled:bg-white/40 disabled:text-black/60"
                onClick={doSend}
                disabled={!canSend}
                aria-label="Send message"
                whileHover={{ scale: 1.06 }}
                whileTap={{ scale: 0.9 }}
                transition={springSnappy}
              >
                {anyUploading ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <ArrowUp className="size-4" aria-hidden />
                )}
              </MotionButton>
            )}
          </div>
        </div>
        </GlowRing>

        <p className="mt-2 text-center text-[11px] text-muted-foreground">
          Android Agent plans, researches the live web, visits and reads sites, runs
          commands in its VM and builds APK · EXE · JAR — then hosts the result.
        </p>
      </div>
    </div>
  );
}

export default ChatInput;

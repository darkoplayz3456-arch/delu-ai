"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
} from "react";
import { AnimatePresence, motion, type HTMLMotionProps } from "framer-motion";
import {
  Archive,
  ArrowUp,
  BrainCircuit,
  Check,
  ChevronDown,
  FileText,
  Film,
  FolderOpen,
  Globe,
  ImageIcon,
  Loader2,
  Lock,
  Mic,
  MonitorDown,
  Plug,
  Plus,
  Puzzle,
  Square,
  Terminal,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { toast } from "sonner";
// NOTE: composer flyouts use DropdownMenu primitives (NOT Popover) — Radix
// Popover's popper intermittently fails to position inside this composer
// (content stuck at translate(0,-200%), i.e. off-screen) while DropdownMenu
// positions reliably in the exact same DOM. Same visuals, fixed behavior.
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { authHeaders } from "@/lib/auth-token";
import {
  ALL_MODELS,
  BUILTIN_MODELS,
  MODEL_LABELS,
  PROVIDER_BASE_URLS,
  PROVIDER_LABELS,
} from "@/lib/models";
import {
  AUTO_SPEAK_KEY,
  initVoiceSpeak,
  isAutoSpeakEnabled,
  stopSpeaking,
} from "@/components/agent/voice-speak";
import { useAuthStore, useSettingsStore, useUiStore } from "@/lib/store";
import type { AttachmentRef, CustomProvider } from "@/lib/types";
import {
  fadeIn,
  GlowRing,
  springPop,
  springSnappy,
  staggerContainer,
  staggerItem,
  touchPress,
  useIsTouchLike,
  usePressGestures,
} from "@/lib/motion";
import { EngineStatus } from "@/components/agent/EngineStatus";

// ---------------------------------------------------------------------------
// Shared palette (app design language) — kept as tiny constants so every pill
// and row stays consistent without sprinkling raw hex strings everywhere.
// ---------------------------------------------------------------------------

const TEXT = "text-[var(--foreground)]";
const TEXT_SECONDARY = "text-[var(--muted-foreground)]";
const TEXT_MUTED = "text-[var(--faint)]";
const SURFACE_ELEVATED = "bg-[var(--accent)]";
const BORDER_SUBTLE = "border-[var(--border)]";
const HOVER_SURFACE = "hover:bg-[var(--accent)]";

/** Motion-enhanced native button with framer-motion gesture props. */
const MotionButton = motion.create("button");

interface PendingAttachment {
  localId: string;
  uploading: boolean;
  attachment?: AttachmentRef;
}

function makeLocalId(): string {
  return `pending-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

// ---------------------------------------------------------------------------
// Model pill ("K K Cloud Model ▾") — K K Cloud built-ins (keyless) +
// the user's own connected custom providers. No key-required sections.
// ---------------------------------------------------------------------------

function Badge({ children }: { children: string }) {
  return (
    <span
      className={cn(
        "shrink-0 rounded-full bg-[var(--border)] px-1.5 py-px text-[10px] font-medium leading-4",
        TEXT_SECONDARY,
      )}
    >
      {children}
    </span>
  );
}

function ModelRow({
  active,
  label,
  blurb,
  badges,
  dimmed,
  locked,
  lockHint,
  onSelect,
}: {
  active: boolean;
  label: string;
  blurb?: string;
  badges?: string[];
  dimmed?: boolean;
  locked?: boolean;
  lockHint?: string;
  onSelect: () => void;
}) {
  return (
    <DropdownMenuItem
      onClick={onSelect}
      className={cn(
        "gap-2.5 rounded-xl px-2 py-2 outline-none transition-colors focus:bg-[var(--accent)] focus:text-[var(--foreground)]",
        (dimmed || locked) && "opacity-60",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "mt-1.5 size-2 shrink-0 rounded-full",
          active ? "bg-[var(--brand)]" : "bg-[var(--ring)]",
        )}
      />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
          <span className={cn("truncate text-[13px] font-medium", TEXT)}>{label}</span>
          {(badges ?? []).map((b) => (
            <Badge key={b}>{b}</Badge>
          ))}
        </span>
        {blurb && (
          <span className={cn("truncate text-[11px] leading-snug", TEXT_MUTED)}>
            {blurb}
          </span>
        )}
      </span>
      {locked ? (
        <span
          className="flex shrink-0 items-center gap-1 rounded-full border border-amber-400/30 bg-amber-400/10 px-1.5 py-px text-[10px] font-semibold text-amber-300"
          aria-label={`${lockHint ?? "Pro"} plan required`}
        >
          <Lock className="size-3" aria-hidden />
          {lockHint ?? "Pro"}
        </span>
      ) : (
        active && <Check className="size-4 shrink-0 text-[var(--foreground)]" aria-hidden />
      )}
    </DropdownMenuItem>
  );
}

function SectionHeader({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="flex items-center justify-between gap-2 px-2 pb-1 pt-2">
      <span className={cn("text-[11px] font-semibold uppercase tracking-wide", TEXT_MUTED)}>
        {title}
      </span>
      {hint && <span className={cn("text-[10px]", TEXT_MUTED)}>{hint}</span>}
    </div>
  );
}

export function ModelPicker({ compact = false }: { compact?: boolean }) {
  const settings = useSettingsStore((s) => s.settings);
  const setSettings = useSettingsStore((s) => s.setSettings);
  const customProviders = useSettingsStore((s) => s.customProviders);
  const deepThink = settings.deepThink ?? true;
  // Animation-only UI state: drives the model-picker chevron rotation.
  const [menuOpen, setMenuOpen] = useState(false);

  const activeInfo = ALL_MODELS.find((m) => m.id === settings.model);
  const activeLabel =
    MODEL_LABELS[settings.model] ??
    (settings.model ? settings.model.split("/").pop() || settings.model : "Nemotron");
  const isBuiltIn = settings.provider === "nvidia";

  const pickBuiltIn = (model: string) =>
    setSettings({ provider: "nvidia", model, baseUrl: PROVIDER_BASE_URLS.nvidia });
  const pickCustom = (p: CustomProvider, model: string) =>
    setSettings({ provider: "custom", baseUrl: p.baseUrl, apiKey: p.apiKey, model });
  const activeCustom = customProviders.find(
    (p) => settings.provider === "custom" && p.baseUrl === settings.baseUrl,
  );

  const press = usePressGestures();

  return (
    <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
      <DropdownMenuTrigger asChild>
        <MotionButton
          type="button"
          {...press({ scale: 1.03 }, { scale: 0.97 })}
          className={cn(
            "relative flex h-9 max-w-[240px] items-center gap-2 rounded-full px-2.5 outline-none transition-colors sm:h-8",
            HOVER_SURFACE,
            "focus-visible:bg-[var(--accent)]",
            // Expand the 36px tap target to ~44px without changing visuals.
            "after:absolute after:-inset-y-1.5 after:-inset-x-1 after:content-['']",
            touchPress,
          )}
          aria-label="Switch model"
        >
          <span
            aria-hidden
            className={cn(
              "size-2 shrink-0 rounded-full",
              isBuiltIn ? "bg-[var(--brand)]" : "bg-[var(--muted-foreground)]",
            )}
          >
          </span>
          <span className={cn("truncate text-[13px] font-medium", TEXT)}>{activeLabel}</span>
          {isBuiltIn && activeInfo && (
            <span
              className={cn(
                "shrink-0 rounded-full bg-[var(--border)] px-2 text-[11px] font-medium leading-5",
                TEXT_SECONDARY,
              )}
            >
              NVIDIA
            </span>
          )}
          <motion.span
            aria-hidden
            className="inline-flex shrink-0"
            animate={{ rotate: menuOpen ? 180 : 0 }}
            transition={springSnappy}
          >
            <ChevronDown className={cn("size-3.5 shrink-0", TEXT_MUTED)} aria-hidden />
          </motion.span>
        </MotionButton>
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align="start"
        side="top"
        sideOffset={10}
        className={cn(
          "w-[min(380px,calc(100vw-2rem))] rounded-2xl border p-1.5 shadow-[0_16px_48px_-12px_rgba(0,0,0,0.7)]",
          BORDER_SUBTLE,
          SURFACE_ELEVATED,
        )}
      >
        {/* Live engine status — self-animated, portal-safe */}
        <div className="px-1.5 pb-1.5 pt-1">
          <EngineStatus />
        </div>

        <div className="oc-scroll max-h-80 overflow-y-auto">
          {/* NVIDIA — the one and only fleet */}
          <SectionHeader title={PROVIDER_LABELS.nvidia} hint="Nemotron fleet · no key needed" />
          {BUILTIN_MODELS.map((m) => (
            <ModelRow
              key={m.id}
              active={isBuiltIn && (settings.model || "") === m.id}
              label={m.label}
              blurb={m.blurb}
              badges={m.badges}
              onSelect={() => pickBuiltIn(m.id)}
            />
          ))}

          {/* Custom providers the user connected themselves (already saved —
              no picker section for adding new ones here) */}
          {customProviders.length > 0 && (
            <div>
              <DropdownMenuSeparator className="bg-[var(--border)]" />
              <SectionHeader title="Your providers" />
              {customProviders.map((p) => (
                <div key={p.id}>
                  <p className={cn("px-2 pb-0.5 pt-1.5 text-[11px] font-semibold", TEXT_SECONDARY)}>
                    {p.label}
                  </p>
                  {p.models.map((id) => (
                    <ModelRow
                      key={`${p.id}-${id}`}
                      active={activeCustom?.id === p.id && settings.model === id}
                      label={id}
                      onSelect={() => pickCustom(p, id)}
                    />
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Deep Think quick toggle — always visible under the list */}
        <DropdownMenuSeparator className="bg-[var(--border)]" />
        <DropdownMenuItem
          onClick={() => setSettings({ deepThink: !deepThink })}
          className="gap-2.5 rounded-xl px-2 py-2 focus:bg-[var(--accent)] focus:text-[var(--foreground)]"
        >
          <BrainCircuit className={cn("size-4 shrink-0", TEXT_SECONDARY)} aria-hidden />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className={cn("text-[13px] font-medium", TEXT)}>Thinking</span>
            <span className={cn("truncate text-[11px] leading-snug", TEXT_MUTED)}>
              Streams its reasoning, plans every step and verifies its work
            </span>
          </span>
          <span
            className={cn(
              "shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold",
              deepThink ? "bg-[var(--foreground)] text-black" : cn("bg-[var(--border)]", TEXT_SECONDARY),
            )}
          >
            {deepThink ? "On" : "Off"}
          </span>
        </DropdownMenuItem>
        <p className={cn("px-2 pb-1 pt-1.5 text-[11px] leading-snug", TEXT_MUTED)}>
          The NVIDIA fleet is free and needs no key — switch mid-chat anytime,
          your conversation stays right where it is.
        </p>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ---------------------------------------------------------------------------
// Thinking chip — Master's one-tap reasoning on/off, always visible
// ---------------------------------------------------------------------------

function ThinkingChip() {
  const settings = useSettingsStore((s) => s.settings);
  const setSettings = useSettingsStore((s) => s.setSettings);
  const on = settings.deepThink ?? true;
  const press = usePressGestures();

  return (
    <MotionButton
      type="button"
      {...press({ scale: 1.03 }, { scale: 0.97 })}
      onClick={() => {
        setSettings({ deepThink: !on });
        toast(on ? "Thinking on — it plans deeply and verifies its work" : "Thinking off — fastest, no reasoning pass");
      }}
      className={cn(
        "relative flex h-9 max-w-[132px] shrink-0 items-center gap-1.5 rounded-full px-2.5 outline-none transition-colors sm:h-8",
        HOVER_SURFACE,
        "focus-visible:bg-[var(--accent)]",
        "after:absolute after:-inset-y-1.5 after:-inset-x-1 after:content-['']",
        touchPress,
      )}
      aria-label={on ? "Turn thinking off" : "Turn thinking on"}
      aria-pressed={on}
    >
      <BrainCircuit className={cn("size-3.5 shrink-0", on ? TEXT : TEXT_MUTED)} aria-hidden />
      <span className={cn("truncate text-[12px] font-medium", on ? TEXT : TEXT_MUTED)}>Thinking</span>
      <span
        className={cn(
          "shrink-0 rounded-full px-1.5 text-[10px] font-semibold leading-4",
          on ? "bg-[var(--foreground)] text-black" : cn("bg-[var(--border)]", TEXT_SECONDARY),
        )}
      >
        {on ? "On" : "Off"}
      </span>
    </MotionButton>
  );
}

// ---------------------------------------------------------------------------
// Plugins popover — the builder's built-in toolbelt (all keyless)
// ---------------------------------------------------------------------------

const PLUGINS: { icon: typeof Globe; name: string; desc: string }[] = [
  { icon: Globe, name: "Web Search", desc: "Live research with recency filters" },
  { icon: FileText, name: "Page Reader", desc: "Reads any web page in full" },
  { icon: Terminal, name: "Code Sandbox", desc: "JavaScript + Python + persistent files" },
  { icon: Archive, name: "Package Installer", desc: "npm and pip installs" },
  { icon: Plug, name: "Shell & toolchains", desc: "git, curl, compilers — 10 min runs" },
  { icon: ImageIcon, name: "3D & Hardware Suite", desc: "Blender, Godot, Verilog, SPICE, Arduino" },
  { icon: MonitorDown, name: "Media Engineering", desc: "ffmpeg video/audio, images, PDFs, OCR" },
  { icon: FolderOpen, name: "Files & ZIP", desc: "Real project files, ZIP export" },
];

function ComposerPill({
  children,
  ariaLabel,
  ...props
}: {
  children: React.ReactNode;
  ariaLabel: string;
} & HTMLMotionProps<"button">) {
  // Spreads ALL motion-button props (incl. ref via React 19) so Radix Trigger
  // asChild can bind the anchor correctly — dropping props broke positioning.
  // HTMLMotionProps (not ComponentProps<"button">) avoids the React 19
  // onAnimationStart type conflict with framer-motion.
  // Gestures are touch-aware: phones get cheap CSS press feedback instead of
  // JS-driven scale transforms (paint thrash while scrolling).
  const press = usePressGestures();
  return (
    <MotionButton
      type="button"
      {...press({ scale: 1.03 }, { scale: 0.95 })}
      className={cn(
        "relative flex h-9 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[13px] transition-colors outline-none sm:h-8",
        TEXT_SECONDARY,
        HOVER_SURFACE,
        "hover:text-[var(--foreground)] focus-visible:bg-[var(--accent)]",
        // Hit-area boost so the pill is comfortably thumb-sized on mobile.
        "after:absolute after:-inset-y-1.5 after:-inset-x-1 after:content-['']",
        touchPress,
      )}
      aria-label={ariaLabel}
      {...props}
    >
      {children}
    </MotionButton>
  );
}

function PluginsButton() {
  const [open, setOpen] = useState(false);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <ComposerPill ariaLabel="Built-in tools and plugins">
          <Puzzle className="size-4" aria-hidden />
          {/* Icon-only on phones — keeps the action row inside 360px. */}
          <span className="hidden sm:inline">Plugins</span>
        </ComposerPill>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="top"
        sideOffset={10}
        className={cn("w-[min(20rem,calc(100vw-2rem))] rounded-2xl border p-2 shadow-[0_16px_48px_-12px_rgba(0,0,0,0.7)]", BORDER_SUBTLE, SURFACE_ELEVATED)}
      >
        <p className={cn("px-2 pb-1.5 pt-1 text-xs font-medium", TEXT_SECONDARY)}>
          Built-in tools — K K Cloud uses these automatically
        </p>
        <motion.div
          className="grid gap-0.5"
          initial="hidden"
          animate="show"
          variants={staggerContainer(0.03, 0.02)}
        >
          {PLUGINS.map((p) => {
            const Icon = p.icon;
            return (
              <motion.div
                key={p.name}
                variants={fadeIn}
                className="flex items-start gap-2.5 rounded-xl px-2 py-1.5 transition-colors hover:bg-[var(--accent)]"
              >
                <span
                  className={cn(
                    "mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md bg-[var(--border)]",
                    TEXT_SECONDARY,
                  )}
                >
                  <Icon className="size-3.5" aria-hidden />
                </span>
                <span className="min-w-0">
                  <span className={cn("block text-[13px] font-medium leading-tight", TEXT)}>
                    {p.name}
                  </span>
                  <span className={cn("block truncate text-[11px]", TEXT_MUTED)}>{p.desc}</span>
                </span>
              </motion.div>
            );
          })}
        </motion.div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ---------------------------------------------------------------------------
// Project picker — choose the project new chats land in. The selection is
// mirrored into sessionStorage ('activeProjectId') and broadcast via the
// 'project-changed' window event so the runtime can attach new conversations
// to the project (POST /api/conversations { projectId }).
// ---------------------------------------------------------------------------

interface ProjectRow {
  id: string;
  name: string;
  color: string | null;
  conversations: number;
}

const ACTIVE_PROJECT_ID_KEY = "activeProjectId";
const ACTIVE_PROJECT_NAME_KEY = "activeProjectName";

function readActiveProject(): ProjectRow | null {
  try {
    const id = window.sessionStorage.getItem(ACTIVE_PROJECT_ID_KEY);
    const name = window.sessionStorage.getItem(ACTIVE_PROJECT_NAME_KEY);
    return id && name ? { id, name, color: null, conversations: 0 } : null;
  } catch {
    return null;
  }
}

function persistActiveProject(project: ProjectRow | null) {
  try {
    if (project) {
      window.sessionStorage.setItem(ACTIVE_PROJECT_ID_KEY, project.id);
      window.sessionStorage.setItem(ACTIVE_PROJECT_NAME_KEY, project.name);
    } else {
      window.sessionStorage.removeItem(ACTIVE_PROJECT_ID_KEY);
      window.sessionStorage.removeItem(ACTIVE_PROJECT_NAME_KEY);
    }
  } catch {
    /* storage unavailable */
  }
  window.dispatchEvent(
    new CustomEvent("project-changed", {
      detail: project ? { projectId: project.id, name: project.name } : { projectId: null, name: null },
    }),
  );
}

function ProjectPickerButton() {
  const [open, setOpen] = useState(false);
  const [projects, setProjects] = useState<ProjectRow[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [selected, setSelected] = useState<ProjectRow | null>(null);

  useEffect(() => {
    setSelected(readActiveProject());
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/projects", { cache: "no-store", headers: authHeaders() });
      if (!res.ok) throw new Error(`Could not load projects (HTTP ${res.status})`);
      const data = (await res.json()) as { projects?: ProjectRow[] };
      setProjects(Array.isArray(data.projects) ? data.projects : []);
    } catch (err) {
      setProjects([]);
      toast.error(err instanceof Error ? err.message : "Could not load projects");
    } finally {
      setLoading(false);
    }
  }, []);

  const choose = (project: ProjectRow | null) => {
    setSelected(project);
    persistActiveProject(project);
    setOpen(false);
  };

  const createProject = async () => {
    const name = newName.trim();
    if (!name) {
      toast.error("Give the project a name first");
      return;
    }
    setCreating(true);
    try {
      const res = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ name }),
      });
      const data = (await res.json().catch(() => null)) as
        | { project?: { id: string; name: string }; error?: string }
        | null;
      if (!res.ok || !data?.project) {
        throw new Error(data?.error || `Could not create project (HTTP ${res.status})`);
      }
      const created: ProjectRow = { id: data.project.id, name: data.project.name, color: null, conversations: 0 };
      setProjects((prev) => (prev ? [created, ...prev] : [created]));
      setNewName("");
      choose(created);
      toast.success(`Project "${created.name}" created — new chats land here`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create project");
    } finally {
      setCreating(false);
    }
  };

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(v) => {
        setOpen(v);
        if (v) {
          setSelected(readActiveProject());
          void load();
        }
      }}
    >
      <DropdownMenuTrigger asChild>
        <ComposerPill ariaLabel="Choose project">
          <FolderOpen className="size-4" aria-hidden />
          <span className="max-w-[112px] truncate sm:max-w-[140px]">
            {selected ? selected.name : "Choose project"}
          </span>
        </ComposerPill>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="top"
        sideOffset={10}
        className={cn("w-[min(20rem,calc(100vw-2rem))] rounded-2xl border p-2 shadow-[0_16px_48px_-12px_rgba(0,0,0,0.7)]", BORDER_SUBTLE, SURFACE_ELEVATED)}
      >
        <p className={cn("px-2 pb-1.5 pt-1 text-xs font-medium", TEXT_SECONDARY)}>
          Chats in a project share its instructions and workspace
        </p>

        <div className="oc-scroll max-h-56 overflow-y-auto">
          {loading && !projects ? (
            <div className="flex items-center justify-center gap-2 py-4">
              <Loader2 className={cn("size-4 animate-spin", TEXT_MUTED)} aria-hidden />
              <span className={cn("text-xs", TEXT_MUTED)}>Loading projects…</span>
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={() => choose(null)}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-xl px-2 py-2 text-left transition-colors hover:bg-[var(--accent)]",
                  !selected ? "bg-[var(--accent)]" : "",
                )}
              >
                <span className={cn("flex size-6 shrink-0 items-center justify-center rounded-md bg-[var(--border)]", TEXT_MUTED)}>
                  <X className="size-3.5" aria-hidden />
                </span>
                <span className={cn("min-w-0 flex-1 truncate text-[13px]", TEXT)}>No project</span>
                {!selected && <Check className="size-4 shrink-0 text-[var(--foreground)]" aria-hidden />}
              </button>
              {(projects ?? []).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => choose(p)}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-xl px-2 py-2 text-left transition-colors hover:bg-[var(--accent)]",
                    selected?.id === p.id ? "bg-[var(--accent)]" : "",
                  )}
                >
                  <span
                    aria-hidden
                    className="size-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: p.color ?? "var(--ring)" }}
                  />
                  <span className={cn("min-w-0 flex-1 truncate text-[13px]", TEXT)}>{p.name}</span>
                  <span className={cn("shrink-0 text-[11px]", TEXT_MUTED)}>
                    {p.conversations} {p.conversations === 1 ? "chat" : "chats"}
                  </span>
                  {selected?.id === p.id && (
                    <Check className="size-4 shrink-0 text-[var(--foreground)]" aria-hidden />
                  )}
                </button>
              ))}
              {projects && projects.length === 0 && (
                <p className={cn("px-2 py-2 text-[11px]", TEXT_MUTED)}>
                  No projects yet — create one below.
                </p>
              )}
            </>
          )}
        </div>

        {/* Inline create — name only */}
        <div className="mt-1.5 border-t border-[var(--border)] pt-2" onKeyDown={(e) => e.stopPropagation()}>
          <div className="flex items-center gap-1.5">
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void createProject();
                }
              }}
              placeholder="New project name"
              aria-label="New project name"
              className={cn(
                "h-8 min-w-0 flex-1 rounded-full border bg-[var(--muted)] px-3 text-[13px] outline-none transition-colors placeholder:text-[var(--faint)] focus:border-[var(--ring)]",
                BORDER_SUBTLE,
                TEXT,
              )}
            />
            <button
              type="button"
              onClick={() => void createProject()}
              disabled={creating || !newName.trim()}
              className={cn(
                "flex h-8 shrink-0 items-center gap-1 rounded-full bg-[var(--foreground)] px-3 text-[13px] font-medium text-black transition-colors hover:bg-white disabled:bg-[var(--border)] disabled:text-[var(--faint)]",
              )}
              aria-label="Create project"
            >
              {creating ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
              ) : (
                <Plus className="size-3.5" aria-hidden />
              )}
              Create
            </button>
          </div>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ---------------------------------------------------------------------------
// Voice input — MediaRecorder + /api/voice/transcribe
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
  // Touch devices skip framer hover/tap gestures (paint thrash) and fall back
  // to cheap CSS press feedback; isTouch also gates non-essential loops.
  const press = usePressGestures();
  const isTouch = useIsTouchLike();
  const streamInterrupted = useUiStore((s) => s.streamInterrupted);
  const setStreamInterrupted = useUiStore((s) => s.setStreamInterrupted);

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
    toast(next ? "K K Cloud will speak replies aloud" : "Voice replies muted");
  };

  const adjustHeight = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    // Cap at ~40vh on phones (keyboard space) and 192px on larger screens.
    const cap = window.matchMedia("(min-width: 640px)").matches
      ? 192
      : Math.round(window.innerHeight * 0.4);
    el.style.height = `${Math.min(el.scrollHeight, cap)}px`;
  }, []);

  // Toolchains / starter-prompt bridge: other surfaces (ToolchainsView,
  // suggestion cards) dispatch `kk-composer-fill` and this composer
  // absorbs the text — one-way, no prop drilling.
  useEffect(() => {
    const fill = (e: Event) => {
      const detail = (e as CustomEvent<{ text?: string }>).detail;
      const text = (detail?.text ?? "").trim();
      if (!text) return;
      onDraftChange(text);
      requestAnimationFrame(() => {
        adjustHeight();
        textareaRef.current?.focus();
      });
    };
    window.addEventListener("kk-composer-fill", fill);
    return () => window.removeEventListener("kk-composer-fill", fill);
  }, [onDraftChange, adjustHeight]);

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
    <div
      className={cn(
        "w-full",
        // pb respects the iOS/Android gesture bar (safe-area inset).
        variant === "chat" &&
          "shrink-0 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 sm:pb-4",
      )}
    >
      <div className="mx-auto w-full max-w-3xl">
        <GlowRing active={isStreaming} className="rounded-[24px]">
        <div
          className={cn(
            "group relative rounded-[24px] border bg-card shadow-[0_8px_32px_-12px_rgba(0,0,0,0.1)] transition-colors duration-200 dark:shadow-[0_8px_32px_-12px_rgba(0,0,0,0.6)]",
            BORDER_SUBTLE,
            "hover:border-ring focus-within:border-ring",
            dragging && "border-ring bg-accent",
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
          <AnimatePresence>
            {dragging && (
              <motion.div
                initial={{ opacity: 0, scale: 0.98 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.98 }}
                transition={{ duration: 0.18, ease: "easeOut" }}
                className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-[24px] border-2 border-dashed border-ring bg-card/90 text-sm font-medium text-foreground"
              >
                Drop files to attach
              </motion.div>
            )}
          </AnimatePresence>

          {/* top action row — projects, plugins … voice, attach (staggered entrance) */}
          <motion.div
            className="flex items-center gap-1.5 px-3 pt-3 sm:gap-1"
            initial="hidden"
            animate="show"
            variants={staggerContainer(0.05, 0.05)}
          >
            <motion.div className="flex items-center" variants={staggerItem}>
              <ProjectPickerButton />
            </motion.div>
            <motion.div className="flex items-center" variants={staggerItem}>
              <PluginsButton />
            </motion.div>
            <div className="min-w-0 flex-1" />
            <motion.div className="flex items-center" variants={staggerItem}>
              <MotionButton
                type="button"
                onClick={toggleAutoSpeak}
                {...press({ scale: 1.08 }, { scale: 0.92 })}
                className={cn(
                  "relative flex size-9 shrink-0 items-center justify-center rounded-full transition-colors outline-none sm:size-8",
                  TEXT_SECONDARY,
                  HOVER_SURFACE,
                  "hover:text-[var(--foreground)]",
                  "after:absolute after:-inset-1 after:content-['']",
                  touchPress,
                )}
                aria-label={
                  autoSpeak
                    ? "Mute K K Cloud voice replies"
                    : "Speak K K Cloud replies aloud"
                }
                aria-pressed={autoSpeak}
              >
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key={autoSpeak ? "voice-on" : "voice-off"}
                    className="inline-flex"
                    initial={{ scale: 0.5, opacity: 0, rotate: -30 }}
                    animate={{ scale: 1, opacity: 1, rotate: 0 }}
                    exit={{ scale: 0.5, opacity: 0, rotate: 30 }}
                    transition={springSnappy}
                  >
                    {autoSpeak ? (
                      <Volume2 className="size-4" aria-hidden />
                    ) : (
                      <VolumeX className="size-4" aria-hidden />
                    )}
                  </motion.span>
                </AnimatePresence>
              </MotionButton>
            </motion.div>
            <motion.div className="flex items-center" variants={staggerItem}>
              <MotionButton
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isStreaming}
                {...press({ scale: 1.1 }, { scale: 0.9 })}
                className={cn(
                  "relative flex size-9 shrink-0 items-center justify-center rounded-full transition-colors outline-none disabled:opacity-50 sm:size-8",
                  TEXT_SECONDARY,
                  HOVER_SURFACE,
                  "hover:text-[var(--foreground)]",
                  "after:absolute after:-inset-1 after:content-['']",
                  touchPress,
                )}
                aria-label="Attach files"
              >
                <Plus className="size-[18px]" aria-hidden />
              </MotionButton>
            </motion.div>
          </motion.div>

          {/* attachment chips — single horizontally-scrollable row so a stack of
              files can never push the composer off-screen */}
          <AnimatePresence>
            {attachments.length > 0 && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                className="oc-scroll flex max-w-full flex-nowrap gap-2 overflow-x-auto px-3 pt-3"
              >
                <AnimatePresence>
                {attachments.map((a, i) => {
                  const att = a.attachment;
                  return (
                    <motion.span
                      key={a.localId}
                      initial={{ opacity: 0, scale: 0.8, y: 8 }}
                      animate={{
                        opacity: 1,
                        scale: 1,
                        y: 0,
                        transition: { ...springPop, delay: Math.min(i * 0.04, 0.4) },
                      }}
                      exit={{
                        opacity: 0,
                        scale: 0.8,
                        y: 4,
                        transition: { duration: 0.16, ease: "easeOut" },
                      }}
                      whileHover={isTouch ? undefined : { y: -2 }}
                      className="group relative flex h-14 shrink-0 items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--accent)] pl-2 pr-7"
                    >
                      {att?.kind === "image" ? (
                        <img
                          src={`/api/files/${att.fileId}/raw`}
                          alt={att.name}
                          className="size-11 rounded-lg object-cover"
                        />
                      ) : att?.kind === "video" ? (
                        <span className="flex size-11 items-center justify-center rounded-lg bg-[var(--secondary)]">
                          <Film className="size-5 text-[var(--muted-foreground)]" aria-hidden />
                        </span>
                      ) : att?.kind === "zip" ? (
                        <span className="flex size-11 items-center justify-center rounded-lg bg-[var(--secondary)]">
                          <Archive className="size-5 text-[var(--muted-foreground)]" aria-hidden />
                        </span>
                      ) : (
                        <span className="flex size-11 items-center justify-center rounded-lg bg-[var(--secondary)]">
                          <FileText className="size-5 text-[var(--muted-foreground)]" aria-hidden />
                        </span>
                      )}
                      <span className="flex min-w-0 flex-col">
                        <span className="max-w-32 truncate text-xs font-medium text-[var(--foreground)]">
                          {att?.name ?? "Uploading…"}
                        </span>
                        {a.uploading ? (
                          <span className="flex items-center gap-1 text-[11px] text-[var(--muted-foreground)]">
                            <Loader2 className="size-3 animate-spin" aria-hidden />
                            uploading
                          </span>
                        ) : att?.kind === "zip" && att.entries ? (
                          <span className="text-[11px] text-[var(--muted-foreground)]">
                            {att.entries.length} entries
                          </span>
                        ) : (
                          <span className="text-[11px] text-[var(--muted-foreground)]">attached</span>
                        )}
                      </span>
                      <MotionButton
                        type="button"
                        onClick={() => removeAttachment(a.localId)}
                        {...press({ scale: 1.15 }, { scale: 0.85 })}
                        className={cn(
                          "absolute right-1 top-1 flex size-6 items-center justify-center rounded-full bg-[var(--border)] text-[var(--muted-foreground)] transition-colors hover:text-[var(--foreground)] sm:size-5",
                          "after:absolute after:-inset-1.5 after:content-['']",
                          touchPress,
                        )}
                        aria-label={`Remove ${att?.name ?? "attachment"}`}
                      >
                        <X className="size-3" aria-hidden />
                      </MotionButton>
                    </motion.span>
                  );
                })}
                </AnimatePresence>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Continue pill — a connection hiccup cut the reply short; the partial is saved, one tap finishes it */}
          <AnimatePresence>
            {streamInterrupted && !isStreaming && (
              <motion.div
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, transition: { duration: 0.15 } }}
                className="flex justify-center px-3 pt-2"
              >
                <MotionButton
                  type="button"
                  {...press({ scale: 1.03 }, { scale: 0.97 })}
                  onClick={() => {
                    setStreamInterrupted(false);
                    onSend("Continue your previous reply exactly where you stopped.", [], []);
                  }}
                  className={cn(
                    "flex h-9 items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--accent)] px-4 text-[13px] font-medium outline-none",
                    TEXT,
                    touchPress,
                  )}
                >
                  <BrainCircuit className="size-4 shrink-0" aria-hidden />
                  Continue reply
                </MotionButton>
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
            placeholder="Describe the website you want to build…"
            aria-label="Describe the website you want to build"
            className="max-h-[40dvh] w-full resize-none bg-transparent px-4 pt-3 pb-1 text-[15px] leading-relaxed text-[var(--foreground)] placeholder:text-[var(--faint)] focus-visible:outline-none sm:max-h-48"
            onClick={adjustHeight}
          />

          {/* bottom action row — model, thinking, char count, console, voice, send */}
          <div className="flex items-center gap-1.5 px-3 pb-3 pt-1 sm:gap-1">
            <ModelPicker compact />

            <ThinkingChip />

            <AnimatePresence>
              {draft.length > 0 && (
                <motion.span
                  initial={{ opacity: 0, y: 3 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, transition: { duration: 0.15 } }}
                  className={cn("shrink-0 text-[11px] tabular-nums", TEXT_MUTED)}
                  aria-hidden
                >
                  {draft.length}
                </motion.span>
              )}
            </AnimatePresence>

            <div className="min-w-0 flex-1" />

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

            {/* Live console jump */}
            <MotionButton
              type="button"
              onClick={() => {
                useUiStore.getState().setArtifactTab("console");
                useUiStore.getState().setArtifactPanelOpen(true);
              }}
              {...press({ scale: 1.08 }, { scale: 0.92 })}
              className={cn(
                "relative flex size-10 shrink-0 items-center justify-center rounded-full transition-colors outline-none sm:size-9",
                TEXT_SECONDARY,
                HOVER_SURFACE,
                "hover:text-[var(--foreground)]",
                "after:absolute after:-inset-1 after:content-['']",
                touchPress,
              )}
              aria-label="Open live console"
            >
              <Terminal className="size-[18px]" aria-hidden />
            </MotionButton>

            {recording ? (
              <MotionButton
                type="button"
                onClick={stopRecording}
                {...press(undefined, { scale: 0.9 })}
                className={cn(
                  "relative flex size-10 shrink-0 items-center justify-center rounded-full text-red-500 transition-colors hover:bg-red-500/10 hover:text-red-400 outline-none sm:size-9",
                  "after:absolute after:-inset-1 after:content-['']",
                  touchPress,
                )}
                aria-label="Stop voice capture"
              >
                <span className="relative flex size-4 items-center justify-center">
                  <span
                    className="absolute inline-flex size-4 animate-ping rounded-full bg-red-500/50"
                    aria-hidden
                  />
                  <Square className="relative size-3 fill-current" aria-hidden />
                </span>
              </MotionButton>
            ) : (
              <MotionButton
                type="button"
                onClick={() => void startRecording()}
                disabled={transcribing}
                {...press({ scale: 1.08 }, { scale: 0.92 })}
                className={cn(
                  "relative flex size-10 shrink-0 items-center justify-center rounded-full transition-colors outline-none sm:size-9",
                  TEXT_SECONDARY,
                  HOVER_SURFACE,
                  "hover:text-[var(--foreground)] disabled:opacity-50",
                  "after:absolute after:-inset-1 after:content-['']",
                  touchPress,
                )}
                aria-label={transcribing ? "Transcribing voice" : "Speak to K K Cloud"}
              >
                {transcribing ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <Mic className="size-[18px]" aria-hidden />
                )}
              </MotionButton>
            )}

            {isStreaming ? (
              <MotionButton
                type="button"
                onClick={onStop}
                aria-label="Stop generating"
                className={cn(
                  "flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-md transition-colors hover:bg-primary/90 sm:size-10",
                  touchPress,
                )}
                animate={isTouch ? undefined : { scale: [1, 1.05, 1] }}
                transition={isTouch ? undefined : { duration: 1.4, repeat: Infinity }}
              >
                <Square className="size-4 fill-current" aria-hidden />
              </MotionButton>
            ) : (
              <MotionButton
                type="button"
                onClick={doSend}
                disabled={!canSend}
                aria-label="Send message"
                className={cn(
                  "flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-md transition-colors hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:bg-muted disabled:text-faint disabled:shadow-none sm:size-10",
                  touchPress,
                )}
                initial={{ rotate: canSend ? -12 : 0 }}
                animate={{ rotate: 0, transition: springPop }}
                {...press({ scale: 1.06 }, { scale: 0.9 })}
              >
                {anyUploading ? (
                  <Loader2 className="size-[18px] animate-spin" aria-hidden />
                ) : (
                  <ArrowUp className="size-[18px]" aria-hidden />
                )}
              </MotionButton>
            )}
          </div>
        </div>
        </GlowRing>

        <motion.p
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.5, delay: 0.35, ease: "easeOut" }}
          className={cn("mt-2 hidden text-center text-[11px] sm:block", TEXT_MUTED)}>
          K K Cloud plans the site, writes real code, verifies it in the VM and
          publishes it live — describe what you want and watch it build.
        </motion.p>
      </div>
    </div>
  );
}

export default ChatInput;

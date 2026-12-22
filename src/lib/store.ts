"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { CustomProvider, ModelSettings, SandboxResult } from "@/lib/types";
import { authHeaders, storeToken } from "@/lib/auth-token";
import { getDeviceId, getSavedName } from "@/lib/device";
import { BUILTIN_MODELS, DEFAULT_MODEL_ID, MODEL_MIGRATIONS } from "@/lib/models";

// ---------------------------------------------------------------------------
// Persisted settings store
// ---------------------------------------------------------------------------

interface SettingsStore {
  settings: ModelSettings;
  setSettings: (patch: Partial<ModelSettings>) => void;
  /** Providers the user added themselves — any OpenAI-compatible API. */
  customProviders: CustomProvider[];
  addCustomProvider: (provider: CustomProvider) => void;
  removeCustomProvider: (id: string) => void;
}

export const DEFAULT_SETTINGS: ModelSettings = {
  provider: "nvidia",
  apiKey: "",
  baseUrl: "",
  model: DEFAULT_MODEL_ID,
  deepThink: true,
};

/** Legacy provider ids from old installs map onto the built-in cloud engine. */
const VALID_PROVIDERS = new Set(["nvidia", "openrouter", "custom"]);
function migrateLegacySettings(raw: unknown): ModelSettings | null {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_SETTINGS };
  }
  const s = raw as Partial<ModelSettings> & { provider?: string };
  // Removed BYOK providers (openrouter / groq / deepseek) remap wholesale onto
  // the built-in keyless engine — the picker no longer offers them.
  const provider = VALID_PROVIDERS.has(s.provider ?? "") ? s.provider : "nvidia";
  if (!s.provider) {
    return { ...DEFAULT_SETTINGS };
  }
  const remapped = provider !== s.provider;
  const next = { ...DEFAULT_SETTINGS, ...s, provider } as ModelSettings;
  if (remapped) {
    next.apiKey = "";
    next.baseUrl = "";
    next.model = DEFAULT_MODEL_ID;
  }
  // Older builds persisted the previous default model — land them on the
  // Physix Cloud Model so the own-model experience is the default everywhere.
  if (next.model && MODEL_MIGRATIONS[next.model]) {
    next.model = MODEL_MIGRATIONS[next.model];
  }
  // An unknown model id (e.g. from a removed provider) falls back to Physix.
  const known = BUILTIN_MODELS.some((m) => m.id === next.model);
  if (!known && next.provider === "nvidia") {
    next.model = DEFAULT_MODEL_ID;
  }
  return next;
}

export const useSettingsStore = create<SettingsStore>()(
  persist(
    (set) => ({
      settings: DEFAULT_SETTINGS,
      setSettings: (patch) =>
        set((state) => ({ settings: { ...state.settings, ...patch } })),
      customProviders: [],
      addCustomProvider: (provider) =>
        set((state) => ({
          customProviders: [
            ...state.customProviders.filter((p) => p.id !== provider.id),
            provider,
          ],
        })),
      removeCustomProvider: (id) =>
        set((state) => ({
          customProviders: state.customProviders.filter((p) => p.id !== id),
          // If the removed provider was in use, fall back to the built-in engine.
          settings:
            state.settings.provider === "custom" &&
            state.customProviders.find((p) => p.id === id)?.baseUrl === state.settings.baseUrl
              ? { ...DEFAULT_SETTINGS }
              : state.settings,
        })),
    }),
    {
      name: "agent-studio-settings",
      storage: createJSONStorage(() => localStorage),
      migrate: (persisted) => {
        const p = persisted as { settings?: unknown; customProviders?: CustomProvider[] };
        return {
          settings: migrateLegacySettings(p?.settings) ?? { ...DEFAULT_SETTINGS },
          customProviders: Array.isArray(p?.customProviders) ? p.customProviders : [],
        } as SettingsStore;
      },
      version: 2,
    },
  ),
);

// ---------------------------------------------------------------------------
// Auth store (session resolved from the server cookie)
// ---------------------------------------------------------------------------

export interface AuthUser {
  id: string;
  email: string;
  name: string | null;
  /** 'ADMIN' for the super admin — gates the admin panel entry. */
  role?: string;
  /** FREE | PRO | MAX — gates Beast Network model access. */
  plan?: string;
}

export type AuthStatus = 'loading' | 'authed' | 'guest';

/** Device users have a synthetic email (device-…@delu.local) — never show it. */
export function isDeviceEmail(email: string | null | undefined): boolean {
  return !!email && email.endsWith('@delu.local');
}

interface AuthStore {
  user: AuthUser | null;
  status: AuthStatus;
  load: () => Promise<void>;
  /** Instant device sign-in — no email/OTP/password anywhere. */
  deviceSignIn: (name?: string) => Promise<void>;
  /** Private account sign-in with email + password. */
  emailSignIn: (email: string, password: string) => Promise<void>;
  /** Create a private email + password account. */
  register: (email: string, password: string, name?: string) => Promise<void>;
  signOut: () => Promise<void>;
}

async function parseAuthResponse(
  res: Response,
): Promise<{ user: AuthUser | null; token?: string; error?: string }> {
  try {
    return (await res.json()) as { user: AuthUser | null; token?: string; error?: string };
  } catch {
    return { user: null };
  }
}

/**
 * Wipes the persisted active-conversation id whenever the ACCOUNT changes
 * (sign-out, different sign-in). Without this, a new account on the same
 * browser would restore the previous account's conversation — a foreign id
 * that made every send 404 ("conversation not found").
 */
function clearLastConversation(): void {
  try {
    window.localStorage.removeItem("lastConversationId");
  } catch {
    /* storage unavailable */
  }
}

export const useAuthStore = create<AuthStore>()((set) => ({
  user: null,
  status: 'loading',
  load: async () => {
    try {
      const res = await fetch("/api/auth/me", {
        cache: "no-store",
        headers: authHeaders(),
      });
      const data = await parseAuthResponse(res);
      if (data.user) {
        set({ user: data.user, status: "authed" });
        return;
      }
      // Dead session (expired cookie, evicted token, Safari 7-day cap) — heal
      // silently when the device identity is still in storage, so the user
      // never lands on the auth screen out of nowhere.
      if (await trySilentReauth()) {
        const healed = useAuthStore.getState().user;
        set({ user: healed, status: healed ? "authed" : "guest" });
        return;
      }
      set({ user: null, status: "guest" });
    } catch {
      set({ user: null, status: "guest" });
    }
  },
  deviceSignIn: async (name) => {
    const deviceId = getDeviceId();
    if (!deviceId) throw new Error('Storage unavailable — enable localStorage and retry');
    const res = await fetch('/api/auth/device', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId, name }),
    });
    const data = await parseAuthResponse(res);
    if (!res.ok || !data.user) throw new Error(data.error || 'Could not start Android Agent — try again');
    storeToken(data.token ?? null);
    clearLastConversation();
    set({ user: data.user, status: 'authed' });
  },
  emailSignIn: async (email, password) => {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await parseAuthResponse(res);
    if (!res.ok || !data.user) throw new Error(data.error || 'Wrong email or password');
    storeToken(data.token ?? null);
    clearLastConversation();
    set({ user: data.user, status: 'authed' });
  },
  register: async (email, password, name) => {
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, name }),
    });
    const data = await parseAuthResponse(res);
    if (!res.ok || !data.user) throw new Error(data.error || 'Could not create your account');
    storeToken(data.token ?? null);
    clearLastConversation();
    set({ user: data.user, status: 'authed' });
  },
  signOut: async () => {
    await fetch("/api/auth/logout", {
      method: "POST",
      headers: authHeaders(),
    }).catch(() => {});
    storeToken(null);
    clearLastConversation();
    set({ user: null, status: "guest" });
  },
}));

/**
 * Silent re-auth — the fix for the intermittent "sign in error" and
 * "Could not start a new conversation" failures: whenever a 401 hits but the
 * anonymous device identity is still in storage, transparently sign in again
 * (one POST) and keep going. The user is never shown a dead session.
 */
export async function trySilentReauth(): Promise<boolean> {
  const st = useAuthStore.getState();
  if (st.user) return true;
  if (st.status === "loading") {
    // An in-flight boot load may be about to resolve — give it a beat first.
    await new Promise((r) => setTimeout(r, 400));
    if (useAuthStore.getState().user) return true;
  }
  try {
    await useAuthStore.getState().deviceSignIn(getSavedName() ?? undefined);
    return !!useAuthStore.getState().user;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Usage store (mirrors GET /api/usage) — replaces the old credits economy
// ---------------------------------------------------------------------------

export interface UsageBucket {
  messages: number;
  toolCalls: number;
  tokensIn: number;
  tokensOut: number;
  tokens: number;
}

export interface UsageDay {
  date: string;
  messages: number;
  toolCalls: number;
  tokens: number;
}

export interface UsageSummary {
  today: UsageBucket;
  month: UsageBucket;
  allTime: UsageBucket;
  daily: UsageDay[];
  topTools: { tool: string; calls: number }[];
  recent: {
    id: string;
    kind: string;
    tool: string | null;
    model: string | null;
    tokensIn: number;
    tokensOut: number;
    createdAt: string;
  }[];
}

interface UsageStore {
  summary: UsageSummary | null;
  loading: boolean;
  load: () => Promise<void>;
  /** Optimistic bump after a run so the badge feels live before refetch. */
  noteRun: (messages: number, tokens: number) => void;
  clear: () => void;
}

export const useUsageStore = create<UsageStore>()((set, get) => ({
  summary: null,
  loading: false,
  load: async () => {
    set({ loading: true });
    try {
      const res = await fetch("/api/usage", { cache: "no-store", headers: authHeaders() });
      if (res.ok) {
        const data = (await res.json()) as { usage: UsageSummary };
        set({ summary: data.usage });
      } else {
        set({ summary: null });
      }
    } catch {
      /* offline — keep previous summary */
    } finally {
      set({ loading: false });
    }
  },
  noteRun: (messages, tokens) => {
    const cur = get().summary;
    if (!cur) return;
    const today = {
      ...cur.today,
      messages: cur.today.messages + messages,
      toolCalls: cur.today.toolCalls + Math.max(0, messages - 1),
      tokens: cur.today.tokens + tokens,
    };
    const month = {
      ...cur.month,
      messages: cur.month.messages + messages,
      toolCalls: cur.month.toolCalls + Math.max(0, messages - 1),
      tokens: cur.month.tokens + tokens,
    };
    set({ summary: { ...cur, today, month } });
  },
  clear: () => set({ summary: null }),
}));

// ---------------------------------------------------------------------------
// Ephemeral UI store (not persisted)
// ---------------------------------------------------------------------------

export type ArtifactTab = "computer" | "files" | "terminal" | "console" | "workspace" | "preview" | "ports";

/** Live activity feed for the Agent Computer screen. */
export interface ComputerEvent {
  id: string;
  ts: number;
  kind: "command" | "web" | "file" | "plugin" | "media" | "info";
  title: string;
  detail?: string;
  output?: string;
  status: "running" | "ok" | "error";
}

export type ConsoleLanguage = "javascript" | "python" | "npm" | "pip" | "shell";

export interface ConsoleEntry {
  id: string;
  language: ConsoleLanguage;
  label: string;
  ok: boolean;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut?: boolean;
  truncated?: boolean;
  error?: string;
  source: "tool" | "manual";
  createdAt: string;
}

export function consoleEntryFromSandbox(
  result: SandboxResult,
  language: ConsoleLanguage,
  label: string,
  source: "tool" | "manual",
): ConsoleEntry {
  return {
    id:
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `entry-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    language,
    label,
    ok: result.ok,
    stdout: result.stdout,
    stderr: result.stderr,
    durationMs: result.durationMs,
    timedOut: result.timedOut,
    truncated: result.truncated,
    error: result.error,
    source,
    createdAt: new Date().toISOString(),
  };
}

/**
 * Parses the textual tool output produced by `formatSandboxForTool` on the
 * server (status / duration / --- stdout --- / --- stderr --- sections) back
 * into a structured console entry. Falls back to raw text in stderr when the
 * shape does not match.
 */
export function consoleEntryFromToolOutput(
  toolName: "run_javascript" | "run_python" | "run_shell" | "install_packages",
  output: string,
  ok: boolean,
): ConsoleEntry {
  const now = new Date().toISOString();
  const id =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `entry-${Date.now()}-${Math.random().toString(36).slice(2)}`;

  if (toolName === "install_packages") {
    const firstLineEnd = output.indexOf("\n");
    const head = firstLineEnd === -1 ? output : output.slice(0, firstLineEnd);
    const body = firstLineEnd === -1 ? "" : output.slice(firstLineEnd + 1);
    const eco = /pip install/.test(head) ? "pip" : "npm";
    const pkgsMatch = head.match(/install of ([^—]+) —/);
    const pkgs = pkgsMatch ? pkgsMatch[1].trim() : "packages";
    const durationMatch = head.match(/\(([\d.]+)s\)/);
    return {
      id,
      language: eco,
      label: `Install ${pkgs}`,
      ok,
      stdout: body,
      stderr: ok ? "" : head,
      durationMs: durationMatch ? Math.round(parseFloat(durationMatch[1]) * 1000) : 0,
      source: "tool",
      createdAt: now,
    };
  }

  const language: ConsoleLanguage = toolName === "run_python" ? "python" : toolName === "run_shell" ? "shell" : "javascript";
  const statusMatch = output.match(/status:\s*(success|failed)(?:\s*\(([^)]*)\))?/);
  const durationMatch = output.match(/duration:\s*([\d.]+)s/);
  let stdout = "";
  let stderr = "";
  const stdoutIdx = output.indexOf("--- stdout ---");
  const stderrIdx = output.indexOf("--- stderr ---");
  if (stdoutIdx !== -1) {
    const stdoutStart = stdoutIdx + "--- stdout ---".length;
    stdout = output.slice(stdoutStart, stderrIdx === -1 ? undefined : stderrIdx).trim();
  } else {
    stdout = output;
  }
  if (stderrIdx !== -1) {
    stderr = output.slice(stderrIdx + "--- stderr ---".length).trim();
  }
  const snippet = output.split("\n").find((l) => l.trim().length > 0) ?? "";
  return {
    id,
    language,
    label: snippet.replace(/^(status:.*)$/, "Execution").slice(0, 60) || "Execution",
    ok,
    stdout,
    stderr,
    durationMs: durationMatch ? Math.round(parseFloat(durationMatch[1]) * 1000) : 0,
    error: statusMatch?.[2],
    source: "tool",
    createdAt: now,
  };
}

interface UiStore {
  settingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;
  docsOpen: boolean;
  setDocsOpen: (open: boolean) => void;
  pluginsOpen: boolean;
  setPluginsOpen: (open: boolean) => void;
  creditsOpen: boolean;
  setCreditsOpen: (open: boolean) => void;
  plansOpen: boolean;
  setPlansOpen: (open: boolean) => void;
  /** desktop sidebar visibility (lg+) */
  sidebarCollapsed: boolean;
  toggleSidebar: () => void;
  /** mobile sidebar sheet */
  mobileSidebarOpen: boolean;
  setMobileSidebarOpen: (open: boolean) => void;
  /** desktop artifact panel visibility */
  artifactPanelOpen: boolean;
  setArtifactPanelOpen: (open: boolean) => void;
  activeArtifactTab: ArtifactTab;
  setArtifactTab: (tab: ArtifactTab) => void;
  consoleEntries: ConsoleEntry[];
  pushConsoleEntry: (entry: ConsoleEntry) => void;
  clearConsole: () => void;
  /** Live agent-activity feed (Agent Computer screen). */
  computerEvents: ComputerEvent[];
  pushComputerEvent: (event: ComputerEvent) => void;
  updateComputerEvent: (id: string, patch: Partial<ComputerEvent>) => void;
  clearComputerEvents: () => void;
  /** bumped whenever sandbox code ran so the Workspace tab refetches */
  workspaceVersion: number;
  bumpWorkspace: () => void;
}

export const useUiStore = create<UiStore>()((set) => ({
  settingsOpen: false,
  setSettingsOpen: (open) => set({ settingsOpen: open }),
  docsOpen: false,
  setDocsOpen: (open) => set({ docsOpen: open }),
  pluginsOpen: false,
  setPluginsOpen: (open) => set({ pluginsOpen: open }),
  creditsOpen: false,
  setCreditsOpen: (open) => set({ creditsOpen: open }),
  plansOpen: false,
  setPlansOpen: (open) => set({ plansOpen: open }),
  sidebarCollapsed: false,
  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  mobileSidebarOpen: false,
  setMobileSidebarOpen: (open) => set({ mobileSidebarOpen: open }),
  artifactPanelOpen: true,
  setArtifactPanelOpen: (open) => set({ artifactPanelOpen: open }),
  activeArtifactTab: "computer",
  setArtifactTab: (tab) => set({ activeArtifactTab: tab }),
  consoleEntries: [],
  pushConsoleEntry: (entry) =>
    set((s) => ({ consoleEntries: [entry, ...s.consoleEntries].slice(0, 60) })),
  clearConsole: () => set({ consoleEntries: [] }),
  computerEvents: [],
  pushComputerEvent: (event) =>
    set((s) => ({ computerEvents: [event, ...s.computerEvents].slice(0, 200) })),
  updateComputerEvent: (id, patch) =>
    set((s) => ({
      computerEvents: s.computerEvents.map((e) => (e.id === id ? { ...e, ...patch } : e)),
    })),
  clearComputerEvents: () => set({ computerEvents: [] }),
  workspaceVersion: 0,
  bumpWorkspace: () => set((s) => ({ workspaceVersion: s.workspaceVersion + 1 })),
}));

/**
 * Convenience used by the runtime + markdown/panel run buttons: runs code in
 * the sandbox API and pushes a console entry, switching the artifact panel to
 * the Console tab (and opening the panel on desktop).
 */
export async function runCodeAndLog(
  language: "javascript" | "python",
  code: string,
  source: "tool" | "manual" = "manual",
): Promise<SandboxResult | null> {
  const ui = useUiStore.getState();
  try {
    const res = await fetch("/api/sandbox/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ language, code }),
    });
    if (!res.ok) {
      const msg = await res.text().catch(() => `HTTP ${res.status}`);
      ui.pushConsoleEntry({
        id: `entry-${Date.now()}`,
        language,
        label: "Execution",
        ok: false,
        stdout: "",
        stderr: msg,
        durationMs: 0,
        source,
        createdAt: new Date().toISOString(),
      });
      return null;
    }
    const result = (await res.json()) as SandboxResult;
    ui.pushConsoleEntry(
      consoleEntryFromSandbox(result, language, "Execution", source),
    );
    ui.setArtifactTab("console");
    ui.setArtifactPanelOpen(true);
    ui.bumpWorkspace();
    return result;
  } catch (err) {
    ui.pushConsoleEntry({
      id: `entry-${Date.now()}`,
      language,
      label: "Execution",
      ok: false,
      stdout: "",
      stderr: err instanceof Error ? err.message : "Network error",
      durationMs: 0,
      source,
      createdAt: new Date().toISOString(),
    });
    ui.setArtifactTab("console");
    ui.setArtifactPanelOpen(true);
    return null;
  }
}

// Debug hook (harmless): lets tooling inspect auth state from the console.
if (typeof window !== "undefined") {
  (window as unknown as { __authStore?: AuthStore }).__authStore = useAuthStore;
}

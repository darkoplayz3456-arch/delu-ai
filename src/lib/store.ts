"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { ModelSettings, SandboxResult } from "@/lib/types";
import { authHeaders, storeToken } from "@/lib/auth-token";

// ---------------------------------------------------------------------------
// Persisted settings store
// ---------------------------------------------------------------------------

interface SettingsStore {
  settings: ModelSettings;
  setSettings: (patch: Partial<ModelSettings>) => void;
}

export const DEFAULT_SETTINGS: ModelSettings = {
  provider: "zai",
  apiKey: "",
  baseUrl: "",
  model: "",
  deepThink: true,
};

export const useSettingsStore = create<SettingsStore>()(
  persist(
    (set) => ({
      settings: DEFAULT_SETTINGS,
      setSettings: (patch) =>
        set((state) => ({ settings: { ...state.settings, ...patch } })),
    }),
    {
      name: "agent-studio-settings",
      storage: createJSONStorage(() => localStorage),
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
}

export type AuthStatus = 'loading' | 'authed' | 'guest';

export interface OtpRequestResult {
  ok: boolean;
  delivery?: 'email' | 'preview';
  devCode?: string;
  expiresAt?: string;
  error?: string;
}

interface AuthStore {
  user: AuthUser | null;
  status: AuthStatus;
  load: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  requestOtp: (args: { email: string; mode: 'signup' | 'login'; name?: string; password?: string; referral?: string }) => Promise<OtpRequestResult>;
  verifyOtp: (args: { email: string; code: string; mode: 'signup' | 'login' }) => Promise<void>;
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
      set({ user: data.user, status: data.user ? "authed" : "guest" });
    } catch {
      set({ user: null, status: "guest" });
    }
  },
  signIn: async (email, password) => {
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({ email, password }),
    });
    const data = await parseAuthResponse(res);
    if (!res.ok || !data.user) throw new Error(data.error || "Sign in failed");
    storeToken(data.token ?? null);
    set({ user: data.user, status: "authed" });
  },
  requestOtp: async ({ email, mode, name, password, referral }) => {
    try {
      const res = await fetch("/api/auth/otp/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, mode, name, password, referral }),
      });
      const data = (await res.json().catch(() => ({}))) as OtpRequestResult;
      if (!res.ok) return { ok: false, error: data.error || `HTTP ${res.status}` };
      return { ok: true, delivery: data.delivery, devCode: data.devCode, expiresAt: data.expiresAt };
    } catch {
      return { ok: false, error: "Network error" };
    }
  },
  verifyOtp: async ({ email, code, mode }) => {
    const res = await fetch("/api/auth/otp/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({ email, code, mode }),
    });
    const data = await parseAuthResponse(res);
    if (!res.ok || !data.user) throw new Error(data.error || "Verification failed");
    storeToken(data.token ?? null);
    set({ user: data.user, status: "authed" });
  },
  signOut: async () => {
    await fetch("/api/auth/logout", {
      method: "POST",
      headers: authHeaders(),
    }).catch(() => {});
    storeToken(null);
    set({ user: null, status: "guest" });
  },
}));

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

export type ArtifactTab = "files" | "console" | "workspace" | "preview" | "ports";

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
  /** bumped whenever sandbox code ran so the Workspace tab refetches */
  workspaceVersion: number;
  bumpWorkspace: () => void;
}

export const useUiStore = create<UiStore>()((set) => ({
  settingsOpen: false,
  setSettingsOpen: (open) => set({ settingsOpen: open }),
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
  activeArtifactTab: "files",
  setArtifactTab: (tab) => set({ activeArtifactTab: tab }),
  consoleEntries: [],
  pushConsoleEntry: (entry) =>
    set((s) => ({ consoleEntries: [entry, ...s.consoleEntries].slice(0, 60) })),
  clearConsole: () => set({ consoleEntries: [] }),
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

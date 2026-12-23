"use client";

import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  BrainCircuit,
  Check,
  CloudCog,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  Globe,
  KeyRound,
  Link2,
  Loader2,
  MonitorSmartphone,
  PenLine,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  ScrollText,
  SlidersHorizontal,
  Trash2,
  UserCog,
  UserRound,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  BUILTIN_MODELS,
  DEFAULT_MODEL_ID,
  MODEL_LABELS,
  PROVIDER_BASE_URLS,
  PROVIDER_LABELS,
  PROVIDER_MODELS,
  PROVIDER_NEEDS_KEY,
} from "@/lib/models";
import type { CustomProvider, ProviderId } from "@/lib/types";
import { authHeaders } from "@/lib/auth-token";
import {
  emptyPersonalization,
  PERSONALIZATION_TRAITS,
  type PersonalizationProfile,
} from "@/lib/me-personalization";
import { useAuthStore, useSettingsStore, useUiStore } from "@/lib/store";
import { EASE, HoverLift, springPop } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { EngineStatus } from "@/components/agent/EngineStatus";
import { GoogleG, GoogleSetupDialog, useGoogleSignIn } from "@/components/agent/AuthScreen";

// ---------------------------------------------------------------------------
// Shared palette (app design language)
// ---------------------------------------------------------------------------

const TEXT = "text-[var(--foreground)]";
const TEXT_SECONDARY = "text-[var(--muted-foreground)]";
const TEXT_MUTED = "text-[var(--faint)]";
const CARD = "border border-[var(--border)] bg-[var(--accent)]";
const FIELD =
  "rounded-xl border border-[var(--border)] bg-[var(--accent)] text-[var(--foreground)] placeholder:text-[var(--faint)] focus-visible:border-[var(--ring)] focus-visible:ring-[var(--ring)]/40";
const BTN_PRIMARY = "rounded-full bg-[var(--foreground)] text-black shadow-none hover:bg-white";
const BTN_OUTLINE =
  "rounded-full border border-[var(--border)] bg-transparent text-[var(--foreground)] shadow-none hover:bg-[var(--accent)] hover:text-[var(--foreground)]";

const PROVIDER_ORDER: ProviderId[] = ["nvidia", "custom"];

/** Self-animated section wrapper — safe inside the portaled dialog (no parent variants). */
function Section({
  icon: Icon,
  title,
  description,
  delay,
  children,
}: {
  icon: typeof Globe;
  title: string;
  description?: string;
  delay: number;
  children: React.ReactNode;
}) {
  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, delay: Math.min(delay, 0.3), ease: EASE }}
      className="space-y-3"
    >
      <div className="flex items-start gap-2.5">
        <span
          className={cn(
            "mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--accent)]",
            TEXT_SECONDARY,
          )}
        >
          <Icon className="size-3.5" aria-hidden />
        </span>
        <div className="min-w-0">
          <h3 className={cn("text-sm font-semibold", TEXT)}>{title}</h3>
          {description && <p className={cn("text-xs leading-relaxed", TEXT_MUTED)}>{description}</p>}
        </div>
      </div>
      {children}
    </motion.section>
  );
}

function ChipBadge({ children }: { children: string }) {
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

// ---------------------------------------------------------------------------
// Model — provider pills + per-provider configuration
// ---------------------------------------------------------------------------

function ModelSection({
  provider,
  onProviderChange,
  apiKey,
  onApiKeyChange,
  baseUrl,
  onBaseUrlChange,
  model,
  onModelChange,
  modelIsCustom,
  onModelIsCustomChange,
  customModel,
  onCustomModelChange,
  deepThink,
  onDeepThinkChange,
}: {
  provider: ProviderId;
  onProviderChange: (p: ProviderId) => void;
  apiKey: string;
  onApiKeyChange: (v: string) => void;
  baseUrl: string;
  onBaseUrlChange: (v: string) => void;
  model: string;
  onModelChange: (v: string) => void;
  modelIsCustom: boolean;
  onModelIsCustomChange: (v: boolean) => void;
  customModel: string;
  onCustomModelChange: (v: string) => void;
  deepThink: boolean;
  onDeepThinkChange: (v: boolean) => void;
}) {
  const [showKey, setShowKey] = useState(false);
  const presetModels = PROVIDER_MODELS[provider] ?? [];
  const isBuiltIn = provider === "nvidia";

  return (
    <Section
      icon={SlidersHorizontal}
      title="Model"
      description="Which engine powers Android Agent — the free PhysiX Cloud, or a custom endpoint you connect yourself."
      delay={0}
    >
      {/* Provider pills */}
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Provider">
        {PROVIDER_ORDER.map((p) => {
          const active = provider === p;
          return (
            <motion.button
              key={p}
              type="button"
              role="radio"
              aria-checked={active}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, delay: Math.min(PROVIDER_ORDER.indexOf(p) * 0.05, 0.3), ease: EASE }}
              whileHover={{ scale: 1.04, y: -1 }}
              whileTap={{ scale: 0.96 }}
              onClick={() => onProviderChange(p)}
              className={cn(
                "flex h-8 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium transition-colors outline-none",
                active
                  ? "border-[var(--ring)] bg-[var(--border)] text-[var(--foreground)]"
                  : "border-[var(--border)] bg-transparent text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
              )}
            >
              {p === "nvidia" && (
                <span
                  aria-hidden
                  className={cn("size-2 rounded-full", active ? "bg-[var(--brand)]" : "bg-[var(--ring)]")}
                />
              )}
              {PROVIDER_LABELS[p]}
            </motion.button>
          );
        })}
      </div>

      {isBuiltIn ? (
        <div className="space-y-3">
          {/* PhysiX Cloud — the only keyless engine */}
          <div className={cn("flex flex-wrap items-center gap-2.5 rounded-2xl p-3", CARD)}>
            <p className={cn("min-w-0 flex-1 text-[13px]", TEXT_SECONDARY)}>
              PhysiX Cloud — free, no key needed.
            </p>
            <EngineStatus />
          </div>

          {/* Built-in model select (rich rows: label + blurb + badges) */}
          <div className="space-y-2">
            <Label htmlFor="settings-model" className={cn("text-[13px]", TEXT)}>
              Model
            </Label>
            <Select value={model || DEFAULT_MODEL_ID} onValueChange={onModelChange}>
              <SelectTrigger
                id="settings-model"
                className={cn("h-10 w-full rounded-xl", FIELD)}
                aria-label="Built-in model"
              >
                <SelectValue placeholder="Select a model" />
              </SelectTrigger>
              <SelectContent className="rounded-xl border border-[var(--border)] bg-[var(--accent)] shadow-[0_16px_48px_-12px_rgba(0,0,0,0.7)]">
                {BUILTIN_MODELS.map((m) => (
                  <SelectItem
                    key={m.id}
                    value={m.id}
                    className="rounded-lg py-2 focus:bg-[var(--accent)] focus:text-[var(--foreground)]"
                  >
                    <span className="flex min-w-0 flex-col gap-0.5 py-0.5">
                      <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
                        <span className={cn("text-[13px] font-medium", TEXT)}>{m.label}</span>
                        {m.badges.map((b) => (
                          <ChipBadge key={b}>{b}</ChipBadge>
                        ))}
                      </span>
                      <span className={cn("block truncate text-[11px]", TEXT_MUTED)}>{m.blurb}</span>
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Deep reasoning */}
          <motion.div
            whileHover={{ y: -1 }}
            transition={springPop}
            className={cn("flex items-center justify-between gap-4 rounded-2xl p-3", CARD)}
          >
            <div className="flex items-start gap-2.5">
              <BrainCircuit className={cn("mt-0.5 size-4 shrink-0", TEXT_SECONDARY)} aria-hidden />
              <div>
                <Label htmlFor="settings-deep-reasoning" className={cn("text-[13px] font-medium", TEXT)}>
                  Deep reasoning
                </Label>
                <p className={cn("text-xs leading-relaxed", TEXT_MUTED)}>
                  Reasons before every step and verifies its work — stronger on hard tasks, a bit slower.
                </p>
              </div>
            </div>
            <Switch
              id="settings-deep-reasoning"
              checked={deepThink}
              onCheckedChange={onDeepThinkChange}
              aria-label="Toggle deep reasoning mode"
            />
          </motion.div>
        </div>
      ) : (
        <div className="space-y-3">
          {/* Custom provider — the only BYOK path that remains */}
          {PROVIDER_NEEDS_KEY[provider] && (
            <div className="space-y-2">
              <Label htmlFor="settings-api-key" className={cn("text-[13px]", TEXT)}>
                API key <span className="text-red-400">*</span>
              </Label>
              <div className="relative">
                <Input
                  id="settings-api-key"
                  type={showKey ? "text" : "password"}
                  value={apiKey}
                  onChange={(e) => onApiKeyChange(e.target.value)}
                  placeholder="sk-..."
                  autoComplete="off"
                  className={cn("pr-10", FIELD)}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className={cn(
                    "absolute right-1 top-1/2 size-7 -translate-y-1/2 rounded-full",
                    TEXT_SECONDARY,
                    "hover:bg-[var(--border)] hover:text-[var(--foreground)]",
                  )}
                  onClick={() => setShowKey((v) => !v)}
                  aria-label={showKey ? "Hide API key" : "Show API key"}
                >
                  {showKey ? (
                    <EyeOff className="size-4" aria-hidden />
                  ) : (
                    <Eye className="size-4" aria-hidden />
                  )}
                </Button>
              </div>
            </div>
          )}

          {/* Base URL (preset for known providers, required for custom) */}
          <div className="space-y-2">
            <Label htmlFor="settings-base-url" className={cn("flex items-center gap-1.5 text-[13px]", TEXT)}>
              <Link2 className="size-3.5" aria-hidden />
              Base URL {provider === "custom" && <span className="text-red-400">*</span>}
            </Label>
            <Input
              id="settings-base-url"
              value={baseUrl}
              onChange={(e) => onBaseUrlChange(e.target.value)}
              placeholder={PROVIDER_BASE_URLS[provider] || "https://your-endpoint.example.com/v1"}
              autoComplete="off"
              className={FIELD}
            />
          </div>

          {/* Model — preset select with custom escape hatch, or free input */}
          <div className="space-y-2">
            <Label htmlFor="settings-model" className={cn("text-[13px]", TEXT)}>
              Model
            </Label>
            {presetModels.length > 0 && !modelIsCustom ? (
              <Select
                value={model || presetModels[0]}
                onValueChange={(v) => {
                  if (v === "__custom__") {
                    onModelIsCustomChange(true);
                    onModelChange("");
                  } else {
                    onModelChange(v);
                  }
                }}
              >
                <SelectTrigger
                  id="settings-model"
                  className={cn("h-10 w-full rounded-xl", FIELD)}
                  aria-label="Model"
                >
                  <SelectValue placeholder="Select a model" />
                </SelectTrigger>
                <SelectContent className="rounded-xl border border-[var(--border)] bg-[var(--accent)] shadow-[0_16px_48px_-12px_rgba(0,0,0,0.7)]">
                  {presetModels.map((m) => (
                    <SelectItem
                      key={m}
                      value={m}
                      className="rounded-lg focus:bg-[var(--accent)] focus:text-[var(--foreground)]"
                    >
                      {MODEL_LABELS[m] ?? m}
                    </SelectItem>
                  ))}
                  <SelectItem
                    value="__custom__"
                    className="rounded-lg focus:bg-[var(--accent)] focus:text-[var(--foreground)]"
                  >
                    Custom model id…
                  </SelectItem>
                </SelectContent>
              </Select>
            ) : (
              <Input
                value={modelIsCustom ? customModel : model}
                onChange={(e) => {
                  onModelIsCustomChange(true);
                  onCustomModelChange(e.target.value);
                }}
                placeholder="e.g. my-org/my-model-id"
                aria-label="Custom model id"
                className={FIELD}
              />
            )}
          </div>
        </div>
      )}
    </Section>
  );
}

// ---------------------------------------------------------------------------
// Your providers — connect any chat-completions-compatible API (stored on this device)
// ---------------------------------------------------------------------------

function CustomProvidersCard() {
  const customProviders = useSettingsStore((s) => s.customProviders);
  const addCustomProvider = useSettingsStore((s) => s.addCustomProvider);
  const removeCustomProvider = useSettingsStore((s) => s.removeCustomProvider);
  const setSettings = useSettingsStore((s) => s.setSettings);

  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [models, setModels] = useState("");
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  const valid =
    baseUrl.trim().startsWith("http") && apiKey.trim() && models.trim() && label.trim();

  const save = () => {
    if (!valid) {
      toast.error("Fill in label, base URL, key and at least one model");
      return;
    }
    const provider: CustomProvider = {
      id: `cp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      label: label.trim(),
      baseUrl: baseUrl.trim().replace(/\/+$/, ""),
      apiKey: apiKey.trim(),
      models: models.split(",").map((m) => m.trim()).filter(Boolean),
    };
    addCustomProvider(provider);
    toast.success(`Provider "${provider.label}" added — pick it in the model picker`);
    setAdding(false);
    setLabel("");
    setBaseUrl("");
    setApiKey("");
    setModels("");
    setTestResult(null);
  };

  const test = async () => {
    const firstModel = models.split(",")[0]?.trim();
    if (!baseUrl.trim().startsWith("http") || !apiKey.trim() || !firstModel) {
      toast.error("Enter base URL, key and a model first");
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch("/api/providers/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ baseUrl: baseUrl.trim(), apiKey: apiKey.trim(), model: firstModel }),
      });
      const data = (await res.json().catch(() => null)) as
        | { ok?: boolean; reply?: string; error?: string }
        | null;
      if (data?.ok) {
        const message = `Works — ${firstModel} replied: ${data.reply?.slice(0, 60) ?? "ok"}`;
        setTestResult({ ok: true, message });
        toast.success(message);
      } else {
        const message = data?.error ?? "Test failed";
        setTestResult({ ok: false, message });
        toast.error(message);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "Test failed";
      setTestResult({ ok: false, message });
      toast.error(message);
    } finally {
      setTesting(false);
    }
  };

  const applyNow = (p: CustomProvider) => {
    setSettings({ provider: "custom", baseUrl: p.baseUrl, apiKey: p.apiKey, model: p.models[0] ?? "" });
    toast.success(`Switched to ${p.label} (${p.models[0] ?? "first model"})`);
  };

  return (
    <div className="space-y-3">
      <div className={cn("rounded-2xl p-3", CARD)}>
        <div className="flex items-center gap-2">
          <Globe className={cn("size-4 shrink-0", TEXT_SECONDARY)} aria-hidden />
          <div className="min-w-0 flex-1">
            <p className={cn("text-[13px] font-medium", TEXT)}>Add your own provider</p>
            <p className={cn("text-xs leading-relaxed", TEXT_MUTED)}>
              Connect any chat-completions API — LM Studio, Ollama, vLLM, Together, your own
              gateway. Stored on this device.
            </p>
          </div>
          <Button
            size="sm"
            variant={adding ? "outline" : "default"}
            className={cn("h-8 shrink-0 gap-1.5 rounded-full", adding ? BTN_OUTLINE : BTN_PRIMARY)}
            onClick={() => setAdding((v) => !v)}
            aria-label={adding ? "Cancel adding provider" : "Add a provider"}
          >
            {adding ? null : <Plus className="size-3.5" aria-hidden />}
            {adding ? "Cancel" : "Add"}
          </Button>
        </div>

        <AnimatePresence initial={false}>
        {adding && (
          <motion.div
            key="add-provider-form"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.28, ease: EASE }}
            className="overflow-hidden"
          >
          <div className={cn("mt-3 space-y-2 rounded-xl border border-[var(--border)] bg-[var(--muted)] p-2.5")}>
            <Input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Name — e.g. My gateway / LM Studio"
              className={cn("h-9 text-xs", FIELD)}
              aria-label="Provider name"
            />
            <Input
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="Base URL — https://host:port/v1"
              className={cn("h-9 text-xs", FIELD)}
              autoComplete="off"
              aria-label="Provider base URL"
            />
            <Input
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              type="password"
              placeholder="API key (any value if the endpoint needs none)"
              className={cn("h-9 text-xs", FIELD)}
              autoComplete="off"
              aria-label="Provider API key"
            />
            <Input
              value={models}
              onChange={(e) => setModels(e.target.value)}
              placeholder="Models — comma separated, e.g. llama-3.3-70b, qwen3-32b"
              className={cn("h-9 text-xs", FIELD)}
              aria-label="Provider models"
            />
            <div className="flex items-center gap-2 pt-0.5">
              <Button
                size="sm"
                variant="outline"
                className={cn("h-8 gap-1.5 rounded-full", BTN_OUTLINE)}
                onClick={() => void test()}
                disabled={testing}
              >
                {testing ? (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                ) : (
                  <RefreshCw className="size-3.5" aria-hidden />
                )}
                Test connection
              </Button>
              <Button
                size="sm"
                className={cn("ml-auto h-8 gap-1.5", BTN_PRIMARY)}
                onClick={save}
                disabled={!valid}
              >
                <Plus className="size-3.5" aria-hidden />
                Save provider
              </Button>
            </div>
            {testResult && (
              <motion.p
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.25, ease: EASE }}
                className={cn(
                  "text-xs leading-relaxed",
                  testResult.ok ? "text-emerald-400" : "text-red-400",
                )}
                role="status"
              >
                {testResult.message}
              </motion.p>
            )}
          </div>
          </motion.div>
        )}
        </AnimatePresence>
      </div>

      {customProviders.length > 0 && (
        <div className="space-y-1.5">
          {customProviders.map((p, i) => (
            <motion.div
              key={p.id}
              initial={{ opacity: 0, x: -12 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.35, delay: Math.min(i * 0.05, 0.4), ease: EASE }}
            >
            <HoverLift
              lift={1.5}
              className={cn("flex items-center gap-2 rounded-2xl px-2.5 py-2", CARD)}
            >
              <span className="min-w-0 flex-1">
                <span className={cn("block truncate text-[13px] font-medium", TEXT)}>{p.label}</span>
                <span className={cn("block truncate font-mono text-[11px]", TEXT_MUTED)}>
                  {p.baseUrl} · {p.models.length} model{p.models.length === 1 ? "" : "s"}
                </span>
              </span>
              <Button
                size="sm"
                variant="outline"
                className={cn("h-7 shrink-0 rounded-full", BTN_OUTLINE)}
                onClick={() => applyNow(p)}
              >
                Use
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className={cn(
                  "size-7 shrink-0 rounded-full",
                  TEXT_SECONDARY,
                  "hover:bg-[var(--border)] hover:text-red-400",
                )}
                onClick={() => {
                  removeCustomProvider(p.id);
                  toast.success(`Removed ${p.label}`);
                }}
                aria-label={`Remove provider ${p.label}`}
              >
                <Trash2 className="size-3.5 text-red-400" aria-hidden />
              </Button>
            </HoverLift>
            </motion.div>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Instructions — standing instructions applied to every chat
// ---------------------------------------------------------------------------

function InstructionsSection() {
  const [value, setValue] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch("/api/me/instructions", { cache: "no-store", headers: authHeaders() })
      .then((r) => r.json())
      .then((d: { systemInstructions?: string }) => {
        if (alive) setValue(d.systemInstructions ?? "");
      })
      .catch(() => {
        if (alive) setValue("");
      });
    return () => {
      alive = false;
    };
  }, []);

  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch("/api/me/instructions", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ systemInstructions: value ?? "" }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error || `Save failed (HTTP ${res.status})`);
      }
      setJustSaved(true);
      setTimeout(() => setJustSaved(false), 2000);
      toast.success("Instructions saved");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save instructions");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Section
      icon={ScrollText}
      title="Instructions"
      description="Standing instructions the agent follows in every chat — persona, tone, rules. Optional."
      delay={0.08}
    >
      <div className={cn("rounded-2xl p-3", CARD)}>
        {value === null ? (
          <div className="flex items-center justify-center gap-2 py-6">
            <Loader2 className={cn("size-4 animate-spin", TEXT_MUTED)} aria-hidden />
            <span className={cn("text-xs", TEXT_MUTED)}>Loading instructions…</span>
          </div>
        ) : (
          <>
            <Textarea
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="e.g. Reply in a concise, friendly tone. Always write tests first. Prefer TypeScript."
              aria-label="Standing instructions for every chat"
              className={cn("min-h-24 resize-y text-[13px]", FIELD, "border-0 bg-transparent px-0 shadow-none focus-visible:ring-0")}
            />
            <div className="flex items-center justify-between gap-2 pt-2">
              <span className={cn("text-[11px]", TEXT_MUTED)}>
                {value.trim().length.toLocaleString()} / 8000
              </span>
              <Button
                size="sm"
                className={cn("h-8 gap-1.5", BTN_PRIMARY)}
                onClick={() => void save()}
                disabled={saving}
              >
                {justSaved ? (
                  <Check className="size-3.5" aria-hidden />
                ) : saving ? (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                ) : (
                  <Save className="size-3.5" aria-hidden />
                )}
                {justSaved ? "Saved" : "Save"}
              </Button>
            </div>
          </>
        )}
      </div>
    </Section>
  );
}

// ---------------------------------------------------------------------------
// Personalization — the user teaches the agent who they are (optional)
// ---------------------------------------------------------------------------

function PersonalizationSection() {
  const [profile, setProfile] = useState<PersonalizationProfile | null>(null);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch("/api/me/instructions", { cache: "no-store", headers: authHeaders() })
      .then((r) => r.json())
      .then((d: { personalization?: PersonalizationProfile | null }) => {
        if (alive) setProfile(d.personalization ?? emptyPersonalization());
      })
      .catch(() => {
        if (alive) setProfile(emptyPersonalization());
      });
    return () => {
      alive = false;
    };
  }, []);

  const patch = (p: Partial<PersonalizationProfile>) =>
    setProfile((cur) => (cur ? { ...cur, ...p } : cur));

  const toggleTrait = (t: string) =>
    setProfile((cur) => {
      if (!cur) return cur;
      const has = (cur.traits ?? []).includes(t);
      return {
        ...cur,
        traits: has ? (cur.traits ?? []).filter((x) => x !== t) : [...(cur.traits ?? []), t],
      };
    });

  const save = async () => {
    if (!profile) return;
    setSaving(true);
    try {
      const res = await fetch("/api/me/instructions", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ personalization: profile }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error || `Save failed (HTTP ${res.status})`);
      }
      setJustSaved(true);
      setTimeout(() => setJustSaved(false), 2000);
      toast.success("Personalization saved");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save personalization");
    } finally {
      setSaving(false);
    }
  };

  const fieldCls = cn(FIELD, "h-9 text-[13px]");

  return (
    <Section
      icon={UserCog}
      title="Personalization"
      description="Teach the agent who you are — optional. It adjusts tone, depth and examples in every chat."
      delay={0.1}
    >
      <div className={cn("rounded-2xl p-3", CARD)}>
        {profile === null ? (
          <div className="flex items-center justify-center gap-2 py-6">
            <Loader2 className={cn("size-4 animate-spin", TEXT_MUTED)} aria-hidden />
            <span className={cn("text-xs", TEXT_MUTED)}>Loading profile…</span>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="pers-nickname" className={cn("text-[11px] font-medium uppercase tracking-wide", TEXT_MUTED)}>
                  What should the agent call you?
                </label>
                <Input
                  id="pers-nickname"
                  value={profile.nickname ?? ""}
                  onChange={(e) => patch({ nickname: e.target.value })}
                  placeholder="e.g. Muzammil, Boss, Captain"
                  className={fieldCls}
                  maxLength={60}
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="pers-occupation" className={cn("text-[11px] font-medium uppercase tracking-wide", TEXT_MUTED)}>
                  What do you do?
                </label>
                <Input
                  id="pers-occupation"
                  value={profile.occupation ?? ""}
                  onChange={(e) => patch({ occupation: e.target.value })}
                  placeholder="e.g. high school student, indie dev"
                  className={fieldCls}
                  maxLength={120}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <span className={cn("text-[11px] font-medium uppercase tracking-wide", TEXT_MUTED)}>
                How should the agent behave? <span className="normal-case tracking-normal">(pick any)</span>
              </span>
              <div className="flex flex-wrap gap-1.5">
                {PERSONALIZATION_TRAITS.map((t) => {
                  const active = (profile.traits ?? []).includes(t);
                  return (
                    <motion.button
                      key={t}
                      type="button"
                      whileTap={{ scale: 0.95 }}
                      whileHover={{ y: -1 }}
                      onClick={() => toggleTrait(t)}
                      aria-pressed={active}
                      className={cn(
                        "rounded-full border px-2.5 py-1 text-[12px] transition-colors",
                        active
                          ? "border-foreground/40 bg-foreground/10 text-foreground"
                          : "border-border bg-transparent text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {active && <Check className="mr-1 inline size-3" aria-hidden />}
                      {t}
                    </motion.button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="pers-about" className={cn("text-[11px] font-medium uppercase tracking-wide", TEXT_MUTED)}>
                Anything else the agent should know about you? <span className="normal-case tracking-normal">(optional)</span>
              </label>
              <Textarea
                id="pers-about"
                value={profile.about ?? ""}
                onChange={(e) => patch({ about: e.target.value })}
                placeholder="e.g. I build Android apps with Kotlin. I prefer dark UI. Explain tricky parts twice."
                aria-label="About you (shared with the agent)"
                className={cn("min-h-16 resize-y text-[13px]", FIELD, "px-2.5 py-2")}
                maxLength={1200}
              />
            </div>

            <div className="space-y-1.5">
              <span className={cn("text-[11px] font-medium uppercase tracking-wide", TEXT_MUTED)}>
                Response depth
              </span>
              <div className="grid grid-cols-3 gap-1 rounded-xl border border-border bg-muted/40 p-1" role="radiogroup" aria-label="Response depth">
                {(["concise", "balanced", "detailed"] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    role="radio"
                    aria-checked={profile.verbosity === v}
                    onClick={() => patch({ verbosity: v })}
                    className={cn(
                      "flex h-8 items-center justify-center rounded-lg text-[12.5px] font-medium capitalize transition-colors",
                      (profile.verbosity ?? "balanced") === v
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {v}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-end pt-1">
              <Button
                size="sm"
                className={cn("h-8 gap-1.5", BTN_PRIMARY)}
                onClick={() => void save()}
                disabled={saving}
              >
                {justSaved ? (
                  <Check className="size-3.5" aria-hidden />
                ) : saving ? (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                ) : (
                  <Save className="size-3.5" aria-hidden />
                )}
                {justSaved ? "Saved" : "Save"}
              </Button>
            </div>
          </div>
        )}
      </div>
    </Section>
  );
}

// ---------------------------------------------------------------------------
// Projects — group chats with shared instructions
// ---------------------------------------------------------------------------

interface ProjectItem {
  id: string;
  name: string;
  description: string;
  instructions: string;
  color: string | null;
  conversations: number;
  updatedAt: string;
}

const PROJECT_COLORS = ["var(--brand)", "#3b82f6", "#22c55e", "#a855f7", "#eab308", "var(--faint)"];

function ProjectsSection() {
  const [projects, setProjects] = useState<ProjectItem[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newInstructions, setNewInstructions] = useState("");
  const [newColor, setNewColor] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editInstructions, setEditInstructions] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/projects", { cache: "no-store", headers: authHeaders() });
      if (!res.ok) throw new Error(`Could not load projects (HTTP ${res.status})`);
      const data = (await res.json()) as { projects?: ProjectItem[] };
      setProjects(Array.isArray(data.projects) ? data.projects : []);
    } catch (err) {
      setProjects([]);
      toast.error(err instanceof Error ? err.message : "Could not load projects");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /** If the deleted project was the active one, clear the composer's project selection. */
  const clearActiveIfDeleted = (id: string) => {
    try {
      if (window.sessionStorage.getItem("activeProjectId") === id) {
        window.sessionStorage.removeItem("activeProjectId");
        window.sessionStorage.removeItem("activeProjectName");
        window.dispatchEvent(
          new CustomEvent("project-changed", { detail: { projectId: null, name: null } }),
        );
      }
    } catch {
      /* storage unavailable */
    }
  };

  const create = async () => {
    const name = newName.trim();
    if (!name) {
      toast.error("Project name is required");
      return;
    }
    setCreating(true);
    try {
      const res = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({
          name,
          instructions: newInstructions.trim(),
          color: newColor ?? undefined,
        }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) throw new Error(data?.error || `Create failed (HTTP ${res.status})`);
      setNewName("");
      setNewInstructions("");
      setNewColor(null);
      toast.success(`Project "${name}" created`);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create project");
    } finally {
      setCreating(false);
    }
  };

  const startEdit = (p: ProjectItem) => {
    setEditingId(p.id);
    setEditName(p.name);
    setEditInstructions(p.instructions ?? "");
  };

  const saveEdit = async (id: string) => {
    setBusyId(id);
    try {
      const res = await fetch("/api/projects", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ id, name: editName.trim(), instructions: editInstructions.trim() }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) throw new Error(data?.error || `Update failed (HTTP ${res.status})`);
      setEditingId(null);
      toast.success("Project updated");
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update project");
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (p: ProjectItem) => {
    setBusyId(p.id);
    try {
      const res = await fetch(`/api/projects?id=${encodeURIComponent(p.id)}`, {
        method: "DELETE",
        headers: authHeaders(),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) throw new Error(data?.error || `Delete failed (HTTP ${res.status})`);
      clearActiveIfDeleted(p.id);
      toast.success(`Deleted "${p.name}" — its chats were kept`);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not delete project");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Section
      icon={FolderOpen}
      title="Projects"
      description="Group chats together. A project's instructions apply to every chat in it."
      delay={0.12}
    >
      <div className="space-y-1.5">
        {projects === null ? (
          <div className={cn("flex items-center justify-center gap-2 rounded-2xl py-6", CARD)}>
            <Loader2 className={cn("size-4 animate-spin", TEXT_MUTED)} aria-hidden />
            <span className={cn("text-xs", TEXT_MUTED)}>Loading projects…</span>
          </div>
        ) : (
          projects.map((p, i) => (
            <motion.div
              key={p.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, delay: Math.min(i * 0.04, 0.4), ease: EASE }}
              whileHover={{ y: -2 }}
              className={cn("rounded-2xl p-3", CARD)}
            >
              {editingId === p.id ? (
                <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2, ease: EASE }} className="space-y-2">
                  <Input
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    placeholder="Project name"
                    aria-label={`Edit name for ${p.name}`}
                    className={cn("h-9 text-xs", FIELD)}
                  />
                  <Textarea
                    value={editInstructions}
                    onChange={(e) => setEditInstructions(e.target.value)}
                    placeholder="Standing instructions applied to every chat in this project. Optional."
                    aria-label={`Edit instructions for ${p.name}`}
                    className={cn("min-h-16 resize-y text-xs", FIELD)}
                  />
                  <div className="flex items-center justify-end gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      className={cn("h-8 rounded-full", BTN_OUTLINE)}
                      onClick={() => setEditingId(null)}
                    >
                      Cancel
                    </Button>
                    <Button
                      size="sm"
                      className={cn("h-8 gap-1.5", BTN_PRIMARY)}
                      onClick={() => void saveEdit(p.id)}
                      disabled={busyId === p.id || !editName.trim()}
                    >
                      {busyId === p.id ? (
                        <Loader2 className="size-3.5 animate-spin" aria-hidden />
                      ) : (
                        <Check className="size-3.5" aria-hidden />
                      )}
                      Save
                    </Button>
                  </div>
                </motion.div>
              ) : (
                <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2, ease: EASE }} className="flex items-center gap-2.5">
                  <span
                    aria-hidden
                    className="size-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: p.color ?? "var(--ring)" }}
                  />
                  <span className="min-w-0 flex-1">
                    <span className={cn("block truncate text-[13px] font-medium", TEXT)}>
                      {p.name}
                    </span>
                    <span className={cn("block text-[11px]", TEXT_MUTED)}>
                      {p.conversations} {p.conversations === 1 ? "chat" : "chats"}
                    </span>
                  </span>
                  <Button
                    size="icon"
                    variant="ghost"
                    className={cn("size-7 shrink-0 rounded-full", TEXT_SECONDARY, "hover:bg-[var(--border)] hover:text-[var(--foreground)]")}
                    onClick={() => startEdit(p)}
                    aria-label={`Edit project ${p.name}`}
                  >
                    <Pencil className="size-3.5" aria-hidden />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className={cn("size-7 shrink-0 rounded-full", TEXT_SECONDARY, "hover:bg-[var(--border)] hover:text-red-400")}
                    onClick={() => void remove(p)}
                    disabled={busyId === p.id}
                    aria-label={`Delete project ${p.name}`}
                  >
                    {busyId === p.id ? (
                      <Loader2 className="size-3.5 animate-spin" aria-hidden />
                    ) : (
                      <Trash2 className="size-3.5 text-red-400" aria-hidden />
                    )}
                  </Button>
                </motion.div>
              )}
            </motion.div>
          ))
        )}
        {projects !== null && projects.length === 0 && (
          <p className={cn("px-1 pb-1 text-xs", TEXT_MUTED)}>No projects yet — create one below.</p>
        )}
      </div>

      {/* Create form */}
      <div className={cn("space-y-2 rounded-2xl p-3", CARD)}>
        <Input
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="New project name"
          aria-label="New project name"
          className={cn("h-9 text-xs", FIELD)}
        />
        <Textarea
          value={newInstructions}
          onChange={(e) => setNewInstructions(e.target.value)}
          placeholder="Standing instructions applied to every chat in this project. Optional."
          aria-label="New project instructions"
          className={cn("min-h-16 resize-y text-xs", FIELD)}
        />
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5" role="radiogroup" aria-label="Project color">
            {PROJECT_COLORS.map((c) => (
              <motion.button
                key={c}
                type="button"
                role="radio"
                aria-checked={newColor === c}
                aria-label={`Color ${c}`}
                onClick={() => setNewColor(newColor === c ? null : c)}
                animate={{ scale: newColor === c ? 1.2 : 1 }}
                whileHover={{ scale: 1.3 }}
                whileTap={{ scale: 0.85 }}
                transition={springPop}
                className={cn(
                  "size-4 rounded-full transition-transform outline-none",
                  newColor === c ? "scale-110 ring-2 ring-[var(--foreground)]/70" : "hover:scale-110",
                )}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>
          <Button
            size="sm"
            className={cn("ml-auto h-8 gap-1.5", BTN_PRIMARY)}
            onClick={() => void create()}
            disabled={creating || !newName.trim()}
          >
            {creating ? (
              <Loader2 className="size-3.5 animate-spin" aria-hidden />
            ) : (
              <Plus className="size-3.5" aria-hidden />
            )}
            Create project
          </Button>
        </div>
      </div>
    </Section>
  );
}

// ---------------------------------------------------------------------------
// Local Computer — connect the user's own PC via the connector (token + script)
// ---------------------------------------------------------------------------

interface PcRow {
  code: string;
  name: string;
  connected: boolean;
  createdAt: string;
  lastSeen: string | null;
}

interface TokenRow {
  id: string;
  name: string;
  token: string;
  lastUsedAt: string | null;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Cloud sandbox — optional real Linux VM provider (Daytona-compatible API)
// ---------------------------------------------------------------------------

function CloudSandboxCard() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [source, setSource] = useState<string>("none");
  const [key, setKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const res = await fetch("/api/vm/daytona", { headers: authHeaders() });
        if (!res.ok) return;
        const data = (await res.json()) as { enabled?: boolean; source?: string };
        if (live) {
          setEnabled(!!data.enabled);
          setSource(data.source ?? "none");
        }
      } catch {
        /* offline */
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  const save = async () => {
    if (!key.trim()) {
      toast.error("Paste a Daytona API key first");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/vm/daytona", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ apiKey: key.trim() }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string; source?: string };
      if (!res.ok || !data.ok) {
        toast.error(data.error ?? "Could not save the key");
        return;
      }
      setEnabled(true);
      setSource("db");
      setKey("");
      toast.success("Cloud sandbox connected — the agent will use a real cloud Linux VM");
    } catch {
      toast.error("Network error");
    } finally {
      setBusy(false);
    }
  };

  const clear = async () => {
    setBusy(true);
    try {
      await fetch("/api/vm/daytona", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ clear: true }),
      });
      setEnabled(false);
      setSource("none");
      toast.success("Cloud sandbox disconnected");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className={cn("rounded-xl border p-3", CARD)}>
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className={cn("text-sm font-medium", TEXT)}>
              Real cloud Linux VM (Daytona-compatible)
            </p>
            <p className={cn("mt-0.5 text-xs leading-relaxed", TEXT_MUTED)}>
              Optional. When set, shell/code tools run in a true cloud VM with root,
              apt and real Node/Python — perfect for serverless deployments. Without
              it, the built-in VM and cloud interpreter are used.
            </p>
          </div>
          <AnimatePresence mode="wait" initial={false}>
            <motion.span
              key={enabled === null ? "checking" : enabled ? "active" : "inactive"}
              initial={{ opacity: 0, scale: 0.85 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.85 }}
              transition={springPop}
              className={cn(
                "shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium",
                enabled === null
                  ? "bg-[var(--border)] text-[var(--muted-foreground)]"
                  : enabled
                    ? "bg-emerald-500/15 text-emerald-400"
                    : "bg-[var(--border)] text-[var(--muted-foreground)]",
              )}
            >
              {enabled === null ? "checking…" : enabled ? `active (${source})` : "not configured"}
            </motion.span>
          </AnimatePresence>
        </div>

        <div className="mt-3 flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Input
              type={showKey ? "text" : "password"}
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder="Paste Daytona API key (dtn_…)"
              className={cn("h-10 pr-10 font-mono text-xs", FIELD)}
              aria-label="Daytona API key"
              autoComplete="off"
            />
            <button
              type="button"
              onClick={() => setShowKey((v) => !v)}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--faint)] hover:text-[var(--foreground)]"
              aria-label={showKey ? "Hide key" : "Show key"}
              tabIndex={-1}
            >
              {showKey ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
            </button>
          </div>
          <Button onClick={save} disabled={busy || !key.trim()} className={cn("h-10 shrink-0", BTN_PRIMARY)}>
            {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />}
            Test &amp; save
          </Button>
          {enabled && (
            <Button variant="outline" onClick={clear} disabled={busy} className={cn("h-10 shrink-0", BTN_OUTLINE)}>
              Disconnect
            </Button>
          )}
        </div>
        <p className={cn("mt-2 text-[11px] leading-relaxed", TEXT_MUTED)}>
          Get a key at daytona.io → API Keys. The key is stored for this deployment only.
        </p>
      </div>
    </div>
  );
}

function LocalComputerCard() {
  const [pcs, setPcs] = useState<PcRow[] | null>(null);
  const [available, setAvailable] = useState(true);
  const [loading, setLoading] = useState(false);
  const [tokens, setTokens] = useState<TokenRow[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [revealed, setRevealed] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [pcRes, tkRes] = await Promise.all([
        fetch("/api/pc/list", { headers: authHeaders() }),
        fetch("/api/pc/token", { headers: authHeaders() }),
      ]);
      if (pcRes.ok) {
        const data = (await pcRes.json()) as { pcs: PcRow[]; available: boolean };
        setPcs(data.pcs);
        setAvailable(data.available !== false);
      } else {
        setAvailable(false);
      }
      if (tkRes.ok) {
        const data = (await tkRes.json()) as { tokens: TokenRow[] };
        setTokens(data.tokens);
      }
    } catch {
      setAvailable(false);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const createToken = async () => {
    setCreating(true);
    try {
      const res = await fetch("/api/pc/token", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ name: newName.trim() || "My computer" }),
      });
      const data = (await res.json()) as { token?: TokenRow; error?: string };
      if (!res.ok || !data.token) throw new Error(data.error ?? "Could not create token");
      setRevealed(data.token.token);
      setNewName("");
      await load();
      toast.success("Connector token created — download the app and paste it in");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create token");
    } finally {
      setCreating(false);
    }
  };

  const revokeToken = async (id: string) => {
    try {
      const res = await fetch(`/api/pc/token?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: authHeaders(),
      });
      if (!res.ok) throw new Error("Revoke failed");
      toast.success("Token revoked — that computer can no longer connect");
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Revoke failed");
    }
  };

  const copyToken = async (t: TokenRow) => {
    try {
      await navigator.clipboard.writeText(t.token);
      setCopiedId(t.id);
      setTimeout(() => setCopiedId(null), 1500);
      toast.success("Token copied");
    } catch {
      toast.error("Could not copy");
    }
  };

  return (
    <div className={cn("space-y-3 rounded-2xl p-3", CARD)}>
      <div className="flex items-center gap-2">
        <MonitorSmartphone className={cn("size-4 shrink-0", TEXT_SECONDARY)} aria-hidden />
        <div className="min-w-0 flex-1">
          <p className={cn("text-[13px] font-medium", TEXT)}>Local computer</p>
          <p className={cn("text-xs leading-relaxed", TEXT_MUTED)}>
            Run the Android Agent Connector on your PC and the agent can run commands, manage
            files, open apps — anything you can do, with your permission.
          </p>
        </div>
        <Button
          size="icon"
          variant="ghost"
          className={cn("size-7 shrink-0 rounded-full", TEXT_SECONDARY, "hover:bg-[var(--border)] hover:text-[var(--foreground)]")}
          onClick={() => void load()}
          disabled={loading}
          aria-label="Refresh computers"
        >
          <RefreshCw className={loading ? "size-3.5 animate-spin" : "size-3.5"} aria-hidden />
        </Button>
      </div>

      {!available && (
        <p className="rounded-xl border border-amber-600/40 bg-amber-500/10 px-2.5 py-2 text-xs text-amber-400">
          The Local Computer bridge is offline in this deployment — PC control activates when the
          bridge service is running.
        </p>
      )}

      {/* Connected PCs */}
      {pcs && pcs.length > 0 && (
        <div className="space-y-1.5">
          {pcs.map((p, i) => (
            <motion.div
              key={p.code}
              initial={{ opacity: 0, x: -8 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.3, delay: Math.min(i * 0.05, 0.35), ease: EASE }}
              className="flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--muted)] px-2.5 py-1.5"
            >
              <span
                className={cn(
                  "size-2 shrink-0 rounded-full",
                  p.connected ? "bg-emerald-400" : "bg-[var(--ring)]",
                )}
                aria-hidden
              />
              <span className={cn("min-w-0 flex-1 truncate text-[13px]", TEXT)}>{p.name}</span>
              <span
                className={cn(
                  "shrink-0 text-[11px]",
                  p.connected ? "text-emerald-400" : TEXT_MUTED,
                )}
              >
                {p.connected ? "connected" : "offline"}
              </span>
            </motion.div>
          ))}
        </div>
      )}

      {/* Create token */}
      <div className="flex items-center gap-2">
        <Input
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="PC name (e.g. Gaming rig)"
          className={cn("h-8 flex-1 text-xs", FIELD)}
          aria-label="PC name for the new connector token"
        />
        <Button
          size="sm"
          className={cn("h-8 shrink-0 gap-1.5", BTN_PRIMARY)}
          onClick={() => void createToken()}
          disabled={creating}
          aria-label="Create connector token"
        >
          {creating ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
          ) : (
            <Plus className="size-3.5" aria-hidden />
          )}
          Create token
        </Button>
      </div>

      {/* Token list */}
      {tokens && tokens.length > 0 && (
        <div className="space-y-1.5">
          {tokens.map((t, i) => (
            <motion.div
              key={t.id}
              initial={{ opacity: 0, x: -12 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.35, delay: Math.min(i * 0.05, 0.4), ease: EASE }}
            >
            <HoverLift
              lift={1.5}
              className="space-y-1.5 rounded-xl border border-[var(--border)] bg-[var(--muted)] px-2.5 py-2"
            >
              <div className="flex items-center gap-2">
                <span className={cn("min-w-0 flex-1 truncate text-[13px] font-medium", TEXT)}>
                  {t.name}
                </span>
                {t.lastUsedAt && (
                  <span className={cn("shrink-0 text-[10px]", TEXT_MUTED)}>
                    last used {new Date(t.lastUsedAt).toLocaleDateString()}
                  </span>
                )}
                <Button
                  size="icon"
                  variant="ghost"
                  className={cn("size-7 rounded-full", TEXT_SECONDARY, "hover:bg-[var(--border)] hover:text-[var(--foreground)]")}
                  onClick={() => void copyToken(t)}
                  aria-label={`Copy token for ${t.name}`}
                >
                  {copiedId === t.id ? (
                    <Check className="size-3.5 text-emerald-400" aria-hidden />
                  ) : (
                    <KeyRound className="size-3.5" aria-hidden />
                  )}
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  className={cn("size-7 rounded-full", TEXT_SECONDARY, "hover:bg-[var(--border)] hover:text-red-400")}
                  onClick={() => void revokeToken(t.id)}
                  aria-label={`Revoke token for ${t.name}`}
                >
                  <Trash2 className="size-3.5 text-red-400" aria-hidden />
                </Button>
              </div>
              <div className="flex items-center gap-1.5">
                <code
                  className={cn(
                    "min-w-0 flex-1 truncate rounded-lg bg-[var(--border)] px-2 py-1 font-mono text-[11px]",
                    TEXT_SECONDARY,
                  )}
                >
                  {revealed === t.token
                    ? t.token
                    : `${t.token.slice(0, 12)}…${t.token.slice(-4)}`}
                </code>
                <Button
                  size="icon"
                  variant="ghost"
                  className={cn("size-7 rounded-full", TEXT_SECONDARY, "hover:bg-[var(--border)] hover:text-[var(--foreground)]")}
                  onClick={() => setRevealed(revealed === t.token ? null : t.token)}
                  aria-label={revealed === t.token ? "Hide token" : "Reveal token"}
                >
                  {revealed === t.token ? (
                    <EyeOff className="size-3.5" aria-hidden />
                  ) : (
                    <Eye className="size-3.5" aria-hidden />
                  )}
                </Button>
                <a
                  href={`/api/pc/connector?token=${encodeURIComponent(t.token)}&name=${encodeURIComponent(t.name)}`}
                  download
                  className={cn(
                    "inline-flex h-7 shrink-0 items-center gap-1 rounded-full bg-[var(--foreground)] px-2 text-[11px] font-medium text-black transition-colors hover:bg-white",
                  )}
                  aria-label={`Download configured connector script for ${t.name}`}
                >
                  <Download className="size-3" aria-hidden />
                  script
                </a>
              </div>
            </HoverLift>
            </motion.div>
          ))}
        </div>
      )}

      {/* Downloads + instructions */}
      <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--muted)] p-2.5">
        <p className={cn("text-xs font-medium", TEXT)}>
          1. Download the Android Agent Connector script (universal — Windows / macOS / Linux)
        </p>
        <div className="flex flex-wrap gap-1.5">
          <a
            href="/downloads/android-agent-connector.mjs"
            download
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-full border border-[var(--border)] bg-transparent px-2.5 text-xs font-medium transition-colors hover:border-[var(--ring)] hover:text-[var(--foreground)]",
              TEXT_SECONDARY,
            )}
          >
            <Download className="size-3.5" aria-hidden />
            Connector script (.mjs)
          </a>
        </div>
        <p className={cn("text-xs leading-relaxed", TEXT_MUTED)}>
          2. Run it with Node 22+ (<span className="font-mono text-[11px]">node android-agent-connector.mjs</span>) — or download the
          pre-configured <span className="font-mono text-[11px]">script</span> next to a token above and just run{" "}
          <span className="font-mono text-[11px]">node script.mjs</span>. The
          connector connects instantly and shows{" "}
          <span className="text-emerald-400">Connected</span> here. Ctrl+C to stop access any time;
          revoke a token to cut a lost device off.
        </p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Account — who you are + Google Sign-In (shared 501 setup dialog)
// ---------------------------------------------------------------------------

function AccountSection() {
  const user = useAuthStore((s) => s.user);
  const google = useGoogleSignIn();
  const displayName = user?.name || user?.email?.split("@")[0] || "You";
  const email = user?.email ?? null;

  return (
    <Section
      icon={UserRound}
      title="Account"
      description="Who you are on this deployment — and optional Google sign-in."
      delay={0.06}
    >
      <div className={cn("space-y-3 rounded-2xl p-3", CARD)}>
        {/* Identity */}
        <div className="flex items-center gap-2.5">
          <span
            aria-hidden
            className="flex size-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[var(--brand)] to-[var(--brand-deep)] text-sm font-semibold text-black"
          >
            {displayName.charAt(0).toUpperCase()}
          </span>
          <span className="min-w-0 flex-1">
            <span className={cn("block truncate text-[13px] font-medium", TEXT)}>{displayName}</span>
            <span className={cn("block truncate text-[11px]", TEXT_MUTED)}>
              {email ?? "Device session — private to this browser"}
            </span>
          </span>
        </div>

        {/* Google Sign-In card */}
        <div className="rounded-xl border border-[var(--border)] bg-[var(--muted)] p-2.5">
          <div className="flex items-start gap-2">
            <span className={cn("mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--accent)]")}>
              <GoogleG className="size-3.5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className={cn("text-[13px] font-medium", TEXT)}>Google Sign-In</p>
              <p className={cn("text-xs leading-relaxed", TEXT_MUTED)}>
                Configure Google login for this deployment — users then sign in with a Google
                account instead of a password.
              </p>
            </div>
          </div>
          <motion.div
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.97 }}
            transition={springPop}
            className="mt-2 flex justify-end"
          >
            <Button
              size="sm"
              variant="outline"
              className={cn("h-8 gap-2 rounded-full", BTN_OUTLINE)}
              onClick={() => void google.start()}
              disabled={google.busy}
              aria-label="Continue with Google"
            >
              {google.busy ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
              ) : (
                <GoogleG className="size-3.5" />
              )}
              Continue with Google
            </Button>
          </motion.div>
        </div>
      </div>
      <GoogleSetupDialog open={google.setupOpen} onOpenChange={google.setSetupOpen} setup={google.setup} />
    </Section>
  );
}

// ---------------------------------------------------------------------------
// Settings form — the dialog body (Radix unmounts content on close, so local
// state re-initializes from the persisted store on every open)
// ---------------------------------------------------------------------------

function SettingsForm() {
  const saved = useSettingsStore((s) => s.settings);
  const setSettings = useSettingsStore((s) => s.setSettings);
  const setOpen = useUiStore((s) => s.setSettingsOpen);

  const presetModels = PROVIDER_MODELS[saved.provider] ?? [];
  const initialModelIsCustom =
    saved.provider !== "nvidia" && !!saved.model && !presetModels.includes(saved.model);

  const [provider, setProvider] = useState<ProviderId>(saved.provider);
  const [apiKey, setApiKey] = useState(saved.apiKey);
  const [baseUrl, setBaseUrl] = useState(saved.baseUrl);
  const [model, setModel] = useState(
    saved.provider === "nvidia" && !presetModels.includes(saved.model)
      ? DEFAULT_MODEL_ID
      : initialModelIsCustom
        ? ""
        : saved.model,
  );
  const [customModel, setCustomModel] = useState(initialModelIsCustom ? saved.model : "");
  const [modelIsCustom, setModelIsCustom] = useState(initialModelIsCustom);
  const [deepThink, setDeepThink] = useState(saved.deepThink ?? true);

  const onProviderChange = (next: ProviderId) => {
    const nextModels = PROVIDER_MODELS[next] ?? [];
    setProvider(next);
    setBaseUrl(PROVIDER_BASE_URLS[next] ?? "");
    if (nextModels.length > 0) {
      setModel(nextModels[0]);
      setModelIsCustom(false);
      setCustomModel("");
    } else {
      setModel("");
      setModelIsCustom(false);
      setCustomModel("");
    }
  };

  const save = () => {
    const needsKey = PROVIDER_NEEDS_KEY[provider] ?? true;
    if (needsKey && !apiKey.trim()) {
      toast.error("API key is required for this provider");
      return;
    }
    if (provider === "custom" && !baseUrl.trim()) {
      toast.error("Base URL is required for a custom provider");
      return;
    }
    const finalModel =
      provider === "nvidia"
        ? model || DEFAULT_MODEL_ID
        : modelIsCustom
          ? customModel.trim()
          : model;
    if (!finalModel) {
      toast.error("Pick or enter a model");
      return;
    }
    setSettings({
      provider,
      apiKey: apiKey.trim(),
      baseUrl: baseUrl.trim(),
      model: finalModel,
      deepThink,
    });
    toast.success("Settings saved");
    setOpen(false);
  };

  return (
    <div className="flex max-h-[85dvh] flex-col">
      {/* Sticky header */}
      <motion.div
        initial={{ opacity: 0, y: -10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: EASE }}
        className="sticky top-0 z-10 shrink-0 border-b border-[var(--border)] bg-[var(--muted)]/95 px-5 pb-3 pt-5 backdrop-blur"
      >
        <DialogHeader>
          <DialogTitle className={cn("text-lg", TEXT)}>Settings</DialogTitle>
          <DialogDescription className={cn("text-[13px]", TEXT_MUTED)}>
            Model, instructions, projects and connected devices for Android Agent.
          </DialogDescription>
        </DialogHeader>
      </motion.div>

      {/* Scrollable body */}
      <div className="oc-scroll min-h-0 flex-1 space-y-8 overflow-y-auto px-5 py-5">
        <ModelSection
          provider={provider}
          onProviderChange={onProviderChange}
          apiKey={apiKey}
          onApiKeyChange={setApiKey}
          baseUrl={baseUrl}
          onBaseUrlChange={setBaseUrl}
          model={model}
          onModelChange={setModel}
          modelIsCustom={modelIsCustom}
          onModelIsCustomChange={setModelIsCustom}
          customModel={customModel}
          onCustomModelChange={setCustomModel}
          deepThink={deepThink}
          onDeepThinkChange={setDeepThink}
        />

        <AccountSection />

        <Section
          icon={PenLine}
          title="Your providers"
          description="Bring your own endpoint (chat-completions compatible) — models show up in the composer's model picker."
          delay={0.04}
        >
          <CustomProvidersCard />
        </Section>

        <InstructionsSection />

        <PersonalizationSection />

        <ProjectsSection />

        <Section
          icon={MonitorSmartphone}
          title="Devices"
          description="Connect your own computer so the agent can work on it with your permission."
          delay={0.16}
        >
          <LocalComputerCard />
        </Section>

        <Section
          icon={CloudCog}
          title="Cloud sandbox"
          description="Optionally give the agent a real cloud Linux VM (true root + apt + real runtimes) for deployments without a built-in VM."
          delay={0.18}
        >
          <CloudSandboxCard />
        </Section>
      </div>

      {/* Sticky footer */}
      <div className="sticky bottom-0 z-10 shrink-0 border-t border-[var(--border)] bg-[var(--muted)]/95 px-5 py-3 backdrop-blur">
        <div className="flex items-center justify-end gap-2">
          <motion.div whileHover={{ y: -1 }} whileTap={{ scale: 0.97 }} transition={springPop} className="inline-flex">
            <Button variant="outline" className={cn("h-9", BTN_OUTLINE)} onClick={() => setOpen(false)}>
              Close
            </Button>
          </motion.div>
          <motion.div whileTap={{ scale: 0.97 }} transition={{ type: "spring", stiffness: 520, damping: 32 }} className="inline-flex">
            <Button onClick={save} className={cn("h-9 gap-1.5", BTN_PRIMARY)}>
              <Save className="size-4" aria-hidden />
              Save
            </Button>
          </motion.div>
        </div>
      </div>
    </div>
  );
}

export function SettingsDialog() {
  const open = useUiStore((s) => s.settingsOpen);
  const setOpen = useUiStore((s) => s.setSettingsOpen);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        className="max-h-[85dvh] gap-0 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--muted)] p-0 text-[var(--foreground)] sm:max-w-xl"
      >
        {open && <SettingsForm />}
      </DialogContent>
    </Dialog>
  );
}

export default SettingsDialog;

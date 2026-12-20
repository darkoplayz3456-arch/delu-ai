"use client";

import { useCallback, useEffect, useState } from "react";
import { motion } from "framer-motion";
import { BrainCircuit, Check, Download, Eye, EyeOff, Info, KeyRound, Link2, Loader2, MonitorSmartphone, Plus, RefreshCw, Save, SlidersHorizontal, Trash2, Globe } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import type { CustomProvider, ProviderId } from "@/lib/types";
import { PROVIDER_BASE_URLS, PROVIDER_LABELS, PROVIDER_MODELS, PROVIDER_NEEDS_KEY } from "@/lib/models";
import { useSettingsStore, useUiStore } from "@/lib/store";
import { EASE, HoverLift, springSnappy } from "@/lib/motion";
import { EngineStatus } from "@/components/agent/EngineStatus";

const PROVIDER_ORDER: ProviderId[] = [
  "zai",
  "zai_api",
  "nvidia",
  "openai",
  "anthropic",
  "openrouter",
  "groq",
  "deepseek",
  "custom",
];

interface PcRow {
  code: string;
  name: string;
  connected: boolean;
  createdAt: string;
  lastSeen: string | null;
}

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

/** Local Computer — connect the user's own PC via the Android Agent Connector (token + script). */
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
        fetch("/api/pc/list"),
        fetch("/api/pc/token"),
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
        headers: { "Content-Type": "application/json" },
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
      const res = await fetch(`/api/pc/token?id=${encodeURIComponent(id)}`, { method: "DELETE" });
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
    <div className="space-y-3 rounded-lg border border-border/60 p-3">
      <div className="flex items-center gap-2">
        <MonitorSmartphone className="size-4 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">Local computer</p>
          <p className="text-xs text-muted-foreground">
            Run the Android Agent Connector on your PC and the agent can run commands, manage files, open apps — anything you can do, with your permission.
          </p>
        </div>
        <Button size="icon" variant="ghost" className="size-7 shrink-0" onClick={() => void load()} disabled={loading} aria-label="Refresh computers">
          <RefreshCw className={loading ? "size-3.5 animate-spin" : "size-3.5"} aria-hidden />
        </Button>
      </div>

      {!available && (
        <p className="rounded-md border border-amber-600/40 bg-amber-500/10 px-2.5 py-2 text-xs text-amber-700 dark:text-amber-400">
          The Local Computer bridge is offline in this deployment — PC control activates when the bridge service is running.
        </p>
      )}

      {/* Connected PCs */}
      {pcs && pcs.length > 0 && (
        <div className="space-y-1.5">
          {pcs.map((p) => (
            <div key={p.code} className="flex items-center gap-2 rounded-md border bg-card px-2.5 py-1.5">
              <span
                className={"size-2 shrink-0 rounded-full " + (p.connected ? "bg-emerald-500" : "bg-muted-foreground/40")}
                aria-hidden
              />
              <span className="min-w-0 flex-1 truncate text-sm">{p.name}</span>
              <span className={"shrink-0 text-[11px] " + (p.connected ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground")}>
                {p.connected ? "connected" : "offline"}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Create token */}
      <div className="flex items-center gap-2">
        <Input
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="PC name (e.g. Gaming rig)"
          className="h-8 flex-1 text-xs"
          aria-label="PC name for the new connector token"
        />
        <Button size="sm" className="h-8 shrink-0 gap-1.5" onClick={() => void createToken()} disabled={creating} aria-label="Create connector token">
          {creating ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Plus className="size-3.5" aria-hidden />}
          Create token
        </Button>
      </div>

      {/* Token list */}
      {tokens && tokens.length > 0 && (
        <div className="space-y-1.5">
          {tokens.map((t) => (
            <HoverLift
              key={t.id}
              lift={1.5}
              className="hover-glow space-y-1.5 rounded-md border bg-card px-2.5 py-2"
            >
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{t.name}</span>
                {t.lastUsedAt && (
                  <span className="shrink-0 text-[10px] text-muted-foreground">
                    last used {new Date(t.lastUsedAt).toLocaleDateString()}
                  </span>
                )}
                <Button size="icon" variant="ghost" className="size-7" onClick={() => void copyToken(t)} aria-label={`Copy token for ${t.name}`}>
                  {copiedId === t.id ? <Check className="size-3.5 text-emerald-500" aria-hidden /> : <KeyRound className="size-3.5" aria-hidden />}
                </Button>
                <Button size="icon" variant="ghost" className="size-7" onClick={() => void revokeToken(t.id)} aria-label={`Revoke token for ${t.name}`}>
                  <Trash2 className="size-3.5 text-destructive" aria-hidden />
                </Button>
              </div>
              <div className="flex items-center gap-1.5">
                <code className="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1 font-mono text-[11px]">
                  {revealed === t.token ? t.token : `${t.token.slice(0, 12)}…${t.token.slice(-4)}`}
                </code>
                <Button size="icon" variant="ghost" className="size-7" onClick={() => setRevealed(revealed === t.token ? null : t.token)} aria-label={revealed === t.token ? "Hide token" : "Reveal token"}>
                  {revealed === t.token ? <EyeOff className="size-3.5" aria-hidden /> : <Eye className="size-3.5" aria-hidden />}
                </Button>
                <a
                  href={`/api/pc/connector?token=${encodeURIComponent(t.token)}&name=${encodeURIComponent(t.name)}`}
                  download
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-primary px-2 text-[11px] font-medium text-primary-foreground transition-colors hover:bg-primary/90"
                  aria-label={`Download configured connector script for ${t.name}`}
                >
                  <Download className="size-3" aria-hidden />
                  script
                </a>
              </div>
            </HoverLift>
          ))}
        </div>
      )}

      {/* Downloads + instructions */}
      <div className="space-y-2 rounded-md border border-border/60 bg-muted/30 p-2.5">
        <p className="text-xs font-medium">1. Download the Android Agent Connector for your OS</p>
        <div className="flex flex-wrap gap-1.5">
          <a
            href="/downloads/Android-Agent-Connector-Setup.exe"
            download
            className="inline-flex h-7 items-center gap-1.5 rounded-md border bg-card px-2.5 text-xs font-medium transition-colors hover:border-primary/50 hover:text-foreground"
          >
            <Download className="size-3.5" aria-hidden />
            Windows (exe)
          </a>
          <a
            href="/downloads/android-agent-connector-macos"
            download
            className="inline-flex h-7 items-center gap-1.5 rounded-md border bg-card px-2.5 text-xs font-medium transition-colors hover:border-primary/50 hover:text-foreground"
          >
            <Download className="size-3.5" aria-hidden />
            macOS
          </a>
          <a
            href="/downloads/android-agent-connector-linux"
            download
            className="inline-flex h-7 items-center gap-1.5 rounded-md border bg-card px-2.5 text-xs font-medium transition-colors hover:border-primary/50 hover:text-foreground"
          >
            <Download className="size-3.5" aria-hidden />
            Linux
          </a>
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">
          2. Run it and paste your token (or download the pre-configured{" "}
          <span className="font-mono text-[11px]">script</span> next to a token above — then just{" "}
          <span className="font-mono text-[11px]">node script.mjs</span> with Node 22+). The connector connects instantly and
          shows <span className="text-emerald-600 dark:text-emerald-400">Connected</span> here. Ctrl+C to stop access any time;
          revoke a token to cut a lost device off.
        </p>
      </div>
    </div>
  );
}

/**
 * Your providers — anyone can connect ANY OpenAI-compatible API (LM Studio,
 * Ollama, vLLM, Together, Fireworks, a corporate gateway…). Stored locally,
 * used straight from the model picker.
 */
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

  const valid = baseUrl.trim().startsWith("http") && apiKey.trim() && models.trim() && label.trim();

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
  };

  const test = async () => {
    const firstModel = models.split(",")[0]?.trim();
    if (!baseUrl.trim().startsWith("http") || !apiKey.trim() || !firstModel) {
      toast.error("Enter base URL, key and a model first");
      return;
    }
    setTesting(true);
    try {
      const res = await fetch("/api/providers/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ baseUrl: baseUrl.trim(), apiKey: apiKey.trim(), model: firstModel }),
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; reply?: string; error?: string } | null;
      if (data?.ok) {
        toast.success(`Works — ${firstModel} replied: ${data.reply?.slice(0, 60) ?? "ok"}`);
      } else {
        toast.error(data?.error ?? "Test failed");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Test failed");
    } finally {
      setTesting(false);
    }
  };

  const applyNow = (p: CustomProvider) => {
    setSettings({ provider: "custom", baseUrl: p.baseUrl, apiKey: p.apiKey, model: p.models[0] ?? "" });
    toast.success(`Switched to ${p.label} (${p.models[0] ?? "first model"})`);
  };

  return (
    <div className="space-y-3 rounded-lg border border-border/60 p-3">
      <div className="flex items-center gap-2">
        <Globe className="size-4 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">Your providers</p>
          <p className="text-xs text-muted-foreground">
            Connect any OpenAI-compatible API — LM Studio, Ollama, vLLM, Together, your own gateway. Stored on this device.
          </p>
        </div>
        <Button
          size="sm"
          variant={adding ? "outline" : "default"}
          className="h-8 shrink-0 gap-1.5"
          onClick={() => setAdding((v) => !v)}
          aria-label={adding ? "Cancel adding provider" : "Add a provider"}
        >
          {adding ? null : <Plus className="size-3.5" aria-hidden />}
          {adding ? "Cancel" : "Add"}
        </Button>
      </div>

      {adding && (
        <div className="space-y-2 rounded-md border bg-muted/30 p-2.5">
          <Input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Name — e.g. My gateway / LM Studio"
            className="h-8 text-xs"
            aria-label="Provider name"
          />
          <Input
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="Base URL — https://host:port/v1"
            className="h-8 text-xs"
            autoComplete="off"
            aria-label="Provider base URL"
          />
          <Input
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            type="password"
            placeholder="API key (any value if the endpoint needs none)"
            className="h-8 text-xs"
            autoComplete="off"
            aria-label="Provider API key"
          />
          <Input
            value={models}
            onChange={(e) => setModels(e.target.value)}
            placeholder="Models — comma separated, e.g. llama-3.3-70b, qwen3-32b"
            className="h-8 text-xs"
            aria-label="Provider models"
          />
          <div className="flex items-center gap-2 pt-0.5">
            <Button size="sm" variant="outline" className="h-7 gap-1.5" onClick={() => void test()} disabled={testing}>
              {testing ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <RefreshCw className="size-3.5" aria-hidden />}
              Test connection
            </Button>
            <Button size="sm" className="ml-auto h-7 gap-1.5" onClick={save} disabled={!valid}>
              <Plus className="size-3.5" aria-hidden />
              Save provider
            </Button>
          </div>
        </div>
      )}

      {customProviders.length > 0 && (
        <div className="space-y-1.5">
          {customProviders.map((p) => (
            <HoverLift
              key={p.id}
              lift={1.5}
              className="hover-glow flex items-center gap-2 rounded-md border bg-card px-2.5 py-2"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{p.label}</span>
                <span className="block truncate font-mono text-[11px] text-muted-foreground">
                  {p.baseUrl} · {p.models.length} model{p.models.length === 1 ? "" : "s"}
                </span>
              </span>
              <Button size="sm" variant="outline" className="h-7 shrink-0" onClick={() => applyNow(p)}>
                Use
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className="size-7 shrink-0"
                onClick={() => {
                  removeCustomProvider(p.id);
                  toast.success(`Removed ${p.label}`);
                }}
                aria-label={`Remove provider ${p.label}`}
              >
                <Trash2 className="size-3.5 text-destructive" aria-hidden />
              </Button>
            </HoverLift>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Rendered inside the DialogContent. Radix unmounts content on close, so the
 * form re-initializes from the persisted store each time the dialog opens —
 * no effects needed.
 */
function SettingsForm() {
  const saved = useSettingsStore((s) => s.settings);
  const setSettings = useSettingsStore((s) => s.setSettings);
  const setOpen = useUiStore((s) => s.setSettingsOpen);

  const initialModelIsCustom =
    !!saved.model && !(PROVIDER_MODELS[saved.provider] ?? []).includes(saved.model);

  const [provider, setProvider] = useState<ProviderId>(saved.provider);
  const [apiKey, setApiKey] = useState(saved.apiKey);
  const [baseUrl, setBaseUrl] = useState(saved.baseUrl);
  const [model, setModel] = useState(initialModelIsCustom ? "" : saved.model);
  const [customModel, setCustomModel] = useState(initialModelIsCustom ? saved.model : "");
  const [modelIsCustom, setModelIsCustom] = useState(initialModelIsCustom);
  const [showKey, setShowKey] = useState(false);
  const [deepThink, setDeepThink] = useState(saved.deepThink ?? true);

  const presetModels = PROVIDER_MODELS[provider] ?? [];
  const presetBaseUrl = PROVIDER_BASE_URLS[provider] ?? "";
  const needsKey = PROVIDER_NEEDS_KEY[provider] ?? true;
  const isBuiltIn = provider === "zai";

  const onProviderChange = (value: string) => {
    const next = value as ProviderId;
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
    if (needsKey && !apiKey.trim()) {
      toast.error("API key is required for this provider");
      return;
    }
    if (provider === "custom" && !baseUrl.trim()) {
      toast.error("Base URL is required for a custom provider");
      return;
    }
    const finalModel = modelIsCustom ? customModel.trim() : model;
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
    <>
      <DialogHeader>
        <DialogTitle>Model settings</DialogTitle>
        <DialogDescription>
          Choose which engine powers Android Agent. Works out of the box with no
          key, bring your own for more models, or add your own provider entirely.
        </DialogDescription>
      </DialogHeader>

      <motion.div
        className="space-y-5"
        initial={{ opacity: 0, y: 18 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: EASE }}
      >
        {/* Provider */}
        <div className="space-y-2">
          <Label htmlFor="settings-provider" className="flex items-center gap-1.5">
            <SlidersHorizontal className="size-3.5" aria-hidden />
            Provider
          </Label>
          <Select value={provider} onValueChange={onProviderChange}>
            <SelectTrigger id="settings-provider" className="w-full" aria-label="Provider">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PROVIDER_ORDER.map((p) => (
                <SelectItem key={p} value={p}>
                  {p === "zai"
                    ? "Android Agent engine — no key required (default)"
                    : PROVIDER_LABELS[p]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {isBuiltIn && (
          <>
            <div className="flex items-start gap-2.5 rounded-lg border border-primary/30 bg-primary/10 p-3 text-sm">
              <Info className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
              <div className="min-w-0 flex-1 space-y-1.5">
                <p className="text-muted-foreground">
                  Runs on the GLM flagship model automatically — no configuration,
                  no API key. For explicit model selection (GPT, Claude, Llama,
                  DeepSeek…) pick another provider below.
                </p>
                <EngineStatus />
              </div>
            </div>

            {/* Deep Think toggle (built-in engine) */}
            <HoverLift
              lift={1.5}
              className="hover-glow flex items-center justify-between gap-4 rounded-lg border border-border/60 p-3"
            >
              <div className="flex items-start gap-2.5">
                <BrainCircuit className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                <div>
                  <Label htmlFor="settings-deep-think" className="text-sm font-medium">
                    Deep Think
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    GLM reasons before every step — much stronger planning,
                    research and multi-agent coordination.
                  </p>
                </div>
              </div>
              <Switch
                id="settings-deep-think"
                checked={deepThink}
                onCheckedChange={setDeepThink}
                aria-label="Toggle Deep Think reasoning mode"
              />
            </HoverLift>
          </>
        )}

        {provider === "zai_api" && (
          <div className="flex items-start gap-2.5 rounded-lg border border-primary/30 bg-primary/10 p-3 text-sm">
            <Info className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
            <p className="text-muted-foreground">
              Uses your Z.ai API key for real GLM model switching (GLM-4.6,
              GLM-4.5-Air, GLM-4.5-Flash…). Get a key at{" "}
              <a
                href="https://z.ai/model-api"
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-primary underline underline-offset-2"
              >
                z.ai/model-api
              </a>
              .
            </p>
          </div>
        )}

        {!isBuiltIn && (
          <>
            {/* API key */}
            <div className="space-y-2">
              <Label htmlFor="settings-api-key" className="flex items-center gap-1.5">
                <KeyRound className="size-3.5" aria-hidden />
                API key <span className="text-destructive">*</span>
              </Label>
              <div className="relative">
                <Input
                  id="settings-api-key"
                  type={showKey ? "text" : "password"}
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="sk-..."
                  autoComplete="off"
                  className="pr-10"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="absolute right-1 top-1/2 size-7 -translate-y-1/2"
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

            {/* Base URL */}
            <div className="space-y-2">
              <Label htmlFor="settings-base-url" className="flex items-center gap-1.5">
                <Link2 className="size-3.5" aria-hidden />
                Base URL
              </Label>
              <Input
                id="settings-base-url"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder={presetBaseUrl || "https://your-endpoint.example.com/v1"}
                autoComplete="off"
              />
            </div>

            {/* Model */}
            <div className="space-y-2">
              <Label htmlFor="settings-model">Model</Label>
              {presetModels.length > 0 && !modelIsCustom ? (
                <Select
                  value={model || presetModels[0]}
                  onValueChange={(v) => {
                    if (v === "__custom__") {
                      setModelIsCustom(true);
                      setModel("");
                    } else {
                      setModel(v);
                    }
                  }}
                >
                  <SelectTrigger id="settings-model" className="w-full" aria-label="Model">
                    <SelectValue placeholder="Select a model" />
                  </SelectTrigger>
                  <SelectContent>
                    {presetModels.map((m) => (
                      <SelectItem key={m} value={m}>
                        {m}
                      </SelectItem>
                    ))}
                    <SelectItem value="__custom__">custom…</SelectItem>
                  </SelectContent>
                </Select>
              ) : (
                <Input
                  value={modelIsCustom ? customModel : model}
                  onChange={(e) => {
                    setModelIsCustom(true);
                    setCustomModel(e.target.value);
                  }}
                  placeholder="e.g. my-org/my-model-id"
                  aria-label="Custom model id"
                />
              )}
            </div>
          </>
        )}
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 18 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: EASE, delay: 0.05 }}
      >
        <CustomProvidersCard />
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 18 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: EASE, delay: 0.07 }}
      >
        <LocalComputerCard />
      </motion.div>

      <Separator />

      <motion.div
        initial={{ opacity: 0, y: 18 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: EASE, delay: 0.1 }}
      >
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <motion.div whileTap={{ scale: 0.97 }} transition={springSnappy} className="inline-flex">
            <Button onClick={save} className="gap-1.5">
              <Save className="size-4" aria-hidden />
              Save
            </Button>
          </motion.div>
        </DialogFooter>
      </motion.div>
    </>
  );
}

export function SettingsDialog() {
  const open = useUiStore((s) => s.settingsOpen);
  const setOpen = useUiStore((s) => s.setSettingsOpen);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
        {open && <SettingsForm />}
      </DialogContent>
    </Dialog>
  );
}

export default SettingsDialog;

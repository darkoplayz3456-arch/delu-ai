"use client";

import { useCallback, useEffect, useState } from "react";
import { BrainCircuit, Download, Eye, EyeOff, Info, KeyRound, Link2, Loader2, MonitorSmartphone, Plus, RefreshCw, Save, SlidersHorizontal } from "lucide-react";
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
import type { ProviderId } from "@/lib/types";
import { PROVIDER_BASE_URLS, PROVIDER_LABELS, PROVIDER_MODELS, PROVIDER_NEEDS_KEY } from "@/lib/models";
import { useSettingsStore, useUiStore } from "@/lib/store";

const PROVIDER_ORDER: ProviderId[] = [
  "zai",
  "zai_api",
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

/** Local Computer — pair the user's own PC so the agent can act on it. */
function LocalComputerCard() {
  const [pcs, setPcs] = useState<PcRow[] | null>(null);
  const [available, setAvailable] = useState(true);
  const [loading, setLoading] = useState(false);
  const [pairing, setPairing] = useState(false);
  const [newCode, setNewCode] = useState<{ code: string; name: string } | null>(null);
  const [pcName, setPcName] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/pc/list");
      if (!res.ok) throw new Error("Could not list computers");
      const data = (await res.json()) as { pcs: PcRow[]; available: boolean };
      setPcs(data.pcs);
      setAvailable(data.available);
    } catch {
      setAvailable(false);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const pair = async () => {
    setPairing(true);
    try {
      const res = await fetch("/api/pc/pair", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: pcName.trim() || "My PC" }),
      });
      const data = (await res.json()) as { code?: string; name?: string; error?: string };
      if (!res.ok || !data.code) throw new Error(data.error ?? "Pairing failed");
      setNewCode({ code: data.code, name: data.name ?? "My PC" });
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Pairing failed");
    } finally {
      setPairing(false);
    }
  };

  return (
    <div className="space-y-3 rounded-lg border border-border/60 p-3">
      <div className="flex items-center gap-2">
        <MonitorSmartphone className="size-4 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">Local computer</p>
          <p className="text-xs text-muted-foreground">
            Give the agent real access to your own PC — files, commands, installs — while the connector runs.
          </p>
        </div>
        <Button size="icon" variant="ghost" className="size-7 shrink-0" onClick={() => void load()} disabled={loading} aria-label="Refresh computers">
          <RefreshCw className={loading ? "size-3.5 animate-spin" : "size-3.5"} aria-hidden />
        </Button>
      </div>

      {!available && pcs && pcs.length === 0 && (
        <p className="rounded-md border border-amber-600/40 bg-amber-500/10 px-2.5 py-2 text-xs text-amber-700 dark:text-amber-400">
          Local bridge is offline in this deployment — PC control works when the Delu Ai bridge is running.
        </p>
      )}

      {pcs && pcs.length > 0 && (
        <div className="space-y-1.5">
          {pcs.map((p) => (
            <div key={p.code} className="flex items-center gap-2 rounded-md border bg-card px-2.5 py-1.5">
              <span
                className={"size-2 shrink-0 rounded-full " + (p.connected ? "bg-emerald-500" : "bg-muted-foreground/40")}
                aria-hidden
              />
              <span className="min-w-0 flex-1 truncate text-sm">{p.name}</span>
              <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{p.code}</span>
              <span className={"shrink-0 text-[11px] " + (p.connected ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground")}>
                {p.connected ? "connected" : "offline"}
              </span>
            </div>
          ))}
        </div>
      )}

      {newCode ? (
        <div className="space-y-2 rounded-md border border-primary/40 bg-primary/10 p-2.5">
          <p className="text-xs text-muted-foreground">
            1. Download the connector · 2. Run it on your PC (<code className="font-mono">bun delu-connector.mjs</code> or <code className="font-mono">node delu-connector.mjs</code>, Node 22+) · 3. It connects automatically. Stop the script (Ctrl+C) any time to revoke access.
          </p>
          <div className="flex items-center gap-2">
            <span className="rounded-md bg-background px-2 py-1 font-mono text-sm font-semibold tracking-widest">{newCode.code}</span>
            <a
              href={`/api/pc/connector?code=${encodeURIComponent(newCode.code)}&name=${encodeURIComponent(newCode.name)}`}
              download
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90"
              aria-label="Download connector script"
            >
              <Download className="size-3.5" aria-hidden />
              Download connector
            </a>
            <Button size="sm" variant="ghost" className="ml-auto h-8" onClick={() => setNewCode(null)} aria-label="Done with pairing">
              Done
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <Input
            value={pcName}
            onChange={(e) => setPcName(e.target.value)}
            placeholder="PC name (e.g. Gaming rig)"
            className="h-8 flex-1 text-xs"
            aria-label="PC name"
          />
          <Button size="sm" className="h-8 shrink-0 gap-1.5" onClick={() => void pair()} disabled={pairing} aria-label="Pair a new computer">
            {pairing ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Plus className="size-3.5" aria-hidden />}
            Pair PC
          </Button>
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
          Choose which engine powers Delu Ai. Works out of the box with no
          key, or bring your own for more models.
        </DialogDescription>
      </DialogHeader>

      <div className="space-y-5">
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
                    ? "Delu Ai engine — no key required (default)"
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
              <p className="text-muted-foreground">
                Runs on the GLM flagship model automatically — no configuration,
                no API key. For explicit model selection (GPT, Claude, Llama,
                DeepSeek…) pick another provider below.
              </p>
            </div>

            {/* Deep Think toggle (built-in engine) */}
            <div className="flex items-center justify-between gap-4 rounded-lg border border-border/60 p-3">
              <div className="flex items-start gap-2.5">
                <BrainCircuit className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                <div>
                  <Label htmlFor="settings-deep-think" className="text-sm font-medium">
                    Deep Think
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    GLM reasons before every step — much stronger planning and
                    research. Costs 16 credits per run instead of 10.
                  </p>
                </div>
              </div>
              <Switch
                id="settings-deep-think"
                checked={deepThink}
                onCheckedChange={setDeepThink}
                aria-label="Toggle Deep Think reasoning mode"
              />
            </div>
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
      </div>

      <LocalComputerCard />

      <Separator />

      <DialogFooter>
        <Button variant="outline" onClick={() => setOpen(false)}>
          Cancel
        </Button>
        <Button onClick={save} className="gap-1.5">
          <Save className="size-4" aria-hidden />
          Save
        </Button>
      </DialogFooter>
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

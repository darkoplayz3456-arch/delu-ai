"use client";

import { useState } from "react";
import { BrainCircuit, Eye, EyeOff, Info, KeyRound, Link2, Save, SlidersHorizontal } from "lucide-react";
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

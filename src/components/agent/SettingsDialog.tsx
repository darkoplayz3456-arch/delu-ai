"use client";

import { useState } from "react";
import { Eye, EyeOff, Info, KeyRound, Link2, Save, SlidersHorizontal } from "lucide-react";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import type { ProviderId } from "@/lib/types";
import { useSettingsStore, useUiStore } from "@/lib/store";

interface ProviderPreset {
  id: ProviderId;
  label: string;
  baseUrl: string;
  models: string[];
  needsKey: boolean;
}

const PROVIDERS: ProviderPreset[] = [
  {
    id: "zai",
    label: "Built-in Z.ai engine",
    baseUrl: "",
    models: [],
    needsKey: false,
  },
  {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    models: ["gpt-4o", "gpt-4o-mini", "gpt-4.1", "o4-mini"],
    needsKey: true,
  },
  {
    id: "anthropic",
    label: "Anthropic",
    baseUrl: "https://api.anthropic.com",
    models: [
      "claude-sonnet-4-20250514",
      "claude-opus-4-20250514",
      "claude-3-7-sonnet-latest",
      "claude-3-5-haiku-latest",
    ],
    needsKey: true,
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    models: [
      "openai/gpt-4o",
      "anthropic/claude-sonnet-4",
      "google/gemini-2.5-flash",
      "deepseek/deepseek-chat",
    ],
    needsKey: true,
  },
  {
    id: "groq",
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    models: ["llama-3.3-70b-versatile", "meta-llama/llama-4-scout-17b-16e-instruct"],
    needsKey: true,
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    models: ["deepseek-chat", "deepseek-reasoner"],
    needsKey: true,
  },
  {
    id: "custom",
    label: "Custom (OpenAI-compatible)",
    baseUrl: "",
    models: [],
    needsKey: true,
  },
];

function presetFor(id: ProviderId): ProviderPreset {
  return PROVIDERS.find((p) => p.id === id) ?? PROVIDERS[PROVIDERS.length - 1];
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
    !!saved.model && !presetFor(saved.provider).models.includes(saved.model);

  const [provider, setProvider] = useState<ProviderId>(saved.provider);
  const [apiKey, setApiKey] = useState(saved.apiKey);
  const [baseUrl, setBaseUrl] = useState(saved.baseUrl);
  const [model, setModel] = useState(initialModelIsCustom ? "" : saved.model);
  const [customModel, setCustomModel] = useState(initialModelIsCustom ? saved.model : "");
  const [modelIsCustom, setModelIsCustom] = useState(initialModelIsCustom);
  const [showKey, setShowKey] = useState(false);

  const preset = presetFor(provider);
  const isZai = provider === "zai";

  const onProviderChange = (value: string) => {
    const next = value as ProviderId;
    const nextPreset = presetFor(next);
    setProvider(next);
    setBaseUrl(nextPreset.baseUrl);
    if (nextPreset.models.length > 0) {
      setModel(nextPreset.models[0]);
      setModelIsCustom(false);
      setCustomModel("");
    } else {
      setModel("");
      setModelIsCustom(false);
      setCustomModel("");
    }
  };

  const save = () => {
    if (preset.needsKey && !apiKey.trim()) {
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
    });
    toast.success("Settings saved");
    setOpen(false);
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Model settings</DialogTitle>
        <DialogDescription>
          Choose which engine powers the agent. Works out of the box, or bring
          your own key.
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
              {PROVIDERS.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.id === "zai"
                    ? "Built-in Z.ai engine — no key required (default)"
                    : p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {isZai && (
          <div className="flex items-start gap-2.5 rounded-lg border border-primary/30 bg-primary/10 p-3 text-sm">
            <Info className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
            <p className="text-muted-foreground">
              Runs on the built-in engine with no configuration. Image analysis
              works best with your own OpenAI or Anthropic key.
            </p>
          </div>
        )}

        {!isZai && (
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
                placeholder={preset.baseUrl || "https://your-endpoint.example.com/v1"}
                autoComplete="off"
              />
            </div>

            {/* Model */}
            <div className="space-y-2">
              <Label htmlFor="settings-model">Model</Label>
              {preset.models.length > 0 && !modelIsCustom ? (
                <Select
                  value={model || preset.models[0]}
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
                    {preset.models.map((m) => (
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

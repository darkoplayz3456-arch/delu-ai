"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { GlowRing, scaleIn, slideInLeft, springSnappy } from "@/lib/motion";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ExternalLink,
  Github,
  Link2,
  Loader2,
  Mail,
  Plug,
  RefreshCw,
  Search,
  Unplug,
  icons,
} from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/lib/store";

// ---------------------------------------------------------------------------
// API contract (GET / POST / DELETE /api/plugins)
// ---------------------------------------------------------------------------

interface PluginField {
  name: string;
  label: string;
  placeholder?: string;
  secret?: boolean;
  connector?: "google" | "github";
}

interface PluginAction {
  id: string;
  name: string;
  description: string;
}

interface PluginCatalogItem {
  id: string;
  name: string;
  category: string;
  description: string;
  icon: string;
  docsUrl: string;
  keyless: boolean;
  connector?: "google" | "github";
  fields: PluginField[];
  actions: PluginAction[];
}

interface PluginConfiguredEntry {
  enabled: boolean;
  updatedAt: string;
}

type BusyAction = "save" | "disable" | "remove" | null;

// ---------------------------------------------------------------------------
// Connected accounts (one-click OAuth — zero secrets to paste)
// ---------------------------------------------------------------------------

type ConnectorProviderId = "google" | "github";

interface ConnectorAccount {
  provider: string;
  connected: boolean;
  label?: string | null;
  scopes?: string | null;
  createdAt?: string;
}

/** The deployment's OAuth apps hold the secrets; these are the user-facing cards. */
const CONNECTOR_PROVIDER_META: Record<
  ConnectorProviderId,
  { name: string; blurb: string; scopeNote: string }
> = {
  google: {
    name: "Google / Gmail",
    blurb: "Gmail, Calendar, Drive & Sheets for the agent",
    scopeNote: "gmail.readonly · gmail.send · calendar.readonly · userinfo.email",
  },
  github: {
    name: "GitHub",
    blurb: "Repos, issues, PRs and gists via the GitHub plugin",
    scopeNote: "repo · read:user",
  },
};

/** Plugin ids the executor can power from a connected account (mirrors connectorProviderForPlugin). */
const CONNECTOR_BY_PLUGIN: Record<string, ConnectorProviderId> = {
  github: "github",
  gmail: "google",
  google_calendar: "google",
  google_drive: "google",
  google_sheets: "google",
};

function connectorForPlugin(
  plugin: { id: string; connector?: "google" | "github" },
): ConnectorProviderId | null {
  return plugin.connector ?? CONNECTOR_BY_PLUGIN[plugin.id] ?? null;
}

/** Provider card icon (lucide) for a connector provider. */
function ConnectorIcon({ provider, className }: { provider: ConnectorProviderId; className?: string }) {
  const Icon = provider === "github" ? Github : Mail;
  return <Icon className={className} aria-hidden />;
}

/** Resolve a catalog icon name ("Github", "Slack"…) to a lucide icon with a safe fallback. */
function PluginIcon({ name, className }: { name: string; className?: string }) {
  const Icon = icons[name as keyof typeof icons] ?? Plug;
  return <Icon className={className} aria-hidden />;
}

/**
 * Plugins manager — 100+ integrations (GitHub, Gmail, Slack, …). Controlled by
 * the UI store so it can be opened from the sidebar (or anywhere else). The
 * detail view (auth form) swaps in inside the same dialog, like a drill-down.
 */
export function PluginsView() {
  const open = useUiStore((s) => s.pluginsOpen);
  const onOpenChange = useUiStore((s) => s.setPluginsOpen);

  const [catalog, setCatalog] = useState<PluginCatalogItem[] | null>(null);
  const [configured, setConfigured] = useState<Record<string, PluginConfiguredEntry>>({});
  const [connectors, setConnectors] = useState<{
    accounts: ConnectorAccount[];
    configured: Record<ConnectorProviderId, boolean>;
  } | null>(null);
  const [connectorBusy, setConnectorBusy] = useState<ConnectorProviderId | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string | null>(null); // null = "All"
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<BusyAction>(null);
  const [searchFocused, setSearchFocused] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [pluginsRes, connectorsRes] = await Promise.all([
        fetch("/api/plugins", { cache: "no-store" }),
        fetch("/api/connectors", { cache: "no-store" }).catch(() => null),
      ]);
      if (!pluginsRes.ok) throw new Error(`Could not load plugins (HTTP ${pluginsRes.status})`);
      const data = (await pluginsRes.json()) as {
        catalog: PluginCatalogItem[];
        configured: Record<string, PluginConfiguredEntry>;
      };
      setCatalog(data.catalog ?? []);
      setConfigured(data.configured ?? {});
      if (connectorsRes && connectorsRes.ok) {
        const cData = (await connectorsRes.json()) as {
          accounts: ConnectorAccount[];
          configured: Record<ConnectorProviderId, boolean>;
        };
        setConnectors({ accounts: cData.accounts ?? [], configured: cData.configured ?? { google: false, github: false } });
      } else {
        setConnectors({ accounts: [], configured: { google: false, github: false } });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load plugins");
    } finally {
      setLoading(false);
    }
  }, []);

  // Load on every open so connection state stays fresh.
  useEffect(() => {
    if (!open) return;
    void load();
  }, [open, load]);

  // Fresh start on each open.
  useEffect(() => {
    if (open) return;
    setSelectedId(null);
    setQuery("");
    setCategory(null);
    setDraft({});
    setBusy(null);
    setError(null);
  }, [open]);

  const categories = useMemo(() => {
    if (!catalog) return [] as { name: string; count: number }[];
    const counts = new Map<string, number>();
    for (const p of catalog) counts.set(p.category, (counts.get(p.category) ?? 0) + 1);
    return Array.from(counts, ([name, count]) => ({ name, count }));
  }, [catalog]);

  const shown = useMemo(() => {
    if (!catalog) return [];
    const q = query.trim().toLowerCase();
    return catalog.filter((p) => {
      if (category && p.category !== category) return false;
      if (!q) return true;
      return p.name.toLowerCase().includes(q) || p.description.toLowerCase().includes(q);
    });
  }, [catalog, category, query]);

  const plugin = useMemo(
    () => catalog?.find((p) => p.id === selectedId) ?? null,
    [catalog, selectedId],
  );

  const configuredCount = useMemo(() => Object.keys(configured).length, [configured]);

  const connectedByProvider = useMemo(() => {
    const map = new Map<string, ConnectorAccount>();
    for (const acc of connectors?.accounts ?? []) {
      if (acc.connected) map.set(acc.provider, acc);
    }
    return map;
  }, [connectors]);

  const connectedProviderForPlugin = (p: PluginCatalogItem): ConnectorProviderId | null => {
    const provider = connectorForPlugin(p);
    return provider && connectedByProvider.has(provider) ? provider : null;
  };

  const disconnectProvider = async (provider: ConnectorProviderId) => {
    setConnectorBusy(provider);
    try {
      const res = await fetch(`/api/connectors/${provider}`, { method: "DELETE" });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? "Could not disconnect account");
      }
      toast.success(`${CONNECTOR_PROVIDER_META[provider].name} disconnected — tokens removed`);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not disconnect account");
    } finally {
      setConnectorBusy(null);
    }
  };

  const openDetail = (p: PluginCatalogItem) => {
    setSelectedId(p.id);
    setDraft({});
  };

  const backToList = () => {
    setSelectedId(null);
    setDraft({});
  };

  const resetFilters = () => {
    setQuery("");
    setCategory(null);
  };

  // --- Mutations ------------------------------------------------------------

  const save = async () => {
    if (!plugin) return;
    setBusy("save");
    try {
      const keys = plugin.keyless
        ? {}
        : Object.fromEntries(
            plugin.fields
              .map((f) => [f.name, (draft[f.name] ?? "").trim()] as const)
              .filter(([, v]) => v !== ""),
          );
      if (!plugin.keyless && Object.keys(keys).length === 0 && !connectedProviderForPlugin(plugin)) {
        toast.error(`${plugin.name} needs at least one key — paste it, or connect the account above and skip keys entirely`);
        return;
      }
      const res = await fetch("/api/plugins", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pluginId: plugin.id, keys, enabled: true }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? "Could not connect plugin");
      }
      toast.success(`${plugin.name} connected — K K Cloud can use it now`);
      await load();
      backToList();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not connect plugin");
    } finally {
      setBusy(null);
    }
  };

  // Disable keeps stored keys server-side — the API accepts enabled-only bodies.
  const disable = async () => {
    if (!plugin) return;
    setBusy("disable");
    try {
      const res = await fetch("/api/plugins", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pluginId: plugin.id, enabled: false }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? "Could not disable plugin");
      }
      toast.success(`${plugin.name} disabled — keys kept for later`);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not disable plugin");
    } finally {
      setBusy(null);
    }
  };

  const removeKey = async () => {
    if (!plugin) return;
    setBusy("remove");
    try {
      const res = await fetch(`/api/plugins?pluginId=${encodeURIComponent(plugin.id)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? "Could not remove key");
      }
      toast.success(`${plugin.name} disconnected — key removed`);
      await load();
      backToList();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not remove key");
    } finally {
      setBusy(null);
    }
  };

  const connectionBadge = (id: string) => {
    const cfg = configured[id];
    if (!cfg) return null;
    if (!cfg.enabled) {
      return (
        <Badge variant="outline" className="border-border px-1.5 py-0 text-[10px] text-muted-foreground">
          Disabled
        </Badge>
      );
    }
    return (
      <Badge variant="outline" className="border-emerald-500/40 px-1.5 py-0 text-[10px] text-emerald-500">
        Connected
      </Badge>
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden sm:max-w-3xl">
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: "easeOut" }}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Plug className="size-4.5 text-primary" aria-hidden />
              <span className="text-lg font-semibold">Plugins</span>
              <Badge variant="secondary" className="ml-1">
                100+ integrations
              </Badge>
            </DialogTitle>
            <DialogDescription>
              Connect the tools K K Cloud operates for you. Your keys stay on your account.
            </DialogDescription>
          </DialogHeader>
        </motion.div>

        {plugin ? (
          // ------------------------ Detail / auth view ------------------------
          <>
            <motion.div
              initial={{ opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              transition={springSnappy}
              className="flex items-center justify-between"
            >
              <motion.span whileHover={{ x: -2 }} whileTap={{ scale: 0.96 }} className="inline-flex">
                <Button
                  variant="ghost"
                  size="sm"
                  className="-ml-2 h-7 px-2 text-muted-foreground hover:text-foreground"
                  onClick={backToList}
                >
                  <ArrowLeft className="size-3.5" aria-hidden />
                  All plugins
                </Button>
              </motion.span>
            </motion.div>

            <ScrollArea className="min-h-0 flex-1 pr-2">
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ ...springSnappy, delay: 0.04 }}
                className="space-y-4 py-1"
              >
                <div className="flex items-start gap-3">
                  <motion.span
                    initial={{ scale: 0.5, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ ...springSnappy, delay: 0.08 }}
                    className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/10"
                  >
                    <PluginIcon name={plugin.icon} className="size-5 text-primary" />
                  </motion.span>
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
                      {plugin.name}
                      {plugin.keyless ? (
                        <Badge variant="outline" className="border-emerald-500/40 px-1.5 py-0 text-[10px] text-emerald-500">
                          Instant
                        </Badge>
                      ) : (
                        <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                          API key
                        </Badge>
                      )}
                      {connectorForPlugin(plugin) && (
                        <Badge
                          variant="outline"
                          className={cn(
                            "px-1.5 py-0 text-[10px]",
                            connectedProviderForPlugin(plugin)
                              ? "border-emerald-500/40 text-emerald-500"
                              : "text-muted-foreground",
                          )}
                        >
                          {connectedProviderForPlugin(plugin) ? "Use connected account" : "OAuth"}
                        </Badge>
                      )}
                      {connectionBadge(plugin.id)}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">{plugin.description}</p>
                    <a
                      href={plugin.docsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                    >
                      Documentation
                      <ExternalLink className="size-3" aria-hidden />
                    </a>
                  </div>
                </div>

                {plugin.actions.length > 0 && (
                  <div>
                    <p className="text-[11px] font-medium text-muted-foreground">
                      What K K Cloud can do with it
                    </p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {plugin.actions.map((a, i) => (
                        <motion.span
                          key={a.id}
                          title={a.description}
                          initial={{ opacity: 0, scale: 0.85 }}
                          animate={{ opacity: 1, scale: 1 }}
                          transition={{ duration: 0.25, delay: Math.min(i * 0.04, 0.35) }}
                          whileHover={{ y: -2 }}
                          className="rounded-full border bg-card px-2 py-0.5 text-[10px] text-muted-foreground"
                        >
                          {a.name}
                        </motion.span>
                      ))}
                    </div>
                  </div>
                )}

                <motion.div
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ ...springSnappy, delay: 0.12 }}
                  className="rounded-xl border bg-card p-3"
                >
                  <p className="text-xs font-medium">Authentication</p>
                  {connectorForPlugin(plugin) && (
                    <p className="mt-2 flex items-start gap-1.5 text-xs text-muted-foreground">
                      <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-500" aria-hidden />
                      {connectedProviderForPlugin(plugin) ? (
                        <span>
                          Using your connected{" "}
                          {CONNECTOR_PROVIDER_META[connectorForPlugin(plugin)!].name} account — no token
                          needed. A pasted key below would override it.
                        </span>
                      ) : (
                        <span>
                          Nothing to paste: connect your{" "}
                          {CONNECTOR_PROVIDER_META[connectorForPlugin(plugin)!].name} account once in
                          Connected accounts above (OAuth) and this plugin works instantly. A pasted
                          key is optional.
                        </span>
                      )}
                    </p>
                  )}
                  {plugin.keyless ? (
                    <p className="mt-2 flex items-center gap-1.5 text-xs text-emerald-500">
                      <CheckCircle2 className="size-3.5 shrink-0" aria-hidden />
                      No key needed — just enable it.
                    </p>
                  ) : (
                    <div className="mt-2 space-y-3">
                      {plugin.fields.map((f, i) => (
                        <motion.div
                          key={f.name}
                          initial={{ opacity: 0, y: 8 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ duration: 0.3, delay: Math.min(i * 0.06, 0.35) }}
                          className="space-y-1.5"
                        >
                          <Label htmlFor={`plugin-field-${plugin.id}-${f.name}`} className="text-xs">
                            {f.label}
                          </Label>
                          <Input
                            id={`plugin-field-${plugin.id}-${f.name}`}
                            type={f.secret ? "password" : "text"}
                            placeholder={f.placeholder}
                            value={draft[f.name] ?? ""}
                            onChange={(e) => setDraft((d) => ({ ...d, [f.name]: e.target.value }))}
                            autoComplete="off"
                            aria-label={f.label}
                          />
                        </motion.div>
                      ))}
                    </div>
                  )}
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <Button onClick={() => void save()} disabled={busy !== null}>
                      {busy === "save" && <Loader2 className="size-4 animate-spin" aria-hidden />}
                      Save &amp; enable
                    </Button>
                    {configured[plugin.id] && (
                      <>
                        <Button variant="outline" onClick={() => void disable()} disabled={busy !== null}>
                          {busy === "disable" && <Loader2 className="size-4 animate-spin" aria-hidden />}
                          Disable
                        </Button>
                        <Button
                          variant="ghost"
                          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                          onClick={() => void removeKey()}
                          disabled={busy !== null}
                        >
                          {busy === "remove" && <Loader2 className="size-4 animate-spin" aria-hidden />}
                          Remove key
                        </Button>
                      </>
                    )}
                  </div>
                </motion.div>
              </motion.div>
            </ScrollArea>
          </>
        ) : (
          // ------------------------ Catalog / list view ------------------------
          <>
            {/* -------- Connected accounts: one-click OAuth, zero secrets -------- */}
            <motion.section
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ ...springSnappy, delay: 0.02 }}
              aria-label="Connected accounts"
              className="rounded-xl border bg-muted/30 p-3"
            >
              <p className="text-xs font-semibold">Connected accounts</p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                One-click OAuth — K K Cloud holds the app secrets, you never paste a token.
              </p>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {(Object.keys(CONNECTOR_PROVIDER_META) as ConnectorProviderId[]).map((pid) => {
                  const meta = CONNECTOR_PROVIDER_META[pid];
                  const acc = connectedByProvider.get(pid);
                  const isConfigured = connectors?.configured?.[pid] ?? false;
                  return (
                    <div
                      key={pid}
                      className="rounded-lg border bg-card p-3"
                    >
                      <div className="flex items-start gap-3">
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                          <ConnectorIcon provider={pid} className="size-4.5 text-primary" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="flex items-center gap-1.5 text-sm font-medium">
                            {meta.name}
                            {acc && (
                              <Badge
                                variant="outline"
                                className="border-emerald-500/40 px-1.5 py-0 text-[10px] text-emerald-500"
                              >
                                <Check className="size-3" aria-hidden />
                                Connected
                              </Badge>
                            )}
                          </p>
                          <p className="mt-0.5 truncate text-xs text-muted-foreground">
                            {acc ? `Connected as ${acc.label ?? "your account"}` : meta.blurb}
                          </p>
                          <p className="mt-0.5 truncate text-[10px] text-muted-foreground/70">
                            {meta.scopeNote}
                          </p>
                        </div>
                      </div>
                      <div className="mt-2.5">
                        {acc ? (
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-8"
                            onClick={() => void disconnectProvider(pid)}
                            disabled={connectorBusy !== null}
                          >
                            {connectorBusy === pid ? (
                              <Loader2 className="size-3.5 animate-spin" aria-hidden />
                            ) : (
                              <Unplug className="size-3.5" aria-hidden />
                            )}
                            Disconnect
                          </Button>
                        ) : isConfigured ? (
                          <Button asChild size="sm" className="h-8">
                            <a href={`/api/connectors/${pid}/start`}>
                              <Link2 className="size-3.5" aria-hidden />
                              Connect {meta.name}
                            </a>
                          </Button>
                        ) : (
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-8"
                            disabled
                            title="This deployment has no OAuth app for this provider yet"
                          >
                            Not configured on this deployment
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </motion.section>

            <GlowRing active={searchFocused}>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden
                />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onFocus={() => setSearchFocused(true)}
                  onBlur={() => setSearchFocused(false)}
                  placeholder="Search 100+ plugins…"
                  className="pl-9"
                  aria-label="Search plugins"
                />
              </div>
            </GlowRing>

            <motion.div
              variants={slideInLeft}
              initial="hidden"
              animate="show"
              className="flex gap-1.5 overflow-x-auto pb-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              <button
                type="button"
                onClick={() => setCategory(null)}
                className={cn(
                  "relative shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors",
                  category === null
                    ? "border-primary/40 text-primary"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {category === null && (
                  <motion.span
                    layoutId="plugin-chip-glow"
                    className="absolute inset-0 rounded-full bg-primary/15"
                    transition={springSnappy}
                    aria-hidden
                  />
                )}
                <span className="relative">
                  All <span className="opacity-60">{catalog?.length ?? ""}</span>
                </span>
              </button>
              {categories.map((c) => (
                <button
                  key={c.name}
                  type="button"
                  onClick={() => setCategory(c.name === category ? null : c.name)}
                  className={cn(
                    "relative shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors",
                    category === c.name
                      ? "border-primary/40 text-primary"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {category === c.name && (
                    <motion.span
                      layoutId="plugin-chip-glow"
                      className="absolute inset-0 rounded-full bg-primary/15"
                      transition={springSnappy}
                      aria-hidden
                    />
                  )}
                  <span className="relative">
                    {c.name} <span className="opacity-60">{c.count}</span>
                  </span>
                </button>
              ))}
            </motion.div>

            <ScrollArea className="min-h-0 flex-1 pr-2 oc-scroll scroll-fade-y">
              {loading && !catalog && (
                <div className="grid gap-2 py-1 sm:grid-cols-2">
                  {Array.from({ length: 8 }).map((_, i) => (
                    <div key={i} className="rounded-xl border bg-card p-3">
                      <div className="flex items-center gap-3">
                        <Skeleton className="size-9 rounded-lg shimmer-line" />
                        <Skeleton className="h-4 w-28 shimmer-line" />
                      </div>
                      <Skeleton className="mt-3 h-3 w-full shimmer-line" />
                      <Skeleton className="mt-1.5 h-3 w-2/3 shimmer-line" />
                    </div>
                  ))}
                </div>
              )}

              {!loading && !catalog && error && (
                <motion.div variants={scaleIn} initial="hidden" animate="show" className="py-10 text-center">
                  <p className="text-sm font-medium text-destructive">Could not load plugins.</p>
                  <p className="mx-auto mt-1 max-w-sm text-xs text-muted-foreground">{error}</p>
                  <Button variant="outline" size="sm" className="mt-3" onClick={() => void load()}>
                    <motion.span whileHover={{ rotate: 120 }} className="inline-flex">
                      <RefreshCw className="size-3.5" aria-hidden />
                    </motion.span>
                    Retry
                  </Button>
                </motion.div>
              )}

              {catalog && (
                <>
                  {error && (
                    <motion.p
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.25 }}
                      className="mb-2 flex items-center gap-1.5 rounded-lg border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive"
                    >
                      {error} — showing saved results.
                      <motion.button
                        type="button"
                        onClick={() => void load()}
                        whileHover={{ scale: 1.05 }}
                        whileTap={{ scale: 0.95 }}
                        className="ml-auto inline-flex items-center gap-1 font-medium underline underline-offset-2"
                      >
                        <RefreshCw className="size-3" aria-hidden />
                        Retry
                      </motion.button>
                    </motion.p>
                  )}
                  {shown.length === 0 ? (
                    <motion.div
                      variants={scaleIn}
                      initial="hidden"
                      animate="show"
                      className="py-10 text-center text-sm text-muted-foreground"
                    >
                      No plugins match. Try different keywords or another category.
                    </motion.div>
                  ) : (
                    <motion.div
                      className="grid gap-2 py-1 sm:grid-cols-2"
                    >
                      {shown.map((p, i) => (
                        <motion.button
                          key={p.id}
                          type="button"
                          initial={{ opacity: 0, y: 14 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{
                            ...springSnappy,
                            delay: Math.min(i * 0.015, 0.35),
                            type: "spring",
                            stiffness: 260,
                            damping: 26,
                          }}
                          whileHover={{ y: -3 }}
                          whileTap={{ scale: 0.98 }}
                          onClick={() => openDetail(p)}
                          className="hover-glow flex items-start gap-3 rounded-xl border bg-card p-3 text-left transition-colors hover:border-primary/40 hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                            <PluginIcon name={p.icon} className="size-4.5 text-primary" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-1.5 text-sm font-medium">
                              <span className="min-w-0 flex-1 truncate">{p.name}</span>
                              {p.keyless ? (
                                <Badge
                                  variant="outline"
                                  className="border-emerald-500/40 px-1.5 py-0 text-[10px] text-emerald-500"
                                >
                                  Instant
                                </Badge>
                              ) : (
                                <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                                  API key
                                </Badge>
                              )}
                              {connectorForPlugin(p) && (
                                <Badge
                                  variant="outline"
                                  className={cn(
                                    "shrink-0 px-1.5 py-0 text-[10px]",
                                    connectedProviderForPlugin(p)
                                      ? "border-emerald-500/40 text-emerald-500"
                                      : "text-muted-foreground",
                                  )}
                                >
                                  {connectedProviderForPlugin(p) ? "Use connected account" : "OAuth"}
                                </Badge>
                              )}
                            </span>
                            <span className="mt-0.5 block line-clamp-2 text-xs text-muted-foreground">
                              {p.description}
                            </span>
                            <span className="mt-1.5 flex items-center gap-2 text-[10px] text-muted-foreground">
                              <span className="truncate">{p.category}</span>
                              {configured[p.id]?.enabled && (
                                <span className="flex shrink-0 items-center gap-1 font-medium text-emerald-500">
                                  <Check className="size-3" aria-hidden />
                                  Connected
                                </span>
                              )}
                            </span>
                          </span>
                        </motion.button>
                      ))}
                    </motion.div>
                  )}
                </>
              )}
            </ScrollArea>

            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, delay: 0.15 }}
              className="flex items-center justify-between border-t pt-3 text-[11px] text-muted-foreground"
            >
              <span>
                {shown.length} plugin{shown.length === 1 ? "" : "s"}
                {category ? ` in ${category}` : ""}
              </span>
              <span>{configuredCount > 0 ? `${configuredCount} connected` : "Pick one to get started"}</span>
            </motion.div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default PluginsView;

"use client";

/**
 * McServerPanel — live management surface for one hosted Minecraft server:
 * status header, playit tunnel card, server console (tmux-backed), settings,
 * provisioning log and the lifecycle event timeline.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  Copy,
  ExternalLink,
  Play,
  RefreshCw,
  RotateCcw,
  Square,
  Terminal,
  Ticket,
  Trash2,
  Clock,
  CheckCircle2,
  AlertTriangle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { EASE, LiveDot, touchPress, useMotionAllowed } from "@/lib/motion";
import { authHeaders } from "@/lib/auth-token";
import { FilesTab, ModsTab, StatsTab } from "@/components/mc/McPanelTabs";

export interface McServerDto {
  id: string;
  name: string;
  status: string;
  statusMessage: string | null;
  planName: string | null;
  planSlug: string | null;
  ramMb: number | null;
  cpu: number | null;
  diskGb: number | null;
  maxPlayers: number | null;
  tunnelAddress: string | null;
  tunnelClaimUrl: string | null;
  onlineMode: boolean;
  motd: string;
  autoRenew: boolean;
  expiresAt: string;
  lastRenewedAt: string | null;
  renewalCount: number;
  provisionStep: string;
  provisionLog: string;
  errorMsg: string | null;
  version: string;
  nodeName: string | null;
  createdAt: string;
  updatedAt: string;
}

interface McEventDto {
  id: string;
  kind: string;
  message: string;
  createdAt: string;
}

interface ConsoleSnap {
  mc: string;
  playit: string;
  claimUrl: string | null;
  tunnelAddress: string | null;
  serverRunning: boolean;
}

function statusTone(status: string): { dot: "green" | "amber" | "red" | "gray"; label: string } {
  switch (status) {
    case "RUNNING":
      return { dot: "green", label: "Live" };
    case "PROVISIONING":
      return { dot: "amber", label: "Provisioning" };
    case "STOPPED":
      return { dot: "gray", label: "Stopped" };
    case "SUSPENDED":
      return { dot: "red", label: "Suspended" };
    case "ERROR":
      return { dot: "red", label: "Error" };
    default:
      return { dot: "gray", label: status };
  }
}

function timeLeft(iso: string): string {
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 0) return "expired";
  const d = Math.floor(ms / 86_400_000);
  const h = Math.floor((ms % 86_400_000) / 3_600_000);
  return d > 0 ? `${d}d ${h}h left` : `${h}h left`;
}

export function McServerPanel({
  serverId,
  onBack,
  onChanged,
}: {
  serverId: string;
  onBack: () => void;
  onChanged: () => void;
}) {
  const allowed = useMotionAllowed();
  const [server, setServer] = useState<McServerDto | null>(null);
  const [events, setEvents] = useState<McEventDto[]>([]);
  const [console_, setConsole] = useState<ConsoleSnap | null>(null);
  const [cmd, setCmd] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [tab, setTab] = useState<"console" | "files" | "stats" | "mods" | "settings" | "log">("console");
  const consoleRef = useRef<HTMLDivElement | null>(null);
  const [motd, setMotd] = useState("");

  const load = useCallback(async () => {
    const [d, c] = await Promise.all([
      fetch(`/api/mc/servers/${serverId}`, { headers: authHeaders(), credentials: "include", cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      fetch(`/api/mc/servers/${serverId}/console`, { headers: authHeaders(), credentials: "include", cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    ]);
    if (d?.server) {
      setServer(d.server);
      setEvents(d.events ?? []);
      setMotd(d.server.motd ?? "");
    }
    if (c) setConsole(c);
  }, [serverId]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 3000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    const el = consoleRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [console_]);

  const act = async (action: string, extra?: Record<string, unknown>) => {
    setBusy(action);
    try {
      const r = await fetch(`/api/mc/servers/${serverId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        credentials: "include",
        body: JSON.stringify({ action, ...extra }),
      });
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok && j.error) window.alert(j.error);
      await load();
      onChanged();
    } finally {
      setBusy(null);
    }
  };

  const sendCommand = async () => {
    const c = cmd.trim();
    if (!c) return;
    setCmd("");
    await fetch(`/api/mc/servers/${serverId}/console`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      credentials: "include",
      body: JSON.stringify({ command: c }),
    }).catch(() => {});
  };

  if (!server) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center gap-3 text-muted-foreground">
        <motion.span className="size-1.5 rounded-full bg-muted-foreground" animate={{ opacity: [0.3, 1, 0.3] }} transition={{ duration: 1.2, repeat: Infinity }} />
        Loading server…
      </div>
    );
  }

  const tone = statusTone(server.status);
  const provisioning = server.status === "PROVISIONING";
  const live = server.status === "RUNNING";

  return (
    <div className="mx-auto w-full max-w-5xl px-4 pb-24 sm:px-6">
      {/* header */}
      <div className="flex flex-wrap items-center gap-3 pt-8 pb-6">
        <Button variant="ghost" size="sm" className={cn("gap-1.5 rounded-full", touchPress)} onClick={onBack}>
          <ArrowLeft className="size-3.5" /> All servers
        </Button>
        <div className="flex-1" />
        {busy && <span className="font-mono text-[11px] text-muted-foreground">{busy}…</span>}
      </div>

      <motion.div initial={allowed ? { opacity: 0, y: 14 } : false} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease: EASE }}>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-serif-display text-3xl font-semibold tracking-tight">{server.name}</h1>
          <span className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1 text-xs">
            <LiveDot tone={tone.dot} />
            {tone.label}
            {server.statusMessage ? <span className="text-muted-foreground">· {server.statusMessage}</span> : null}
          </span>
          {server.planName && (
            <span className="rounded-full bg-foreground px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.14em] text-background">
              {server.planName}
            </span>
          )}
        </div>
        <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted-foreground">
          <span>{server.cpu} vCPU · {server.ramMb ? `${(server.ramMb / 1024).toFixed(server.ramMb % 1024 ? 1 : 0)} GB RAM` : "RAM"} · {server.diskGb} GB disk</span>
          <span className="inline-flex items-center gap-1"><Clock className="size-3.5" /> renews {timeLeft(server.expiresAt)}</span>
          <span>auto-renew {server.autoRenew ? "on" : "off"}</span>
          {server.nodeName && <span>node · {server.nodeName}</span>}
          {server.version && server.version !== "latest" && <span className="font-mono text-[11px]">{server.version}</span>}
        </p>

        {/* actions */}
        <div className="mt-5 flex flex-wrap gap-2">
          {live || provisioning ? (
            <>
              <Button size="sm" variant="outline" className={cn("gap-1.5 rounded-full", touchPress)} disabled={busy !== null} onClick={() => act("restart")}>
                <RotateCcw className="size-3.5" /> Restart
              </Button>
              <Button size="sm" variant="outline" className={cn("gap-1.5 rounded-full", touchPress)} disabled={busy !== null} onClick={() => act("stop")}>
                <Square className="size-3.5" /> Stop
              </Button>
            </>
          ) : (
            <Button size="sm" className={cn("gap-1.5 rounded-full", touchPress)} disabled={busy !== null} onClick={() => act("start")}>
              <Play className="size-3.5" /> Start server
            </Button>
          )}
          <Button size="sm" variant="outline" className={cn("gap-1.5 rounded-full", touchPress)} disabled={busy !== null} onClick={() => act("renew")}>
            <RefreshCw className="size-3.5" /> Renew now
          </Button>
          {server.errorMsg && (
            <Button size="sm" variant="outline" className={cn("gap-1.5 rounded-full", touchPress)} disabled={busy !== null} onClick={() => act("retry")}>
              <RefreshCw className="size-3.5" /> Retry build
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            className={cn("gap-1.5 rounded-full text-destructive hover:text-destructive", touchPress)}
            disabled={busy !== null}
            onClick={() => {
              if (window.confirm(`Delete ${server.name} permanently? The world and the VM are destroyed.`)) void act("delete");
            }}
          >
            <Trash2 className="size-3.5" /> Delete
          </Button>
        </div>
      </motion.div>

      {/* tunnel card */}
      <motion.div
        initial={allowed ? { opacity: 0, y: 16 } : false}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, delay: 0.05, ease: EASE }}
        className="mt-8 rounded-2xl border border-border bg-card p-5"
      >
        <div className="flex flex-wrap items-center gap-3">
          <Ticket className="size-4 text-muted-foreground" />
          <h2 className="text-sm font-semibold">Public join address</h2>
          <div className="flex-1" />
          {server.tunnelAddress ? (
            <Button
              size="sm"
              className={cn("gap-1.5 rounded-full font-mono", touchPress)}
              onClick={() => {
                void navigator.clipboard?.writeText(server.tunnelAddress ?? "");
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
            >
              {copied ? <CheckCircle2 className="size-3.5" /> : <Copy className="size-3.5" />}
              {copied ? "Copied" : server.tunnelAddress}
            </Button>
          ) : server.tunnelClaimUrl ? (
            <a href={server.tunnelClaimUrl} target="_blank" rel="noreferrer">
              <Button size="sm" className={cn("gap-1.5 rounded-full", touchPress)}>
                <ExternalLink className="size-3.5" /> Claim playit tunnel
              </Button>
            </a>
          ) : (
            <span className="font-mono text-[11px] text-muted-foreground">tunnel booting…</span>
          )}
        </div>
        <p className="mt-2 text-[13px] text-muted-foreground">
          {server.tunnelAddress
            ? "Players join with this address in Minecraft → Multiplayer → Add Server. It stays with your server across renewals."
            : server.tunnelClaimUrl
              ? "One click: open the playit claim page, pick “Minecraft Java”, and your public address appears here automatically."
              : "The playit agent is starting. A claim link appears within a few seconds of boot."}
        </p>
        {console_?.claimUrl && !server.tunnelAddress && console_.claimUrl !== server.tunnelClaimUrl && (
          <a className="mt-2 inline-block font-mono text-[11px] underline underline-offset-4" href={console_.claimUrl} target="_blank" rel="noreferrer">
            {console_.claimUrl}
          </a>
        )}
      </motion.div>

      {/* tabs */}
      <div className="mt-8 flex flex-wrap gap-1.5">
        {(["console", "files", "stats", "mods", "settings", "log"] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={cn(
              "rounded-full px-3.5 py-1.5 text-[13px] transition-colors",
              tab === t ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {t === "log" ? "Build log" : t.charAt(0).toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>

      <AnimatePresence mode="wait" initial={false}>
        {tab === "console" && (
          <motion.div key="console" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.22, ease: EASE }}>
            <div
              ref={consoleRef}
              className="mt-4 h-72 overflow-y-auto rounded-2xl border border-border bg-[#0b0b0c] p-4 font-mono text-[11.5px] leading-relaxed text-zinc-300"
            >
              {console_?.mc?.trim() ? (
                console_.mc.split("\n").map((line, i) => (
                  <div key={i} className="whitespace-pre-wrap break-words">
                    {line || "\u00A0"}
                  </div>
                ))
              ) : (
                <div className="text-zinc-500">
                  {provisioning ? "Server is building — the console opens the moment the VM boots…" : "Console idle. Start the server to see live output."}
                </div>
              )}
            </div>
            <form
              className="mt-3 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void sendCommand();
              }}
            >
              <div className="relative flex-1">
                <Terminal className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={cmd}
                  onChange={(e) => setCmd(e.target.value)}
                  placeholder={live ? "say hello — list, say, whitelist, op …" : "start the server first"}
                  className="rounded-full bg-card pl-9 font-mono text-[12.5px]"
                  maxLength={200}
                  disabled={!live}
                />
              </div>
              <Button type="submit" size="sm" className={cn("rounded-full px-4", touchPress)} disabled={!live}>
                Send
              </Button>
            </form>
            {console_?.playit?.trim() && (
              <details className="mt-3 text-[12px] text-muted-foreground">
                <summary className="cursor-pointer select-none">playit agent output</summary>
                <pre className="mt-2 max-h-40 overflow-auto rounded-xl border border-border bg-card p-3 font-mono text-[11px]">{console_.playit}</pre>
              </details>
            )}
          </motion.div>
        )}

        {tab === "files" && (
          <motion.div key="files" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.22, ease: EASE }}>
            <FilesTab serverId={server.id} />
          </motion.div>
        )}

        {tab === "stats" && (
          <motion.div key="stats" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.22, ease: EASE }}>
            <StatsTab serverId={server.id} />
          </motion.div>
        )}

        {tab === "mods" && (
          <motion.div key="mods" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.22, ease: EASE }}>
            <ModsTab serverId={server.id} onRestarted={() => void load()} />
          </motion.div>
        )}

        {tab === "settings" && (
          <motion.div key="settings" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.22, ease: EASE }} className="mt-4 space-y-4">
            <div className="rounded-2xl border border-border bg-card p-5">
              <label className="text-sm font-semibold">Server MOTD</label>
              <p className="mt-1 text-[12.5px] text-muted-foreground">Shown in the multiplayer server list. Applied on the next restart.</p>
              <div className="mt-3 flex gap-2">
                <Input value={motd} onChange={(e) => setMotd(e.target.value)} maxLength={59} className="rounded-full bg-background" />
                <Button size="sm" className={cn("rounded-full px-4", touchPress)} onClick={() => void act("settings", { motd })}>
                  Save
                </Button>
              </div>
            </div>
            <div className="flex items-center justify-between rounded-2xl border border-border bg-card p-5">
              <div>
                <div className="text-sm font-semibold">Premium accounts only (online-mode)</div>
                <p className="mt-1 text-[12.5px] text-muted-foreground">
                  Off (default) — friends with any account can join. On — Mojang verifies every player.
                </p>
              </div>
              <Switch
                checked={server.onlineMode}
                onCheckedChange={(v) => void act("settings", { onlineMode: v })}
              />
            </div>
            <div className="flex items-center justify-between rounded-2xl border border-border bg-card p-5">
              <div>
                <div className="text-sm font-semibold">Auto-renew</div>
                <p className="mt-1 text-[12.5px] text-muted-foreground">
                  Renew automatically every {server.planSlug ? "" : ""}cycle so the world never suspends.
                </p>
              </div>
              <Switch checked={server.autoRenew} onCheckedChange={(v) => void act("settings", { autoRenew: v })} />
            </div>
          </motion.div>
        )}

        {tab === "log" && (
          <motion.div key="log" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.22, ease: EASE }} className="mt-4">
            <div className="rounded-2xl border border-border bg-[#0b0b0c] p-4 font-mono text-[11.5px] leading-relaxed text-zinc-300">
              {server.provisionLog.trim()
                ? server.provisionLog.split("\n").map((line, i) => (
                    <div key={i} className={cn("whitespace-pre-wrap break-words", line.includes("error") && "text-red-400", line.includes("LIVE") && "text-emerald-400")}>
                      {line || "\u00A0"}
                    </div>
                  ))
                : "No build steps recorded yet."}
              {provisioning && (
                <motion.div className="mt-2 flex items-center gap-2 text-zinc-500" animate={{ opacity: [0.4, 1, 0.4] }} transition={{ duration: 1.4, repeat: Infinity }}>
                  <motion.span animate={{ rotate: 360 }} transition={{ duration: 1.6, repeat: Infinity, ease: "linear" }} className="inline-block">
                    <RefreshCw className="size-3" />
                  </motion.span>
                  step: {server.provisionStep} — safe to leave this page; the build continues
                </motion.div>
              )}
            </div>
            {server.errorMsg && (
              <div className="mt-3 flex items-start gap-2 rounded-2xl border border-red-500/30 bg-red-500/5 p-4 text-[13px] text-red-500">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                <span className="break-words">{server.errorMsg}</span>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* events timeline */}
      <div className="mt-10">
        <h3 className="font-mono text-[11px] uppercase tracking-[0.2em] text-muted-foreground">Recent activity</h3>
        <div className="mt-3 space-y-2">
          {events.length === 0 && <p className="text-[13px] text-muted-foreground">Nothing yet.</p>}
          {events.map((e, i) => (
            <motion.div
              key={e.id}
              initial={allowed ? { opacity: 0, x: -10 } : false}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.3, delay: i * 0.03, ease: EASE }}
              className="flex items-start gap-3 rounded-xl border border-border bg-card px-4 py-2.5 text-[13px]"
            >
              <span
                className={cn(
                  "mt-1.5 size-1.5 shrink-0 rounded-full",
                  e.kind === "error" || e.kind === "expire" ? "bg-red-500" : e.kind === "tunnel" || e.kind === "start" ? "bg-emerald-500" : "bg-zinc-400",
                )}
              />
              <span className="flex-1 text-muted-foreground">{e.message}</span>
              <span className="font-mono text-[10.5px] text-muted-foreground/70">{new Date(e.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
            </motion.div>
          ))}
        </div>
      </div>

      <motion.p
        className="mt-10 text-center font-mono text-[10.5px] uppercase tracking-[0.18em] text-muted-foreground/60"
        animate={allowed ? { opacity: [0.5, 0.9, 0.5] } : undefined}
        transition={{ duration: 3, repeat: Infinity, ease: "easeInOut" }}
      >
        {provisioning ? `building · ${server.provisionStep}` : live ? "powered by K K Cloud · Daytona VM" : "server offline"}
      </motion.p>
    </div>
  );
}

export { statusTone, timeLeft };

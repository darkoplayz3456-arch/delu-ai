"use client";

/**
 * McPanelTabs — the hosting-panel surfaces for one server:
 *   FilesTab  — browser + editor over /opt/kkmc (server.properties etc.)
 *   StatsTab  — live RAM/CPU/disk/TPS telemetry
 *   ModsTab   — Modrinth modpack browser + install job tracker
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ChevronRight,
  FileText,
  Folder,
  Loader2,
  Package,
  RefreshCw,
  Save,
  Search,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { authHeaders } from "@/lib/auth-token";
import { EASE, LiveDot, springSnappy, touchPress, useMotionAllowed } from "@/lib/motion";

/* ------------------------------------------------------------------ shared */

function useServerFetch<T>(serverId: string, path: string, intervalMs: number | null) {
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch(`/api/mc/servers/${serverId}${path}`, { headers: authHeaders(), credentials: "include", cache: "no-store" })
      .then((x) => (x.ok ? x.json() : Promise.reject(new Error(`HTTP ${x.status}`))))
      .catch((e: Error) => {
        setErr(e.message);
        return null;
      });
    if (r) {
      setData(r);
      setErr(null);
    }
  }, [serverId, path]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async fetch, setState resolves after await
    void load();
    if (intervalMs === null) return;
    const t = setInterval(() => void load(), intervalMs);
    return () => clearInterval(t);
  }, [load, intervalMs]);
  return { data, err, reload: load };
}

/* ------------------------------------------------------------------ files */

interface FileRow {
  name: string;
  size: number;
  isDir: boolean;
  mtime: string;
}

function fmtSize(n: number): string {
  if (n > 1e9) return `${(n / 1e9).toFixed(1)} GB`;
  if (n > 1e6) return `${(n / 1e6).toFixed(1)} MB`;
  if (n > 1e3) return `${(n / 1e3).toFixed(1)} KB`;
  return `${n} B`;
}

export function FilesTab({ serverId }: { serverId: string }) {
  const allowed = useMotionAllowed();
  const [path, setPath] = useState("");
  const [rows, setRows] = useState<FileRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ name: string; path: string; content: string; truncated?: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const editBuf = useRef("");

  const list = useCallback(
    async (p: string) => {
      setErr(null);
      const r = await fetch(`/api/mc/servers/${serverId}/files?path=${encodeURIComponent(p)}`, {
        headers: authHeaders(),
        credentials: "include",
        cache: "no-store",
      })
        .then((x) => (x.ok ? x.json() : Promise.reject(new Error(`HTTP ${x.status}`))))
        .catch((e: Error) => {
          setErr(e.message);
          return null;
        });
      if (r) setRows(r.files as FileRow[]);
    },
    [serverId],
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async fetch, setState resolves after await
    void list(path);
  }, [list, path]);

  const openFile = async (name: string) => {
    const full = path ? `${path}/${name}` : name;
    const r = await fetch(`/api/mc/servers/${serverId}/files?action=read&path=${encodeURIComponent(full)}`, {
      headers: authHeaders(),
      credentials: "include",
      cache: "no-store",
    });
    if (!r.ok) return;
    const j = (await r.json()) as { content: string; truncated?: boolean };
    editBuf.current = j.content;
    setEditing({ name, path: full, content: j.content, truncated: j.truncated });
  };

  const saveFile = async () => {
    if (!editing) return;
    setSaving(true);
    const r = await fetch(`/api/mc/servers/${serverId}/files`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      credentials: "include",
      body: JSON.stringify({ action: "write", path: editing.path, content: editBuf.current }),
    });
    setSaving(false);
    if (r.ok) setEditing(null);
    else window.alert(`write failed (HTTP ${r.status})`);
  };

  const mutate = async (action: string, p: string, extra?: Record<string, unknown>) => {
    if (action === "delete" && !window.confirm(`Delete ${p}?`)) return;
    setBusy(true);
    const r = await fetch(`/api/mc/servers/${serverId}/files`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      credentials: "include",
      body: JSON.stringify({ action, path: p, ...extra }),
    });
    setBusy(false);
    await list(path);
    if (!r.ok) window.alert(`failed (HTTP ${r.status})`);
  };

  const crumbs = path.split("/").filter(Boolean);

  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-border bg-card px-3 py-2 text-[12.5px]">
        <button className="font-mono text-muted-foreground hover:text-foreground" onClick={() => setPath("")}>
          /opt/kkmc
        </button>
        {crumbs.map((c, i) => (
          <span key={i} className="flex items-center gap-1">
            <ChevronRight className="size-3 text-muted-foreground" />
            <button className="font-mono hover:text-foreground" onClick={() => setPath(crumbs.slice(0, i + 1).join("/"))}>
              {c}
            </button>
          </span>
        ))}
        <div className="flex-1" />
        <button
          className="rounded-full border border-border px-2 py-0.5 font-mono text-[10.5px] text-muted-foreground hover:text-foreground"
          onClick={() => {
            const name = window.prompt("New folder name:");
            if (name) void mutate("mkdir", path ? `${path}/${name}` : name);
          }}
        >
          + folder
        </button>
        <button
          className="rounded-full border border-border px-2 py-0.5 font-mono text-[10.5px] text-muted-foreground hover:text-foreground"
          onClick={() => {
            const name = window.prompt("New file name (e.g. server.properties):");
            if (name) {
              const full = path ? `${path}/${name}` : name;
              editBuf.current = "";
              setEditing({ name, path: full, content: "" });
            }
          }}
        >
          + file
        </button>
      </div>

      {err && <p className="mt-3 text-[13px] text-red-500">{err}</p>}
      {!rows && !err && <p className="mt-6 text-center text-[13px] text-muted-foreground">Loading files…</p>}

      <div className="mt-3 grid gap-1">
        <AnimatePresence initial={false}>
          {rows?.map((f) => (
            <motion.div
              key={`${path}/${f.name}`}
              initial={allowed ? { opacity: 0, y: 6 } : false}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18, ease: EASE }}
              className="group flex items-center gap-2.5 rounded-xl border border-border/70 bg-card px-3.5 py-2 text-[13px] hover:border-foreground/30"
            >
              {f.isDir ? <Folder className="size-3.5 shrink-0 text-muted-foreground" /> : <FileText className="size-3.5 shrink-0 text-muted-foreground" />}
              <button
                className="flex-1 truncate text-left font-mono"
                onClick={() => (f.isDir ? setPath(path ? `${path}/${f.name}` : f.name) : void openFile(f.name))}
              >
                {f.name}
              </button>
              <span className="hidden font-mono text-[10.5px] text-muted-foreground sm:block">{f.isDir ? "dir" : fmtSize(f.size)}</span>
              <button className="text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-destructive" onClick={() => void mutate("delete", path ? `${path}/${f.name}` : f.name)}>
                <Trash2 className="size-3.5" />
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
        {rows?.length === 0 && <p className="py-6 text-center text-[13px] text-muted-foreground">Empty folder.</p>}
      </div>

      <Dialog open={!!editing} onOpenChange={(v) => (!v ? setEditing(null) : undefined)}>
        <DialogContent className="max-w-2xl rounded-3xl">
          <DialogHeader>
            <DialogTitle className="font-mono text-[15px]">{editing?.path}</DialogTitle>
          </DialogHeader>
          {editing?.truncated && (
            <p className="flex items-center gap-2 text-[12.5px] text-amber-600">
              <TriangleAlert className="size-3.5" /> File is large — first 200KB shown; saving replaces the whole file.
            </p>
          )}
          <textarea
            className="h-80 w-full resize-none rounded-2xl border border-border bg-[#0b0b0c] p-4 font-mono text-[12.5px] leading-relaxed text-zinc-200 outline-none"
            defaultValue={editing?.content}
            onChange={(e) => {
              editBuf.current = e.target.value;
            }}
            spellCheck={false}
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" className="rounded-full" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button className={cn("gap-1.5 rounded-full", touchPress)} disabled={saving} onClick={() => void saveFile()}>
              {saving ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />} Save file
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {busy && <p className="mt-2 font-mono text-[11px] text-muted-foreground">working…</p>}
    </div>
  );
}

/* ------------------------------------------------------------------ stats */

interface StatsDto {
  memTotalMb: number;
  memUsedMb: number;
  diskTotalMb: number;
  diskUsedMb: number;
  load1: number;
  cpus: number;
  javaPid: number;
  javaCpuPct: number;
  javaMemMb: number;
  mcSessionAlive: boolean;
  playitSessionAlive: boolean;
  tps: string | null;
  worldSizeMb: number;
  uptimeSec: number;
}

function Meter({ label, used, total, unit, danger = 0.85 }: { label: string; used: number; total: number; unit: string; danger?: number }) {
  const pct = total > 0 ? Math.min(1, used / total) : 0;
  const hot = pct >= danger;
  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <div className="flex items-baseline justify-between">
        <span className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-muted-foreground">{label}</span>
        <span className="text-[13px] font-medium">
          {unit === "%" ? `${Math.round(pct * 100)}%` : `${fmtSize(used * (unit === "MB" ? 1e6 : 1))} / ${fmtSize(total * (unit === "MB" ? 1e6 : 1))}`}
        </span>
      </div>
      <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-muted">
        <motion.div
          className={cn("h-full rounded-full", hot ? "bg-red-500" : "bg-foreground")}
          initial={{ width: 0 }}
          animate={{ width: `${pct * 100}%` }}
          transition={{ duration: 0.5, ease: EASE }}
        />
      </div>
    </div>
  );
}

export function StatsTab({ serverId }: { serverId: string }) {
  const { data } = useServerFetch<{ stats: StatsDto }>(serverId, "/stats", 4000);
  const s = data?.stats;
  if (!s) return <p className="mt-6 text-center text-[13px] text-muted-foreground">Reading telemetry…</p>;
  const up = s.uptimeSec > 0 ? `${Math.floor(s.uptimeSec / 3600)}h ${Math.floor((s.uptimeSec % 3600) / 60)}m` : "—";
  return (
    <div className="mt-4 grid gap-3 sm:grid-cols-2">
      <Meter label="RAM (VM)" used={s.memUsedMb} total={s.memTotalMb} unit="MB" />
      <Meter label="Disk" used={s.diskUsedMb} total={s.diskTotalMb} unit="MB" />
      <div className="rounded-2xl border border-border bg-card p-4">
        <div className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-muted-foreground">Java process</div>
        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[13px]">
          <span>pid {s.javaPid || "—"}</span>
          <span>cpu {s.javaPid ? `${(s.javaCpuPct / Math.max(1, s.cpus)).toFixed(1)}%` : "—"}</span>
          <span>mem {s.javaMemMb ? fmtSize(s.javaMemMb * 1e6) : "—"}</span>
          <span>uptime {up}</span>
        </div>
      </div>
      <div className="rounded-2xl border border-border bg-card p-4">
        <div className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-muted-foreground">Services</div>
        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1.5 text-[13px]">
          <span className="inline-flex items-center gap-1.5">
            <LiveDot tone={s.mcSessionAlive ? "green" : "red"} /> minecraft
          </span>
          <span className="inline-flex items-center gap-1.5">
            <LiveDot tone={s.playitSessionAlive ? "green" : "red"} /> playit tunnel
          </span>
          {s.tps && <span className="font-mono text-[11px] text-muted-foreground">{s.tps.replace("Running ", "tick: ")}</span>}
          {s.worldSizeMb > 0 && <span className="font-mono text-[11px] text-muted-foreground">world {fmtSize(s.worldSizeMb * 1e6)}</span>}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ mods */

interface PackDto {
  slug: string;
  title: string;
  description: string;
  downloads: number;
  iconUrl: string | null;
  categories: string[];
}

interface PackVersion {
  id: string;
  name: string;
  versionNumber: string;
  gameVersions: string[];
  loaders: string[];
}

interface JobDto {
  id: string;
  slug: string;
  title: string;
  status: string;
  progress: number;
  message: string | null;
}

export function ModsTab({ serverId, onRestarted }: { serverId: string; onRestarted?: () => void }) {
  const allowed = useMotionAllowed();
  const [q, setQ] = useState("");
  const [packs, setPacks] = useState<PackDto[] | null>(null);
  const [picked, setPicked] = useState<PackDto | null>(null);
  const [versions, setVersions] = useState<PackVersion[] | null>(null);
  const [installing, setInstalling] = useState(false);
  const [searching, setSearching] = useState(false);
  const { data: current } = useServerFetch<{ type: string; modpackSlug: string | null; modpackVersion: string | null; job: JobDto | null }>(serverId, "/modpack", 4000);

  const search = async () => {
    setSearching(true);
    const r = await fetch(`/api/mc/modpacks?q=${encodeURIComponent(q)}`, { headers: authHeaders(), credentials: "include" })
      .then((x) => (x.ok ? x.json() : Promise.reject(new Error(`HTTP ${x.status}`))))
      .catch(() => null);
    setSearching(false);
    setPacks((r?.packs as PackDto[]) ?? []);
  };

  const pick = async (p: PackDto) => {
    setPicked(p);
    setVersions(null);
    const r = await fetch("/api/mc/modpacks", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      credentials: "include",
      body: JSON.stringify({ slug: p.slug }),
    })
      .then((x) => (x.ok ? x.json() : Promise.reject(new Error(`HTTP ${x.status}`))))
      .catch(() => null);
    setVersions((r?.versions as PackVersion[]) ?? []);
  };

  const install = async (v: PackVersion) => {
    if (!picked) return;
    if (!window.confirm(`Install "${picked.title}" ${v.versionNumber}? The server restarts with the pack.`)) return;
    setInstalling(true);
    const r = await fetch(`/api/mc/servers/${serverId}/modpack`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      credentials: "include",
      body: JSON.stringify({ slug: picked.slug, versionId: v.id, title: picked.title }),
    });
    setInstalling(false);
    if (r.ok) {
      setPicked(null);
      onRestarted?.();
    } else {
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      window.alert(j.error ?? `install failed (HTTP ${r.status})`);
    }
  };

  const job = current?.job;
  const active = job && ["queued", "building", "uploading"].includes(job.status);

  return (
    <div className="mt-4 space-y-4">
      <div className="rounded-2xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <Package className="size-4 text-muted-foreground" />
          <span className="text-[13.5px] font-medium">Modpacks — Modrinth (fabric)</span>
          <div className="flex-1" />
          {current?.type === "modpack" && current.modpackSlug && (
            <span className="rounded-full bg-foreground px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.14em] text-background">
              installed · {current.modpackSlug}
            </span>
          )}
        </div>
        <p className="mt-1.5 text-[12.5px] text-muted-foreground">
          Pick a fabric modpack — it is assembled and staged onto your VM automatically, then the server restarts with it. Modpacks need RAM: Stone tier or above recommended.
        </p>
        {job && (
          <div className="mt-3 rounded-xl border border-border bg-background px-3.5 py-2.5">
            <div className="flex items-center gap-2 text-[12.5px]">
              {active ? <RefreshCw className="size-3.5 animate-spin text-muted-foreground" /> : job.status === "done" ? <LiveDot tone="green" /> : <TriangleAlert className="size-3.5 text-red-500" />}
              <span className="font-medium">{job.title}</span>
              <span className="text-muted-foreground">{active ? `${job.status} · ${job.progress}%` : job.status}</span>
            </div>
            {active && (
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                <motion.div className="h-full rounded-full bg-foreground" initial={{ width: 0 }} animate={{ width: `${job.progress}%` }} transition={{ duration: 0.6, ease: EASE }} />
              </div>
            )}
            {job.message && <p className="mt-1.5 font-mono text-[10.5px] text-muted-foreground">{job.message}</p>}
          </div>
        )}
        <form
          className="mt-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void search();
          }}
        >
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search Modrinth modpacks — e.g.adventure, RPG, skyblock" className="rounded-full bg-background pl-9" />
          </div>
          <Button type="submit" size="sm" variant="outline" className={cn("rounded-full px-4", touchPress)} disabled={searching}>
            {searching ? <Loader2 className="size-3.5 animate-spin" /> : "Search"}
          </Button>
        </form>
      </div>

      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        {packs?.map((p, i) => (
          <motion.button
            key={p.slug}
            initial={allowed ? { opacity: 0, y: 10 } : false}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.02, duration: 0.25, ease: EASE }}
            whileHover={allowed ? { y: -3, transition: springSnappy } : undefined}
            onClick={() => void pick(p)}
            className={cn(
              "flex gap-3 rounded-2xl border bg-card p-3.5 text-left transition-colors",
              picked?.slug === p.slug ? "border-foreground" : "border-border hover:border-foreground/40",
            )}
          >
            {p.iconUrl ? (
               
              <img src={p.iconUrl} alt="" className="size-11 shrink-0 rounded-xl border border-border object-cover" />
            ) : (
              <div className="grid size-11 shrink-0 place-items-center rounded-xl border border-border bg-background">
                <Package className="size-4 text-muted-foreground" />
              </div>
            )}
            <div className="min-w-0">
              <div className="truncate text-[13.5px] font-semibold">{p.title}</div>
              <div className="line-clamp-2 text-[11.5px] text-muted-foreground">{p.description}</div>
              <div className="mt-1 font-mono text-[10px] text-muted-foreground/80">{(p.downloads / 1000).toFixed(0)}k downloads</div>
            </div>
          </motion.button>
        ))}
      </div>
      {packs?.length === 0 && !searching && <p className="text-center text-[13px] text-muted-foreground">No packs found — try another search.</p>}

      <Dialog open={!!picked} onOpenChange={(v) => (!v ? setPicked(null) : undefined)}>
        <DialogContent className="max-w-lg rounded-3xl">
          <DialogHeader>
            <DialogTitle className="font-serif-display text-lg">{picked?.title} — pick a version</DialogTitle>
          </DialogHeader>
          <div className="max-h-80 space-y-1.5 overflow-y-auto">
            {versions?.map((v) => (
              <button
                key={v.id}
                onClick={() => void install(v)}
                disabled={installing}
                className="flex w-full items-center gap-3 rounded-xl border border-border bg-card px-3.5 py-2.5 text-left text-[13px] hover:border-foreground/40"
              >
                <span className="font-mono text-[12px] font-medium">{v.versionNumber}</span>
                <span className="text-muted-foreground">{v.gameVersions.join(", ") || "mc"}</span>
                <div className="flex-1" />
                {v.loaders.map((l) => (
                  <span key={l} className="rounded-full border border-border px-2 py-0.5 font-mono text-[9.5px] uppercase text-muted-foreground">
                    {l}
                  </span>
                ))}
                <span className="font-mono text-[10px] text-muted-foreground">install</span>
              </button>
            ))}
            {!versions && <p className="py-6 text-center text-[13px] text-muted-foreground">Loading versions…</p>}
            {versions?.length === 0 && <p className="py-6 text-center text-[13px] text-muted-foreground">No installable versions.</p>}
          </div>
          <p className="text-[11.5px] text-muted-foreground">Fabric-based packs install automatically. Forge packs are not supported yet.</p>
        </DialogContent>
      </Dialog>
    </div>
  );
}

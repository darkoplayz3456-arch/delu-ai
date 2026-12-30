"use client";

/**
 * McAdminView — the super-admin MC control room (route: /mc/admin).
 * Fleet stats, node registry (Daytona targets) with live sandbox telemetry,
 * plan editor, every server with admin lifecycle actions, a root web
 * terminal per server, and the platform-wide event feed.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  ArrowLeft,
  Boxes,
  Cpu,
  Gauge,
  Layers,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  ScrollText,
  Server,
  ShieldCheck,
  Square,
  Terminal,
  Trash2,
  Unlock,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { authHeaders } from "@/lib/auth-token";
import { AnimatedNumber, EASE, LiveDot, springSnappy, staggerContainer, staggerItem, touchPress, useMotionAllowed } from "@/lib/motion";
import { McTerminal } from "@/components/mc/McTerminal";

/* ------------------------------------------------------------------ types */

interface AdminOverview {
  stats: {
    total: number;
    running: number;
    provisioning: number;
    stopped: number;
    suspended: number;
    errored: number;
    playersCapacity: number;
    daytonaOk: boolean;
  };
  nodes: { id: string; name: string; region: string; snapshot: string; capacity: number; status: string; note: string | null; used: number }[];
  plans: {
    id: string;
    slug: string;
    displayName: string;
    blurb: string;
    cpu: number;
    ramMb: number;
    diskGb: number;
    maxPlayers: number;
    durationDays: number;
    maxServersPerUser: number;
    priceLabel: string;
    featuresJson: string;
    features: string[];
    sort: number;
    active: boolean;
    inUse: number;
  }[];
  servers: {
    id: string;
    name: string;
    ownerEmail: string;
    ownerName: string | null;
    planName: string | null;
    status: string;
    statusMessage: string | null;
    sandboxId: string | null;
    tunnelAddress: string | null;
    nodeName: string | null;
    autoRenew: boolean;
    adminLocked: boolean;
    provisionStep: string;
    errorMsg: string | null;
    expiresAt: string;
    renewalCount: number;
    maxPlayers: number | null;
    createdAt: string;
  }[];
  events: { id: string; serverName: string; kind: string; message: string; createdAt: string }[];
  sandboxes: { id: string; name?: string; state?: string; cpu?: number; memory?: number; disk?: number; serverName?: string }[];
}

/* ------------------------------------------------------------------ pieces */

function StatTile({ icon: Icon, label, value, pulse }: { icon: typeof Server; label: string; value: number; pulse?: boolean }) {
  return (
    <motion.div variants={staggerItem} whileHover={{ y: -3, transition: springSnappy }} className="flex items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3">
      <div className={cn("grid size-9 place-items-center rounded-xl border border-border", pulse && "bg-foreground text-background")}>
        <Icon className="size-4" />
      </div>
      <div>
        <div className="text-xl font-semibold leading-none">
          <AnimatedNumber value={value} />
        </div>
        <div className="mt-1 font-mono text-[10px] uppercase tracking-[0.16em] text-muted-foreground">{label}</div>
      </div>
    </motion.div>
  );
}

function PlanEditor({ initial, onClose, onSaved }: { initial: AdminOverview["plans"][number] | null; onClose: () => void; onSaved: () => void }) {
  const isEdit = !!initial;
  const [f, setF] = useState({
    slug: initial?.slug ?? "",
    displayName: initial?.displayName ?? "",
    blurb: initial?.blurb ?? "",
    cpu: initial?.cpu ?? 1,
    ramMb: initial?.ramMb ?? 2048,
    diskGb: initial?.diskGb ?? 8,
    maxPlayers: initial?.maxPlayers ?? 10,
    durationDays: initial?.durationDays ?? 7,
    maxServersPerUser: initial?.maxServersPerUser ?? 1,
    priceLabel: initial?.priceLabel ?? "Free",
    features: (initial?.features ?? ["1 vCPU", "2 GB RAM"]).join(", "),
    sort: initial?.sort ?? 10,
    active: initial?.active ?? true,
  });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    setErr(null);
    const res = await fetch("/api/mc/admin/manage", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      credentials: "include",
      body: JSON.stringify({
        op: isEdit ? "plan.update" : "plan.create",
        plan: { ...(initial ? { id: initial.id } : {}), ...f, features: f.features.split(",").map((x) => x.trim()).filter(Boolean) },
      }),
    })
      .then((r) => r.json())
      .catch(() => ({ error: "network error" }));
    setBusy(false);
    if (res.error) setErr(res.error);
    else {
      onSaved();
      onClose();
    }
  };

  const num = (k: keyof typeof f) => ({
    value: f[k] as number,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: Number(e.target.value) || 0 }),
  });

  return (
    <Dialog open onOpenChange={(v) => (!v ? onClose() : undefined)}>
      <DialogContent className="max-w-xl rounded-3xl">
        <DialogHeader>
          <DialogTitle className="font-serif-display text-xl">{isEdit ? `Edit plan · ${initial?.displayName}` : "New plan"}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input placeholder="slug (dirt)" value={f.slug} onChange={(e) => setF({ ...f, slug: e.target.value.toLowerCase() })} className="rounded-full bg-card" />
          <Input placeholder="Display name" value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} className="rounded-full bg-card" />
          <Input placeholder="Blurb" value={f.blurb} onChange={(e) => setF({ ...f, blurb: e.target.value })} className="rounded-full bg-card sm:col-span-2" />
          <label className="text-[12px] text-muted-foreground">vCPU <Input {...num("cpu")} type="number" min={1} max={8} className="mt-1 rounded-full bg-card" /></label>
          <label className="text-[12px] text-muted-foreground">RAM MB <Input {...num("ramMb")} type="number" min={512} max={8192} step={256} className="mt-1 rounded-full bg-card" /></label>
          <label className="text-[12px] text-muted-foreground">Disk GB <Input {...num("diskGb")} type="number" min={4} max={40} className="mt-1 rounded-full bg-card" /></label>
          <label className="text-[12px] text-muted-foreground">Max players <Input {...num("maxPlayers")} type="number" min={2} max={200} className="mt-1 rounded-full bg-card" /></label>
          <label className="text-[12px] text-muted-foreground">Cycle days <Input {...num("durationDays")} type="number" min={1} max={365} className="mt-1 rounded-full bg-card" /></label>
          <label className="text-[12px] text-muted-foreground">Max/user <Input {...num("maxServersPerUser")} type="number" min={1} max={5} className="mt-1 rounded-full bg-card" /></label>
          <Input placeholder="Price label" value={f.priceLabel} onChange={(e) => setF({ ...f, priceLabel: e.target.value })} className="rounded-full bg-card" />
          <Input placeholder="Sort order" {...num("sort")} type="number" className="rounded-full bg-card" />
          <Input placeholder="Features (comma separated)" value={f.features} onChange={(e) => setF({ ...f, features: e.target.value })} className="rounded-full bg-card sm:col-span-2" />
        </div>
        {err && <p className="text-[13px] text-red-500">{err}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" className="rounded-full" onClick={onClose}>Cancel</Button>
          <Button className={cn("rounded-full", touchPress)} disabled={busy} onClick={() => void save()}>
            {busy ? "Saving…" : "Save plan"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function NodeEditor({ initial, onClose, onSaved }: { initial: AdminOverview["nodes"][number] | null; onClose: () => void; onSaved: () => void }) {
  const isEdit = !!initial;
  const [f, setF] = useState({
    name: initial?.name ?? "",
    region: initial?.region ?? "",
    snapshot: initial?.snapshot ?? "daytona-large",
    capacity: initial?.capacity ?? 4,
    status: initial?.status ?? "ACTIVE",
    note: initial?.note ?? "",
  });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    const res = await fetch("/api/mc/admin/manage", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      credentials: "include",
      body: JSON.stringify({ op: isEdit ? "node.update" : "node.create", node: { ...(initial ? { id: initial.id } : {}), ...f } }),
    })
      .then((r) => r.json())
      .catch(() => ({ error: "network error" }));
    setBusy(false);
    if (res.error) setErr(res.error);
    else {
      onSaved();
      onClose();
    }
  };

  return (
    <Dialog open onOpenChange={(v) => (!v ? onClose() : undefined)}>
      <DialogContent className="max-w-md rounded-3xl">
        <DialogHeader>
          <DialogTitle className="font-serif-display text-xl">{isEdit ? `Edit node · ${initial?.name}` : "Add node"}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-3">
          <Input placeholder="name (eu-pool-1)" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value.toLowerCase() })} className="rounded-full bg-card" />
          <Input placeholder="Daytona region/target (empty = default)" value={f.region} onChange={(e) => setF({ ...f, region: e.target.value })} className="rounded-full bg-card" />
          <Input placeholder="snapshot" value={f.snapshot} onChange={(e) => setF({ ...f, snapshot: e.target.value })} className="rounded-full bg-card" />
          <Input placeholder="capacity" value={f.capacity} onChange={(e) => setF({ ...f, capacity: Number(e.target.value) || 1 })} type="number" className="rounded-full bg-card" />
          <select
            value={f.status}
            onChange={(e) => setF({ ...f, status: e.target.value })}
            className="h-9 rounded-full border border-input bg-card px-3 text-[13px]"
          >
            {["ACTIVE", "DRAINING", "OFFLINE"].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          <Input placeholder="note" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} className="rounded-full bg-card" />
        </div>
        {err && <p className="text-[13px] text-red-500">{err}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" className="rounded-full" onClick={onClose}>Cancel</Button>
          <Button className={cn("rounded-full", touchPress)} disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save node"}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ root */

export function McAdminView() {
  const [data, setData] = useState<AdminOverview | null>(null);
  const [denied, setDenied] = useState(false);
  const [tab, setTab] = useState<"nodes" | "plans" | "servers" | "terminal">("nodes");
  const [planEdit, setPlanEdit] = useState<AdminOverview["plans"][number] | null>(null);
  const [planNew, setPlanNew] = useState(false);
  const [nodeEdit, setNodeEdit] = useState<AdminOverview["nodes"][number] | null>(null);
  const [nodeNew, setNodeNew] = useState(false);
  const [termServer, setTermServer] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const allowed = useMotionAllowed();

  const load = useCallback(async () => {
    const r = await fetch("/api/mc/admin", { headers: authHeaders(), credentials: "include", cache: "no-store" })
      .then((x) => (x.ok ? x.json() : { status: x.status }))
      .catch(() => null);
    if (!r || r.status === 403 || r.status === 401) {
      setDenied(true);
      return;
    }
    setData(r as AdminOverview);
    setDenied(false);
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 6000);
    return () => clearInterval(t);
  }, [load]);

  const manage = async (payload: Record<string, unknown>) => {
    setBusy(true);
    try {
      const r = await fetch("/api/mc/admin/manage", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      if (j.error) window.alert(j.error);
      await load();
      return j;
    } finally {
      setBusy(false);
    }
  };

  const serverAction = async (id: string, action: string, extra?: Record<string, unknown>) => {
    await fetch(`/api/mc/servers/${id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      credentials: "include",
      body: JSON.stringify({ action, ...extra }),
    });
    await load();
  };

  const termOptions = useMemo(() => (data?.servers ?? []).filter((s) => !!s.sandboxId).slice(0, 50), [data]);

  if (denied) {
    return (
      <div className="grid min-h-dvh place-items-center bg-background px-6 text-center">
        <div>
          <ShieldCheck className="mx-auto size-10 text-muted-foreground" />
          <h1 className="mt-4 font-serif-display text-2xl font-semibold">Super admin only</h1>
          <p className="mt-2 text-[13.5px] text-muted-foreground">Sign in as the platform owner to manage the Minecraft fleet.</p>
          <Button asChild className={cn("mt-6 gap-1.5 rounded-full", touchPress)}>
            <Link href="/">Back to K K Cloud</Link>
          </Button>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex min-h-dvh items-center justify-center gap-3 bg-background text-muted-foreground">
        <motion.span className="size-1.5 rounded-full bg-muted-foreground" animate={{ opacity: [0.3, 1, 0.3] }} transition={{ duration: 1.2, repeat: Infinity }} />
        Opening the control room…
      </div>
    );
  }

  const s = data.stats;

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <header className="sticky top-0 z-40 border-b border-border/70 bg-background/90 backdrop-blur">
        <nav className="mx-auto flex h-14 w-full max-w-6xl items-center gap-2 px-4 sm:px-6">
          <Button asChild variant="ghost" size="sm" className={cn("gap-1.5 rounded-full", touchPress)}>
            <Link href="/mc">
              <ArrowLeft className="size-3.5" /> MC Hosting
            </Link>
          </Button>
          <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">Control room</span>
          <div className="flex-1" />
          <span className="flex items-center gap-2 font-mono text-[10.5px] text-muted-foreground">
            <LiveDot tone={s.daytonaOk ? "green" : "red"} /> daytona {s.daytonaOk ? "connected" : "offline"}
          </span>
          <Button size="sm" variant="outline" className={cn("gap-1.5 rounded-full", touchPress)} disabled={busy} onClick={() => void load()}>
            <RefreshCw className={cn("size-3.5", busy && "animate-spin")} /> Refresh
          </Button>
        </nav>
      </header>

      <div className="mx-auto w-full max-w-6xl px-4 pb-24 pt-8 sm:px-6">
        {/* stats */}
        <motion.div variants={staggerContainer(0.05)} initial={allowed ? "hidden" : false} animate="show" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <StatTile icon={Server} label="servers" value={s.total} />
          <StatTile icon={Play} label="live" value={s.running} pulse />
          <StatTile icon={Activity} label="building" value={s.provisioning} />
          <StatTile icon={Square} label="stopped" value={s.stopped} />
          <StatTile icon={Users} label="player slots" value={s.playersCapacity} />
          <StatTile icon={Boxes} label="nodes" value={data.nodes.length} />
        </motion.div>

        {/* tabs */}
        <div className="mt-8 flex flex-wrap gap-1.5">
          {(
            [
              { k: "nodes", label: "Nodes", icon: Boxes },
              { k: "plans", label: "Plans", icon: Gauge },
              { k: "servers", label: "All servers", icon: Server },
              { k: "terminal", label: "Web terminal", icon: Terminal },
            ] as const
          ).map((t) => (
            <button
              key={t.k}
              onClick={() => setTab(t.k)}
              className={cn(
                "flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] transition-colors",
                tab === t.k ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <t.icon className="size-3.5" /> {t.label}
            </button>
          ))}
        </div>

        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={tab} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: 0.22, ease: EASE }} className="mt-6">
            {/* ---------------- nodes ---------------- */}
            {tab === "nodes" && (
              <div>
                <div className="mb-4 flex items-center justify-between">
                  <p className="text-[13px] text-muted-foreground">Scheduling targets — each node maps to a Daytona region + snapshot with a capacity budget.</p>
                  <Button size="sm" className={cn("gap-1.5 rounded-full", touchPress)} onClick={() => setNodeNew(true)}>
                    <Plus className="size-3.5" /> Add node
                  </Button>
                </div>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {data.nodes.length === 0 && (
                    <p className="col-span-full rounded-2xl border border-dashed border-border p-8 text-center text-[13px] text-muted-foreground">
                      No nodes yet — new servers fall back to the Daytona default region.
                    </p>
                  )}
                  {data.nodes.map((n) => (
                    <motion.div key={n.id} variants={staggerItem} whileHover={{ y: -3, transition: springSnappy }} className="rounded-2xl border border-border bg-card p-5">
                      <div className="flex items-center gap-2">
                        <LiveDot tone={n.status === "ACTIVE" ? "green" : n.status === "DRAINING" ? "amber" : "red"} />
                        <span className="font-mono text-[13px] font-medium">{n.name}</span>
                        <div className="flex-1" />
                        <button className="text-muted-foreground hover:text-foreground" onClick={() => setNodeEdit(n)}>
                          <Pencil className="size-3.5" />
                        </button>
                        <button
                          className="text-muted-foreground hover:text-destructive"
                          onClick={() => {
                            if (window.confirm(`Delete node ${n.name}?`)) void manage({ op: "node.delete", node: { id: n.id } });
                          }}
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                      <div className="mt-3 space-y-1 font-mono text-[11px] text-muted-foreground">
                        <div>region: {n.region || "(default)"}</div>
                        <div>snapshot: {n.snapshot}</div>
                      </div>
                      <div className="mt-3">
                        <div className="flex justify-between text-[11px] text-muted-foreground">
                          <span>scheduled</span>
                          <span>{n.used} / {n.capacity}</span>
                        </div>
                        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
                          <motion.div
                            className="h-full rounded-full bg-foreground"
                            initial={{ width: 0 }}
                            animate={{ width: `${Math.min(100, (n.used / Math.max(1, n.capacity)) * 100)}%` }}
                            transition={{ duration: 0.6, ease: EASE }}
                          />
                        </div>
                      </div>
                      {n.note && <p className="mt-3 text-[12px] text-muted-foreground">{n.note}</p>}
                    </motion.div>
                  ))}
                </div>

                {/* live daytona telemetry */}
                <h3 className="mt-10 font-mono text-[11px] uppercase tracking-[0.2em] text-muted-foreground">Live MC sandboxes (Daytona)</h3>
                <div className="mt-3 overflow-hidden rounded-2xl border border-border">
                  <table className="w-full text-left text-[12.5px]">
                    <thead className="bg-card text-muted-foreground">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">sandbox</th>
                        <th className="px-4 py-2.5 font-medium">server</th>
                        <th className="px-4 py-2.5 font-medium">state</th>
                        <th className="px-4 py-2.5 font-medium">vCPU</th>
                        <th className="px-4 py-2.5 font-medium">mem</th>
                        <th className="px-4 py-2.5 font-medium">disk</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.sandboxes.length === 0 && (
                        <tr><td colSpan={6} className="px-4 py-6 text-center text-muted-foreground">No MC sandboxes running right now.</td></tr>
                      )}
                      {data.sandboxes.map((b) => (
                        <tr key={b.id} className="border-t border-border/60">
                          <td className="px-4 py-2.5 font-mono text-[11px]">{b.id.slice(0, 10)}…</td>
                          <td className="px-4 py-2.5">{b.serverName}</td>
                          <td className="px-4 py-2.5"><LiveDot tone={b.state === "started" || b.state === "running" ? "green" : "amber"} /> {b.state ?? "?"}</td>
                          <td className="px-4 py-2.5">{b.cpu ?? "—"}</td>
                          <td className="px-4 py-2.5">{b.memory ? `${(b.memory / 1024).toFixed(1)} GB` : "—"}</td>
                          <td className="px-4 py-2.5">{b.disk ? `${b.disk} GB` : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* ---------------- plans ---------------- */}
            {tab === "plans" && (
              <div>
                <div className="mb-4 flex items-center justify-between">
                  <p className="text-[13px] text-muted-foreground">Hosting tiers — shown live on /mc. Deactivate instead of deleting when servers exist.</p>
                  <Button size="sm" className={cn("gap-1.5 rounded-full", touchPress)} onClick={() => setPlanNew(true)}>
                    <Plus className="size-3.5" /> Add plan
                  </Button>
                </div>
                <div className="grid gap-3">
                  {data.plans.map((p) => (
                    <motion.div key={p.id} layout className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card px-5 py-4">
                      <div className="min-w-[140px]">
                        <div className="font-serif-display text-[15px] font-semibold">{p.displayName}</div>
                        <div className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-muted-foreground">{p.slug} · #{p.sort}</div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {[
                          { icon: Cpu, t: `${p.cpu} vCPU` },
                          { icon: Layers, t: `${(p.ramMb / 1024).toFixed(p.ramMb % 1024 ? 1 : 0)} GB` },
                          { icon: Users, t: `${p.maxPlayers}p` },
                          { icon: Activity, t: `${p.durationDays}d cycle` },
                          { icon: Server, t: `${p.maxServersPerUser}/user` },
                        ].map((c) => (
                          <span key={c.t} className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2.5 py-1 font-mono text-[10.5px] text-muted-foreground">
                            <c.icon className="size-3" /> {c.t}
                          </span>
                        ))}
                      </div>
                      <div className="flex-1" />
                      <span className={cn("rounded-full px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.14em]", p.active ? "bg-foreground text-background" : "border border-border text-muted-foreground")}>
                        {p.active ? "active" : "hidden"}
                      </span>
                      <span className="font-mono text-[10.5px] text-muted-foreground">{p.inUse} in use</span>
                      <Button size="sm" variant="outline" className={cn("h-8 gap-1 rounded-full text-[12px]", touchPress)} onClick={() => setPlanEdit(p)}>
                        <Pencil className="size-3" /> Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className={cn("h-8 rounded-full text-[12px] text-muted-foreground", touchPress)}
                        onClick={() => {
                          if (window.confirm(`Delete plan ${p.displayName}?`)) void manage({ op: "plan.delete", plan: { id: p.id } });
                        }}
                      >
                        <Trash2 className="size-3" />
                      </Button>
                    </motion.div>
                  ))}
                </div>
              </div>
            )}

            {/* ---------------- servers ---------------- */}
            {tab === "servers" && (
              <div className="overflow-x-auto rounded-2xl border border-border">
                <table className="w-full min-w-[860px] text-left text-[12.5px]">
                  <thead className="bg-card text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3 font-medium">Server</th>
                      <th className="px-4 py-3 font-medium">Owner</th>
                      <th className="px-4 py-3 font-medium">Plan</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 font-medium">Tunnel</th>
                      <th className="px-4 py-3 font-medium">Expires</th>
                      <th className="px-4 py-3 font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.servers.length === 0 && (
                      <tr><td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">No servers yet.</td></tr>
                    )}
                    {data.servers.map((sv) => (
                      <tr key={sv.id} className="border-t border-border/60 align-middle">
                        <td className="px-4 py-3">
                          <div className="font-medium">{sv.name}</div>
                          <div className="font-mono text-[10px] text-muted-foreground">{sv.nodeName ?? "auto"} · {sv.renewalCount} renewals</div>
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">{sv.ownerEmail}</td>
                        <td className="px-4 py-3">{sv.planName}</td>
                        <td className="px-4 py-3">
                          <span className="inline-flex items-center gap-1.5">
                            <LiveDot tone={sv.status === "RUNNING" ? "green" : sv.status === "ERROR" || sv.status === "SUSPENDED" ? "red" : sv.status === "PROVISIONING" ? "amber" : "gray"} />
                            {sv.status.toLowerCase()}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px]">{sv.tunnelAddress ?? "—"}</td>
                        <td className="px-4 py-3 font-mono text-[11px]">{new Date(sv.expiresAt).toISOString().slice(0, 10)}</td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap gap-1">
                            <IconBtn title="Start" onClick={() => void serverAction(sv.id, "start")} icon={<Play className="size-3" />} />
                            <IconBtn title="Stop" onClick={() => void serverAction(sv.id, "stop")} icon={<Square className="size-3" />} />
                            <IconBtn title="Restart" onClick={() => void serverAction(sv.id, "restart")} icon={<RefreshCw className="size-3" />} />
                            <IconBtn title="Renew" onClick={() => void serverAction(sv.id, "renew")} icon={<ScrollText className="size-3" />} />
                            <IconBtn title="Extend 7d" onClick={() => void serverAction(sv.id, "extend", { days: 7 })} icon={<span className="text-[10px]">+7</span>} />
                            <IconBtn title={sv.adminLocked ? "Unlock" : "Suspend"} onClick={() => void serverAction(sv.id, sv.adminLocked ? "unlock" : "suspend")} icon={sv.adminLocked ? <Unlock className="size-3" /> : <ShieldCheck className="size-3" />} />
                            <IconBtn
                              title="Delete"
                              danger
                              onClick={() => {
                                if (window.confirm(`Delete ${sv.name} of ${sv.ownerEmail}?`)) void serverAction(sv.id, "delete");
                              }}
                              icon={<Trash2 className="size-3" />}
                            />
                            <IconBtn title="Terminal" onClick={() => { setTermServer(sv.id); setTab("terminal"); }} icon={<Terminal className="size-3" />} />
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* ---------------- terminal ---------------- */}
            {tab === "terminal" && (
              <div>
                <div className="mb-4 flex flex-wrap items-center gap-3">
                  <Terminal className="size-4 text-muted-foreground" />
                  <select
                    value={termServer ?? ""}
                    onChange={(e) => setTermServer(e.target.value || null)}
                    className="h-9 max-w-xs rounded-full border border-input bg-card px-3 text-[13px]"
                  >
                    <option value="">— select a server —</option>
                    {termOptions.map((sv) => (
                      <option key={sv.id} value={sv.id}>
                        {sv.name} · {sv.ownerEmail} · {sv.status.toLowerCase()}
                      </option>
                    ))}
                  </select>
                  {termServer && (
                    <div className="flex flex-wrap gap-1.5">
                      {["tmux attach-tip: capture-pane -t mc -p | tail -30", "tail -50 /opt/kkmc/mc.log", "df -h /", "free -m", "ps aux | grep java", "uptime"].map((q) => (
                        <span key={q} className="rounded-full border border-border bg-card px-2.5 py-1 font-mono text-[10px] text-muted-foreground">
                          {q.split(": ")[1] ?? q}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <McTerminal serverId={termServer} serverName={data.servers.find((x) => x.id === termServer)?.name ?? ""} />
                <p className="mt-3 text-[12px] text-muted-foreground">
                  Full root shell in the sandbox — tmux sessions <code className="font-mono">mc</code> and <code className="font-mono">playit</code> hold the server and tunnel.
                </p>
              </div>
            )}
          </motion.div>
        </AnimatePresence>

        {/* event feed */}
        <h3 className="mt-12 font-mono text-[11px] uppercase tracking-[0.2em] text-muted-foreground">Fleet event feed</h3>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {data.events.map((e) => (
            <div key={e.id} className="flex items-start gap-2.5 rounded-xl border border-border bg-card px-3.5 py-2.5 text-[12px]">
              <span className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", e.kind === "error" || e.kind === "expire" ? "bg-red-500" : e.kind === "tunnel" || e.kind === "start" ? "bg-emerald-500" : "bg-zinc-400")} />
              <div className="min-w-0 flex-1">
                <span className="font-medium">{e.serverName}</span> <span className="text-muted-foreground">{e.message}</span>
              </div>
              <span className="font-mono text-[10px] text-muted-foreground/70">{new Date(e.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
            </div>
          ))}
          {data.events.length === 0 && <p className="text-[13px] text-muted-foreground">No fleet events yet.</p>}
        </div>
      </div>

      {(planEdit || planNew) && (
        <PlanEditor
          initial={planEdit}
          onClose={() => {
            setPlanEdit(null);
            setPlanNew(false);
          }}
          onSaved={() => void load()}
        />
      )}
      {(nodeEdit || nodeNew) && (
        <NodeEditor
          initial={nodeEdit}
          onClose={() => {
            setNodeEdit(null);
            setNodeNew(false);
          }}
          onSaved={() => void load()}
        />
      )}
    </div>
  );
}

function IconBtn({ title, onClick, icon, danger }: { title: string; onClick: () => void; icon: React.ReactNode; danger?: boolean }) {
  return (
    <button
      title={title}
      onClick={onClick}
      className={cn(
        "grid size-7 place-items-center rounded-full border border-border text-muted-foreground transition-colors hover:border-foreground/50 hover:text-foreground",
        danger && "hover:border-destructive/60 hover:text-destructive",
      )}
    >
      {icon}
    </button>
  );
}

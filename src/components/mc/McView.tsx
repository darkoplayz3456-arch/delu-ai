"use client";

/**
 * McView — the Minecraft hosting section of K K Cloud (route: /mc).
 *
 * Guests get the marketing page (hero, real plan tiers, how-it-works);
 * signed-in users get the hosting dashboard: their servers, live statuses,
 * creation flow, renewals. Shares the platform's monochrome design language
 * and animation system — no exceptions.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  ArrowRight,
  Blocks,
  Cpu,
  Gamepad2,
  Globe2,
  Infinity as InfinityIcon,
  Layers,
  Play,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  Ticket,
  Trash2,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { authHeaders } from "@/lib/auth-token";
import { useAuthStore } from "@/lib/store";
import { AnimatedNumber, AuroraBackdrop, EASE, LiveDot, springSnappy, staggerContainer, staggerItem, touchPress, useIsTouchLike, useMotionAllowed } from "@/lib/motion";
import { McServerPanel, statusTone, timeLeft, type McServerDto } from "@/components/mc/McServerPanel";

/* ------------------------------------------------------------------ types */

interface PlanDto {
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
  features: string[];
  usedByMe: number;
}

/* ------------------------------------------------------------------ chrome */

function McHeader({ signedIn }: { signedIn: boolean }) {
  return (
    <header className="sticky top-0 z-40 border-b border-border/70 bg-background/90 backdrop-blur">
      <nav aria-label="Minecraft hosting" className="mx-auto flex h-14 w-full max-w-6xl items-center gap-2 px-4 sm:px-6">
        <Link href="/" className={cn("flex items-center gap-2", touchPress)}>
          <span aria-hidden className="grid size-6 place-items-center rounded-[7px] bg-foreground font-serif-display text-[13px] font-bold leading-none text-background">
            K
          </span>
          <span className="font-serif-display text-[15px] font-semibold tracking-tight">K K Cloud</span>
        </Link>
        <span className="ml-1 hidden font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground lg:inline">
          Minecraft Hosting
        </span>
        <div className="flex-1" />
        <a href="#plans" className="hidden rounded-full px-3 text-[13px] text-muted-foreground hover:text-foreground md:block md:min-h-[44px]">
          Plans
        </a>
        <a href="#how" className="hidden rounded-full px-3 text-[13px] text-muted-foreground hover:text-foreground md:block md:min-h-[44px]">
          How it works
        </a>
        {signedIn ? (
          <Button asChild size="sm" className={cn("gap-1.5 rounded-full px-3 text-[13px]", touchPress)}>
            <a href="/mc/admin" className="hidden sm:inline-flex">
              <ShieldCheck className="size-3.5" /> Admin
            </a>
          </Button>
        ) : (
          <Button asChild size="sm" className={cn("gap-1.5 rounded-full px-3 text-[13px]", touchPress)}>
            <Link href="/">Sign in</Link>
          </Button>
        )}
        <Button asChild size="sm" variant="outline" className={cn("gap-1.5 rounded-full px-3 text-[13px]", touchPress)}>
          <Link href="/">
            Back to builder <ArrowRight className="size-3.5" />
          </Link>
        </Button>
      </nav>
    </header>
  );
}

/* ------------------------------------------------------------------ guest */

const HERO_WORDS = ["Host", "your", "Minecraft", "server", "in", "the", "cloud."];

function GuestHero({ onStart }: { onStart: () => void }) {
  const reduced = useReducedMotion();
  return (
    <section className="relative overflow-hidden">
      <AuroraBackdrop intensity={0.7} />
      <div className="relative mx-auto flex w-full max-w-6xl flex-col items-center px-4 pb-14 pt-16 sm:px-6 sm:pt-24">
        <motion.p
          initial={reduced ? false : { opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: "easeOut" }}
          className="flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1 font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground sm:text-[11px]"
        >
          <LiveDot tone="green" />
          Real cloud VMs · public join addresses · free plans
        </motion.p>

        <motion.h1
          initial={reduced ? false : "hidden"}
          animate="show"
          variants={staggerContainer(0.07, 0.05)}
          className="mt-6 max-w-4xl text-center font-serif-display text-[clamp(2.4rem,7vw,4.6rem)] font-semibold leading-[1.08] tracking-[-0.02em]"
        >
          {HERO_WORDS.map((w) => (
            <motion.span key={w} className="inline-block" variants={{ hidden: { opacity: 0, y: 18 }, show: { opacity: 1, y: 0, transition: { duration: 0.55, ease: EASE } } }}>
              {w === "Minecraft" ? <span className="text-brand">{w}</span> : w}
              {"\u00A0"}
            </motion.span>
          ))}
        </motion.h1>

        <motion.p
          initial={reduced ? false : { opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.4, duration: 0.5, ease: EASE }}
          className="mt-5 max-w-2xl text-center text-[15px] leading-relaxed text-muted-foreground sm:text-[16px]"
        >
          Pick a plan, name your world, and K K Cloud provisions a real Daytona VM — Java 21, Paper server,
          a playit.gg tunnel your friends can join from anywhere, and a live console. Renew in one click.
        </motion.p>

        <motion.div
          initial={reduced ? false : { opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.55, duration: 0.5, ease: EASE }}
          className="mt-8 flex flex-wrap items-center justify-center gap-3"
        >
          <Button size="lg" className={cn("gap-2 rounded-full px-6 text-[14px]", touchPress)} onClick={onStart}>
            <Gamepad2 className="size-4" /> Start hosting — free
          </Button>
          <Button asChild size="lg" variant="outline" className={cn("gap-2 rounded-full px-6 text-[14px]", touchPress)}>
            <a href="#plans">
              Compare plans <ArrowRight className="size-4" />
            </a>
          </Button>
        </motion.div>

        <motion.div
          initial={reduced ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.8, duration: 0.6 }}
          className="mt-10 grid w-full max-w-3xl grid-cols-2 gap-3 sm:grid-cols-4"
        >
          {[
            { icon: Server, k: "Daytona VM", v: "full root" },
            { icon: Globe2, k: "playit.gg", v: "global join" },
            { icon: Blocks, k: "Live console", v: "commands" },
            { icon: InfinityIcon, k: "Renewals", v: "one click" },
          ].map((f, i) => (
            <motion.div
              key={f.k}
              variants={staggerItem}
              initial={reduced ? false : "hidden"}
              animate="show"
              custom={i}
              className="rounded-2xl border border-border bg-card/80 px-4 py-3 text-center backdrop-blur"
            >
              <f.icon className="mx-auto size-4 text-muted-foreground" />
              <div className="mt-1.5 text-[13px] font-medium">{f.k}</div>
              <div className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-muted-foreground">{f.v}</div>
            </motion.div>
          ))}
        </motion.div>
      </div>
    </section>
  );
}

function HowItWorks() {
  const steps = [
    { n: "01", t: "Pick a plan", d: "Dirt to Diamond — every tier is free while the platform is in open beta." },
    { n: "02", t: "Name your world", d: "We schedule it onto a node and boot a fresh Daytona sandbox with OpenJDK 21." },
    { n: "03", t: "Claim your tunnel", d: "One click on the playit.gg claim page gives your server a public address." },
    { n: "04", t: "Play & renew", d: "Manage everything from the live console; renew or auto-renew to keep the world alive." },
  ];
  const reduced = useReducedMotion();
  return (
    <section id="how" className="mx-auto w-full max-w-6xl px-4 py-20 sm:px-6">
      <motion.h2
        initial={reduced ? false : { opacity: 0, y: 12 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: "-80px" }}
        transition={{ duration: 0.5, ease: EASE }}
        className="font-serif-display text-3xl font-semibold tracking-tight sm:text-4xl"
      >
        From zero to joinable in minutes
      </motion.h2>
      <motion.div
        variants={staggerContainer(0.08)}
        initial={reduced ? false : "hidden"}
        whileInView="show"
        viewport={{ once: true, margin: "-60px" }}
        className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        {steps.map((s) => (
          <motion.div
            key={s.n}
            variants={{
              hidden: { opacity: 0, y: 16 },
              show: { opacity: 1, y: 0, transition: { duration: 0.45, ease: EASE } },
            }}
            whileHover={{ y: -5, transition: springSnappy }}
            className="group rounded-2xl border border-border bg-card p-5"
          >
            <div className="font-mono text-[11px] tracking-[0.2em] text-muted-foreground">{s.n}</div>
            <div className="mt-2 text-[15px] font-semibold">{s.t}</div>
            <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">{s.d}</p>
            <motion.div className="mt-4 h-px origin-left bg-gradient-to-r from-foreground/40 to-transparent" initial={{ scaleX: 0 }} whileInView={{ scaleX: 1 }} viewport={{ once: true }} transition={{ duration: 0.7, delay: 0.2, ease: EASE }} />
          </motion.div>
        ))}
      </motion.div>
    </section>
  );
}

/* ------------------------------------------------------------------ plans */

function PlanCard({
  plan,
  featured,
  cta,
  onSelect,
}: {
  plan: PlanDto;
  featured?: boolean;
  cta: string;
  onSelect: () => void;
}) {
  const allowed = useMotionAllowed();
  return (
    <motion.div
      variants={staggerItem}
      whileHover={allowed ? { y: -6, transition: springSnappy } : undefined}
      className={cn(
        "relative flex flex-col rounded-3xl border bg-card p-6",
        featured ? "border-foreground/50 shadow-[0_0_0_1px_color-mix(in_srgb,var(--foreground)_12%,transparent),0_18px_50px_-20px_color-mix(in_srgb,var(--foreground)_35%,transparent)]" : "border-border",
      )}
    >
      {featured && (
        <span className="absolute -top-3 left-6 rounded-full bg-foreground px-3 py-1 font-mono text-[9.5px] uppercase tracking-[0.18em] text-background">
          most popular
        </span>
      )}
      <div className="flex items-baseline justify-between">
        <h3 className="font-serif-display text-xl font-semibold">{plan.displayName}</h3>
        <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">{plan.priceLabel}</span>
      </div>
      <p className="mt-1.5 min-h-[36px] text-[13px] text-muted-foreground">{plan.blurb}</p>
      <div className="mt-4 grid grid-cols-3 gap-2 text-center">
        {[
          { icon: Cpu, v: `${plan.cpu} vCPU` },
          { icon: Layers, v: `${(plan.ramMb / 1024).toFixed(plan.ramMb % 1024 ? 1 : 0)} GB` },
          { icon: Users, v: `${plan.maxPlayers} players` },
        ].map((m) => (
          <div key={m.v} className="rounded-xl border border-border/70 bg-background px-2 py-2.5">
            <m.icon className="mx-auto size-3.5 text-muted-foreground" />
            <div className="mt-1 text-[12px] font-medium">{m.v}</div>
          </div>
        ))}
      </div>
      <ul className="mt-4 space-y-1.5">
        {plan.features.slice(0, 5).map((f) => (
          <li key={f} className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
            <span className="size-1 rounded-full bg-foreground/60" /> {f}
          </li>
        ))}
      </ul>
      <div className="mt-5 flex-1" />
      <div className="flex items-center justify-between text-[12px] text-muted-foreground">
        <span>{plan.durationDays}-day cycle</span>
        {plan.usedByMe > 0 && <span className="font-mono text-[10.5px]">{plan.usedByMe} active</span>}
      </div>
      <Button
        className={cn("mt-3 gap-1.5 rounded-full", touchPress)}
        size="sm"
        variant={featured ? "default" : "outline"}
        onClick={onSelect}
      >
        {cta} <ArrowRight className="size-3.5" />
      </Button>
    </motion.div>
  );
}

/* ------------------------------------------------------------------ dashboard */

function ServerCard({
  s,
  onOpen,
  onAct,
  busy,
}: {
  s: McServerDto;
  onOpen: () => void;
  onAct: (action: string) => void;
  busy: boolean;
}) {
  const tone = statusTone(s.status);
  const allowed = useMotionAllowed();
  return (
    <motion.div
      layout
      variants={staggerItem}
      whileHover={allowed ? { y: -4, transition: springSnappy } : undefined}
      className="relative flex flex-col overflow-hidden rounded-2xl border border-border bg-card p-5"
    >
      {s.status === "RUNNING" && (
        <motion.span
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-foreground/60 to-transparent"
          animate={allowed ? { opacity: [0.2, 0.8, 0.2] } : undefined}
          transition={{ duration: 2.4, repeat: Infinity, ease: "easeInOut" }}
        />
      )}
      <div className="flex items-center gap-2">
        <LiveDot tone={tone.dot} />
        <span className="text-[12px] font-medium text-muted-foreground">{tone.label}</span>
        <div className="flex-1" />
        <span className="rounded-full bg-foreground/90 px-2 py-0.5 font-mono text-[9.5px] uppercase tracking-[0.14em] text-background">
          {s.planName ?? "plan"}
        </span>
      </div>
      <button onClick={onOpen} className="mt-3 text-left">
        <h3 className="font-serif-display text-lg font-semibold leading-tight hover:underline hover:underline-offset-4">{s.name}</h3>
      </button>
      <p className="mt-1 text-[12px] text-muted-foreground">
        {s.statusMessage ?? tone.label} · renews {timeLeft(s.expiresAt)}
      </p>
      {s.tunnelAddress ? (
        <button
          className="mt-3 flex w-full items-center gap-2 rounded-xl border border-border bg-background px-3 py-2 text-left font-mono text-[11.5px] hover:border-foreground/40"
          onClick={() => void navigator.clipboard?.writeText(s.tunnelAddress ?? "")}
          title="Click to copy the join address"
        >
          <Ticket className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">{s.tunnelAddress}</span>
        </button>
      ) : s.tunnelClaimUrl ? (
        <a
          className="mt-3 flex w-full items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-[12px] text-amber-600 dark:text-amber-400"
          href={s.tunnelClaimUrl}
          target="_blank"
          rel="noreferrer"
        >
          <Ticket className="size-3.5 shrink-0" /> Claim tunnel to get join address
        </a>
      ) : (
        <div className="mt-3 rounded-xl border border-dashed border-border px-3 py-2 font-mono text-[11px] text-muted-foreground">
          {s.status === "PROVISIONING" ? `building · ${s.provisionStep}` : "no tunnel yet"}
        </div>
      )}
      <div className="mt-4 flex flex-wrap gap-1.5">
        {s.status === "RUNNING" ? (
          <>
            <Button size="sm" variant="outline" className={cn("h-8 gap-1 rounded-full text-[12px]", touchPress)} disabled={busy} onClick={() => onAct("restart")}>
              <RefreshCw className="size-3" /> Restart
            </Button>
            <Button size="sm" variant="outline" className={cn("h-8 gap-1 rounded-full text-[12px]", touchPress)} disabled={busy} onClick={() => onAct("stop")}>
              Stop
            </Button>
          </>
        ) : (
          s.status !== "PROVISIONING" && (
            <Button size="sm" className={cn("h-8 gap-1 rounded-full text-[12px]", touchPress)} disabled={busy} onClick={() => onAct("start")}>
              <Play className="size-3" /> Start
            </Button>
          )
        )}
        <Button size="sm" variant="outline" className={cn("h-8 rounded-full text-[12px]", touchPress)} disabled={busy} onClick={() => onAct("renew")}>
          Renew
        </Button>
        <div className="flex-1" />
        <Button size="sm" variant="ghost" className={cn("h-8 rounded-full text-[12px] text-muted-foreground", touchPress)} disabled={busy} onClick={() => onAct("delete")}>
          <Trash2 className="size-3" />
        </Button>
      </div>
    </motion.div>
  );
}

function CreateServerDialog({
  open,
  plans,
  onClose,
  onCreated,
}: {
  open: boolean;
  plans: PlanDto[];
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const [name, setName] = useState("");
  const [planId, setPlanId] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open && !planId && plans.length > 0) setPlanId(plans[0].id);
  }, [open, plans, planId]);

  const create = async () => {
    if (!planId) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch("/api/mc/servers", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        credentials: "include",
        body: JSON.stringify({ planId, name }),
      });
      const j = (await r.json().catch(() => ({}))) as { id?: string; error?: string };
      if (r.ok && j.id) {
        onCreated(j.id);
      } else {
        setErr(j.error ?? "Could not create the server");
      }
    } catch {
      setErr("Network error — try again");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => (v ? undefined : onClose())}>
      <DialogContent className="max-w-2xl rounded-3xl border-border bg-background">
        <DialogHeader>
          <DialogTitle className="font-serif-display text-xl">New Minecraft server</DialogTitle>
          <DialogDescription>Name your world and pick a tier. Provisioning starts immediately.</DialogDescription>
        </DialogHeader>
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Obsidian Kingdom"
          maxLength={31}
          className="rounded-full bg-card"
        />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {plans.map((p) => (
            <button
              key={p.id}
              onClick={() => setPlanId(p.id)}
              className={cn(
                "rounded-2xl border p-4 text-left transition-all",
                planId === p.id ? "border-foreground shadow-[0_0_0_1px_var(--foreground)]" : "border-border hover:border-foreground/40",
              )}
            >
              <div className="font-serif-display text-[15px] font-semibold">{p.displayName}</div>
              <div className="mt-1 font-mono text-[10.5px] uppercase tracking-[0.12em] text-muted-foreground">
                {p.cpu} vCPU · {(p.ramMb / 1024).toFixed(p.ramMb % 1024 ? 1 : 0)} GB
              </div>
              <div className="mt-2 text-[11.5px] text-muted-foreground">
                {p.maxPlayers} players · {p.durationDays}d cycle
              </div>
              {p.usedByMe >= p.maxServersPerUser && <div className="mt-2 font-mono text-[10px] text-amber-600">limit reached on this tier</div>}
            </button>
          ))}
        </div>
        {err && <p className="text-[13px] text-red-500">{err}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" className="rounded-full" onClick={onClose}>
            Cancel
          </Button>
          <Button className={cn("gap-1.5 rounded-full", touchPress)} disabled={busy || name.trim().length < 2 || !planId} onClick={() => void create()}>
            {busy ? "Provisioning…" : "Create server"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ root view */

export function McView() {
  const user = useAuthStore((s) => s.user);
  const signedIn = !!user;
  const [plans, setPlans] = useState<PlanDto[]>([]);
  const [servers, setServers] = useState<McServerDto[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const allowed = useMotionAllowed();
  const isTouch = useIsTouchLike();

  const loadPlans = useCallback(async () => {
    const r = await fetch("/api/mc/plans", { headers: authHeaders(), credentials: "include", cache: "no-store" })
      .then((x) => (x.ok ? x.json() : null))
      .catch(() => null);
    if (r?.plans) setPlans(r.plans as PlanDto[]);
  }, []);

  const loadServers = useCallback(async () => {
    if (!signedIn) return;
    const r = await fetch("/api/mc/servers", { headers: authHeaders(), credentials: "include", cache: "no-store" })
      .then((x) => (x.ok ? x.json() : null))
      .catch(() => null);
    if (r?.servers) setServers(r.servers as McServerDto[]);
    setLoaded(true);
  }, [signedIn]);

  useEffect(() => {
    void loadPlans();
    void loadServers();
    const t = setInterval(() => void loadServers(), 5000);
    return () => clearInterval(t);
  }, [loadPlans, loadServers]);

  const act = useCallback(
    async (id: string, action: string) => {
      if (action === "delete" && !window.confirm("Delete this server permanently?")) return;
      setBusyId(id);
      try {
        await fetch(`/api/mc/servers/${id}`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          credentials: "include",
          body: JSON.stringify({ action }),
        });
        await loadServers();
      } finally {
        setBusyId(null);
      }
    },
    [loadServers],
  );

  const stats = useMemo(
    () => ({
      live: servers.filter((s) => s.status === "RUNNING").length,
      plans: plans.length,
      maxPlayers: servers.filter((s) => s.status === "RUNNING").reduce((a, s) => a + (s.maxPlayers ?? 0), 0),
    }),
    [servers, plans],
  );

  const goAuth = () => {
    try {
      window.sessionStorage.setItem("kk-stage", "auth");
    } catch {
      /* ignore */
    }
    window.location.href = "/";
  };

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <McHeader signedIn={signedIn} />

      <AnimatePresence mode="wait" initial={false}>
        {openId ? (
          <motion.div key="detail" initial={allowed ? { opacity: 0, x: 24 } : false} animate={{ opacity: 1, x: 0 }} exit={allowed ? { opacity: 0, x: -24 } : undefined} transition={{ duration: 0.3, ease: EASE }}>
            <McServerPanel serverId={openId} onBack={() => setOpenId(null)} onChanged={() => void loadServers()} />
          </motion.div>
        ) : (
          <motion.div key="list" initial={allowed ? { opacity: 0 } : false} animate={{ opacity: 1 }} exit={allowed ? { opacity: 0 } : undefined} transition={{ duration: 0.25 }}>
            {!signedIn ? (
              <GuestHero onStart={goAuth} />
            ) : (
              <section className="relative mx-auto w-full max-w-6xl px-4 pt-10 sm:px-6">
                <motion.div initial={allowed ? { opacity: 0, y: 12 } : false} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease: EASE }} className="flex flex-wrap items-end justify-between gap-4">
                  <div>
                    <h1 className="font-serif-display text-3xl font-semibold tracking-tight sm:text-4xl">Your servers</h1>
                    <p className="mt-1.5 text-[13.5px] text-muted-foreground">
                      {stats.live} live · capacity for {stats.maxPlayers} players · renewals keep worlds forever
                    </p>
                  </div>
                  <Button size="lg" className={cn("gap-2 rounded-full px-5", touchPress)} onClick={() => setCreateOpen(true)}>
                    <Plus className="size-4" /> New server
                  </Button>
                </motion.div>

                <motion.div variants={staggerContainer(0.06)} initial={allowed && !isTouch ? "hidden" : false} animate="show" className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {servers.map((s) => (
                    <ServerCard key={s.id} s={s} onOpen={() => setOpenId(s.id)} onAct={(a) => void act(s.id, a)} busy={busyId === s.id} />
                  ))}
                  {loaded && servers.length === 0 && (
                    <motion.div variants={staggerItem} className="col-span-full rounded-2xl border border-dashed border-border p-10 text-center">
                      <Gamepad2 className="mx-auto size-8 text-muted-foreground" />
                      <p className="mt-3 text-[14px] font-medium">No servers yet</p>
                      <p className="mt-1 text-[13px] text-muted-foreground">Spin up your first world — it takes about two minutes to build.</p>
                      <Button className={cn("mt-5 gap-1.5 rounded-full", touchPress)} onClick={() => setCreateOpen(true)}>
                        <Plus className="size-3.5" /> Create your first server
                      </Button>
                    </motion.div>
                  )}
                </motion.div>
              </section>
            )}

            {/* plans */}
            <section id="plans" className="mx-auto w-full max-w-6xl px-4 py-20 sm:px-6">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <h2 className="font-serif-display text-3xl font-semibold tracking-tight sm:text-4xl">Plans that renew with you</h2>
                <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
                  <AnimatedNumber value={stats.plans} /> tiers · all free in beta
                </p>
              </div>
              <motion.div variants={staggerContainer(0.07)} initial={allowed ? "hidden" : false} whileInView="show" viewport={{ once: true, margin: "-60px" }} className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {plans.map((p, i) => (
                  <PlanCard
                    key={p.id}
                    plan={p}
                    featured={i === 1}
                    cta={signedIn ? (p.usedByMe >= p.maxServersPerUser ? "Tier full" : "Deploy this") : "Sign in to use"}
                    onSelect={() => (signedIn ? setCreateOpen(true) : goAuth())}
                  />
                ))}
              </motion.div>
              {plans.length === 0 && <p className="mt-6 text-center text-[13px] text-muted-foreground">Loading plans…</p>}
            </section>

            {!signedIn && <HowItWorks />}

            <footer className="border-t border-border/70 py-10 text-center">
              <p className="font-mono text-[10.5px] uppercase tracking-[0.2em] text-muted-foreground">
                K K Cloud · Minecraft Hosting · powered by Daytona VMs + playit.gg
              </p>
              <Link href="/" className="mt-3 inline-block text-[13px] text-muted-foreground underline-offset-4 hover:underline">
                Build a website with the AI builder →
              </Link>
            </footer>
          </motion.div>
        )}
      </AnimatePresence>

      {signedIn && (
        <CreateServerDialog
          open={createOpen}
          plans={plans}
          onClose={() => setCreateOpen(false)}
          onCreated={(id) => {
            setCreateOpen(false);
            void loadServers();
            setOpenId(id);
          }}
        />
      )}
    </div>
  );
}

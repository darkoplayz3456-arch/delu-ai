"use client";

/**
 * PlansDialog — informational plan overview for this personal deployment.
 * FREE / PRO / MAX cards with animated entrances, count-up pricing and a
 * pulsing ring on the current plan (from GET /api/me/session-state). There is
 * no self-serve checkout: plan changes are admin-side only, so non-admins see
 * a clear "managed by the administrator" note instead of a dead pay button.
 */

import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  BadgePercent,
  Check,
  Copy,
  Crown,
  Flame,
  Globe,
  PartyPopper,
  ShieldCheck,
  TerminalSquare,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { authHeaders } from "@/lib/auth-token";
import { AnimatedNumber, EASE, springPop, springSnappy } from "@/lib/motion";
import { useUiStore } from "@/lib/store";
import {
  LAUNCH_EVENT,
  PHYSIX_CODE,
  eventPrice,
  PLANS,
  planDef,
  type PlanDef,
  type PlanId,
} from "@/lib/usage-constants";
import { cn } from "@/lib/utils";

/**
 * Dots texture for plan cards, defined inline (globals.css is off-limits here).
 * A neutral gray works on both light and dark themes.
 */
const PLAN_TEXTURE_CSS = `
.plan-texture {
  background-image: radial-gradient(circle at 1px 1px, rgba(127,127,127,0.35) 1px, transparent 0);
  background-size: 12px 12px;
  opacity: 0.5;
}
`;

const BADGE_TONE: Record<PlanId, string> = {
  FREE: "border-border bg-muted text-muted-foreground",
  PRO: "border-primary/40 bg-primary/15 text-primary",
  MAX: "border-emerald-500/40 bg-emerald-500/15 text-emerald-500",
};

function useCountdown(target: string) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, []);
  const end = new Date(target).getTime();
  const diff = Math.max(0, end - now);
  const d = Math.floor(diff / 86_400_000);
  const h = Math.floor((diff % 86_400_000) / 3_600_000);
  const m = Math.floor((diff % 3_600_000) / 60_000);
  const s = Math.floor((diff % 60_000) / 1_000);
  return { d, h, m, s, alive: diff > 0 };
}

/**
 * PAISA PHEK TAMASHA DEKH — the launch festival banner. Gold shimmer, live
 * countdown and a copyable coupon chip. Sits above the plan grid.
 */
function EventBanner() {
  const { d, h, m, s, alive } = useCountdown(LAUNCH_EVENT.endsAt);
  const [copied, setCopied] = useState(false);
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    <motion.div
      initial={{ opacity: 0, y: -8, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ type: "spring", stiffness: 240, damping: 24 }}
      className="relative overflow-hidden rounded-2xl border border-amber-500/40 bg-gradient-to-r from-amber-500/15 via-orange-500/10 to-amber-500/15 px-4 py-3.5"
      role="banner"
      aria-label={`${LAUNCH_EVENT.name} launch event`}
    >
      {/* drifting shimmer */}
      <motion.div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            "linear-gradient(115deg, transparent 20%, rgba(255,190,60,0.14) 45%, rgba(255,220,120,0.22) 50%, rgba(255,190,60,0.14) 55%, transparent 80%)",
          backgroundSize: "220% 100%",
        }}
        animate={{ backgroundPosition: ["220% 0%", "-120% 0%"] }}
        transition={{ duration: 5.5, repeat: Infinity, ease: "linear" }}
      />
      <div className="relative flex flex-wrap items-center gap-x-3 gap-y-2">
        <motion.span
          className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-amber-500/40 bg-amber-500/15 text-amber-500"
          animate={{ rotate: [0, -8, 8, 0] }}
          transition={{ duration: 2.6, repeat: Infinity, ease: "easeInOut" }}
        >
          <PartyPopper className="size-4.5" aria-hidden />
        </motion.span>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-[13px] font-bold tracking-wide text-amber-500">
            {LAUNCH_EVENT.name}
            <motion.span
              animate={{ scale: [1, 1.18, 1] }}
              transition={{ duration: 1.6, repeat: Infinity }}
              className="inline-flex"
            >
              <Flame className="size-3.5" aria-hidden />
            </motion.span>
          </p>
          <p className="truncate text-[11.5px] text-muted-foreground">
            {LAUNCH_EVENT.tagline}
          </p>
        </div>
        {/* countdown */}
        {alive && (
          <div className="flex items-center gap-1 font-mono text-[11px] text-amber-500/90" aria-label="Event countdown">
            {[d, h, m, s].map((v, i) => (
              <span key={i} className="inline-flex items-center gap-1">
                <span className="rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 tabular-nums">
                  {pad(v)}
                </span>
                {i < 3 && <span className="text-amber-500/50">:</span>}
              </span>
            ))}
          </div>
        )}
        {/* coupon */}
        <motion.button
          type="button"
          onClick={() => {
            void navigator.clipboard?.writeText(LAUNCH_EVENT.coupon).catch(() => {});
            setCopied(true);
            setTimeout(() => setCopied(false), 1_600);
          }}
          whileHover={{ scale: 1.04 }}
          whileTap={{ scale: 0.95 }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-amber-500/50 bg-amber-500/10 px-2.5 py-1.5 font-mono text-[11px] font-semibold text-amber-500 transition-colors hover:bg-amber-500/20"
          aria-label={`Copy coupon code ${LAUNCH_EVENT.coupon}`}
        >
          <BadgePercent className="size-3.5" aria-hidden />
          {LAUNCH_EVENT.coupon}
          <AnimatePresence mode="wait" initial={false}>
            {copied ? (
              <motion.span key="ok" initial={{ opacity: 0, y: 3 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="text-[10px] text-emerald-500">
                copied
              </motion.span>
            ) : (
              <motion.span key="cp" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                <Copy className="size-3" aria-hidden />
              </motion.span>
            )}
          </AnimatePresence>
        </motion.button>
      </div>
    </motion.div>
  );
}

function PlanCard({
  plan,
  current,
  index = 0,
}: {
  plan: PlanDef;
  current: boolean;
  index?: number;
}) {
  const deal = plan.id === "PRO" || plan.id === "MAX" ? eventPrice(plan.id) : null;
  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: "spring", stiffness: 260, damping: 26, delay: Math.min(index * 0.07, 0.35) }}
      whileHover={{ y: -4 }}
      className={cn(
        "relative flex flex-col rounded-2xl border bg-card p-5",
        plan.id === "PRO" && "gradient-border-card",
        current && "ring-1 ring-primary/60",
      )}
    >
      {/* Animated selection ring on the current plan */}
      {current && (
        <motion.span
          aria-hidden
          className="pointer-events-none absolute -inset-px rounded-2xl"
          animate={{
            boxShadow: [
              "0 0 0 1px color-mix(in srgb, var(--primary) 30%, transparent)",
              "0 0 18px 2px color-mix(in srgb, var(--primary) 22%, transparent)",
              "0 0 0 1px color-mix(in srgb, var(--primary) 30%, transparent)",
            ],
          }}
          transition={{ duration: 2.4, repeat: Infinity, ease: "easeInOut" }}
        />
      )}

      {/* Texture layer: gradient accent + dot noise + radial sheen */}
      <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden rounded-2xl">
        <div className={cn("absolute inset-0 bg-gradient-to-br", plan.accent)} />
        <div className="plan-texture absolute inset-0" />
        <motion.div
          className="absolute inset-0"
          style={{
            backgroundImage:
              "radial-gradient(120% 80% at 50% 0%, rgba(255,255,255,0.08) 0%, transparent 70%)",
          }}
          animate={{ opacity: [0.6, 1, 0.6] }}
          transition={{ duration: 3.2, repeat: Infinity, ease: "easeInOut" }}
        />
      </div>

      <div className="relative flex h-full flex-col">
        {/* Card artwork header — AI-generated per-plan visual */}
        <motion.div
          className="relative -mx-5 -mt-5 mb-3 h-32 overflow-hidden rounded-t-2xl border-b bg-muted"
          initial={{ opacity: 0, scale: 1.06 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.55, ease: EASE, delay: Math.min(index * 0.07, 0.35) }}
        >
          <img
            src={plan.image}
            alt={`${plan.name} plan artwork`}
            className="size-full object-cover"
            loading="lazy"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-card via-card/30 to-transparent" />
          {plan.badge && (
            <motion.span
              initial={{ scale: 0.5, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ ...springPop, delay: 0.2 + Math.min(index * 0.07, 0.35) }}
              className={cn(
                "absolute right-3 top-3 inline-flex items-center rounded-full border bg-background/80 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide backdrop-blur",
                BADGE_TONE[plan.id],
              )}
            >
              {plan.badge}
            </motion.span>
          )}
        </motion.div>

        <p className="text-sm font-semibold">{plan.name}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">{plan.tagline}</p>

        <p className="mt-3">
          {deal ? (
            <span className="inline-flex flex-wrap items-baseline gap-x-2">
              <motion.span
                initial={{ opacity: 0, scale: 0.85 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ ...springPop, delay: 0.15 }}
                className="inline-flex items-center rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-500"
              >
                <BadgePercent className="mr-1 size-3" aria-hidden />
                {deal.off}% OFF
              </motion.span>
              <span className="text-sm text-muted-foreground line-through">{deal.old}</span>
              <AnimatedNumber
                value={Number.parseFloat(deal.now.replace("$", "")) || 0}
                format={(n) => (Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`)}
                className="text-3xl font-bold tracking-tight text-amber-500"
              />
              <span className="text-[10px] text-muted-foreground">first month</span>
            </span>
          ) : (
            <AnimatedNumber
              value={Number.parseFloat(plan.price.replace("$", "")) || 0}
              format={(n) => (Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`)}
              className="text-3xl font-bold tracking-tight"
            />
          )}{" "}
          <span className="text-xs text-muted-foreground">{plan.cadence}</span>
        </p>

        <ul className="mt-3 flex-1 space-y-1.5">
          {plan.perks.map((perk, perkIndex) => (
            <motion.li
              key={perk}
              initial={{ opacity: 0, x: -8 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.3, delay: 0.25 + perkIndex * 0.05, ease: EASE }}
              className="flex items-start gap-1.5 text-xs text-muted-foreground"
            >
              <Check className="mt-0.5 size-3.5 shrink-0 text-emerald-500" aria-hidden />
              <span>{perk}</span>
            </motion.li>
          ))}
        </ul>

        <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 border-t pt-3 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <Zap className="size-3 text-primary" aria-hidden />
            {plan.limits.turns} agent turns/run
          </span>
          <span className="inline-flex items-center gap-1">
            <Globe className="size-3 text-primary" aria-hidden />
            {plan.limits.sites} live sites
          </span>
        </div>

        {/* Current-plan marker (informational — no self-serve checkout here) */}
        <div className="mt-4 h-9">
          {current ? (
            <motion.div
              initial={{ scale: 0.94, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ ...springPop, delay: 0.3 }}
              className="flex h-9 w-full items-center justify-center rounded-md border border-primary/40 bg-primary/10 text-xs font-semibold text-primary"
            >
              Current plan
            </motion.div>
          ) : (
            <div className="flex h-9 w-full items-center justify-center rounded-md border border-border text-[11px] text-muted-foreground">
              Available via the administrator
            </div>
          )}
        </div>
      </div>
    </motion.div>
  );
}

export function PlansDialog() {
  const open = useUiStore((s) => s.plansOpen);
  const setOpen = useUiStore((s) => s.setPlansOpen);
  // Plan + role come from GET /api/me/session-state (the auth session type may
  // not carry them) — fetched fresh every time the dialog opens.
  const [session, setSession] = useState<{ plan?: string; role?: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    void (async () => {
      try {
        const res = await fetch("/api/me/session-state", {
          cache: "no-store",
          headers: authHeaders(),
        });
        if (!res.ok) throw new Error();
        const data = (await res.json()) as { plan?: string; role?: string };
        if (alive) setSession(data);
      } catch {
        if (alive) setSession(null);
      }
    })();
    return () => {
      alive = false;
    };
  }, [open]);

  const currentPlan = planDef(session?.plan ?? "FREE").id;
  const isAdmin = session?.role === "ADMIN";

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-3xl">
        <style>{PLAN_TEXTURE_CSS}</style>
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease: EASE }}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Crown className="size-5 text-primary" aria-hidden />
              Plans &amp; autonomy
            </DialogTitle>
            <DialogDescription>
              Every plan unlocks more agent autonomy — bigger models, longer runs, more hosted
              sites. The Beast Network heavyweights are the paid-plan perk.
            </DialogDescription>
          </DialogHeader>
        </motion.div>

        <EventBanner />

        <div className="grid gap-3 sm:grid-cols-3">
          {PLANS.map((plan, i) => (
            <PlanCard key={plan.id} plan={plan} current={currentPlan === plan.id} index={i} />
          ))}
        </div>

        {/* ---------------- Physix Code add-on ---------------- */}
        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.35, ease: EASE }}
          whileHover={{ y: -3 }}
          className="relative overflow-hidden rounded-2xl border border-emerald-500/30 bg-gradient-to-br from-emerald-500/10 via-card to-card p-5"
        >
          <div aria-hidden className="pointer-events-none absolute inset-0">
            <motion.div
              className="absolute -right-16 -top-16 size-48 rounded-full bg-emerald-500/10 blur-2xl"
              animate={{ scale: [1, 1.25, 1], opacity: [0.5, 0.9, 0.5] }}
              transition={{ duration: 4.5, repeat: Infinity, ease: "easeInOut" }}
            />
          </div>
          <div className="relative flex flex-col gap-3 sm:flex-row sm:items-start">
            <motion.span
              className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-emerald-500"
              whileHover={{ rotate: -6, scale: 1.06 }}
            >
              <TerminalSquare className="size-5.5" aria-hidden />
            </motion.span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <p className="text-[15px] font-bold tracking-tight">{PHYSIX_CODE.name}</p>
                <span className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-500">
                  {PHYSIX_CODE.highlight}
                </span>
                <span className="ml-auto inline-flex items-baseline gap-1">
                  <span className="font-serif-display text-xl font-bold">{PHYSIX_CODE.price}</span>
                  <span className="text-[10.5px] text-muted-foreground">{PHYSIX_CODE.cadence}</span>
                </span>
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">{PHYSIX_CODE.tagline}</p>
              <ul className="mt-2.5 grid gap-1.5 sm:grid-cols-2">
                {PHYSIX_CODE.perks.map((perk, perkIndex) => (
                  <motion.li
                    key={perk}
                    initial={{ opacity: 0, x: -8 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ duration: 0.3, delay: 0.42 + perkIndex * 0.05, ease: EASE }}
                    className="flex items-start gap-1.5 text-[11.5px] leading-snug text-muted-foreground"
                  >
                    <Check className="mt-0.5 size-3.5 shrink-0 text-emerald-500" aria-hidden />
                    <span>{perk}</span>
                  </motion.li>
                ))}
              </ul>
            </div>
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.45, ease: EASE }}
          whileHover={{ scale: 1.008, transition: springSnappy }}
          className="flex items-start gap-2.5 rounded-xl border border-border bg-muted/40 px-3 py-2.5"
        >
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
          <p className="text-xs leading-relaxed text-muted-foreground">
            Plan changes are managed by the administrator — there is no self-serve checkout.
            {isAdmin
              ? " As the super admin you can change any user's plan from User menu → Super Admin → Users."
              : " Ask the administrator to adjust your plan from the admin panel."}
          </p>
        </motion.div>
      </DialogContent>
    </Dialog>
  );
}

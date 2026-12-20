"use client";

import { useCallback, useState } from "react";
import { motion } from "framer-motion";
import { Check, Crown, Globe, Loader2, Zap } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { authHeaders } from "@/lib/auth-token";
import { AnimatedNumber, EASE, springSnappy } from "@/lib/motion";
import { useAuthStore, useUiStore } from "@/lib/store";
import { PLANS, planDef, type PlanDef, type PlanId } from "@/lib/usage-constants";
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

type AuthUserWithPlan = { plan?: string } | null;

interface CheckoutResponse {
  ok?: boolean;
  plan?: string;
  error?: string;
}

function PlanCard({
  plan,
  current,
  pending,
  onUpgrade,
  index = 0,
}: {
  plan: PlanDef;
  current: boolean;
  pending: PlanId | null;
  onUpgrade: (plan: PlanId) => void;
  index?: number;
}) {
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
        {/* Fixed-height badge slot keeps the three cards aligned */}
        <div className="mb-3 h-5">
          {plan.badge && (
            <motion.span
              initial={{ scale: 0.5, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ ...springSnappy, delay: 0.2 + Math.min(index * 0.07, 0.35) }}
              className={cn(
                "inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide",
                BADGE_TONE[plan.id],
              )}
            >
              {plan.badge}
            </motion.span>
          )}
        </div>

        <p className="text-sm font-semibold">{plan.name}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">{plan.tagline}</p>

        <p className="mt-3">
          <AnimatedNumber
            value={Number.parseFloat(plan.price.replace("$", "")) || 0}
            format={(n) => (Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`)}
            className="text-3xl font-bold tracking-tight"
          />{" "}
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

        {plan.id === "FREE" ? (
          <Button variant="outline" size="sm" className="mt-4 w-full" disabled>
            {current ? "Current tier" : "Default"}
          </Button>
        ) : current ? (
          <Button variant="outline" size="sm" className="mt-4 w-full" disabled>
            Current plan
          </Button>
        ) : (
          <motion.div whileHover={{ scale: 1.02 }} whileTap={{ scale: 0.97 }} transition={springSnappy} className="mt-4 w-full">
            <Button
              size="sm"
              className="w-full"
              disabled={pending !== null}
              onClick={() => onUpgrade(plan.id)}
            >
              {pending === plan.id ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                  Activating…
                </>
              ) : (
                `Upgrade to ${plan.name}`
              )}
            </Button>
          </motion.div>
        )}
      </div>
    </motion.div>
  );
}

export function PlansDialog() {
  const open = useUiStore((s) => s.plansOpen);
  const setOpen = useUiStore((s) => s.setPlansOpen);
  const user = useAuthStore((s) => s.user) as AuthUserWithPlan;
  const [pending, setPending] = useState<PlanId | null>(null);

  const currentPlan = planDef(user?.plan ?? "FREE").id;

  const onUpgrade = useCallback(
    async (plan: PlanId) => {
      setPending(plan);
      try {
        const res = await fetch("/api/plans/checkout", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify({ plan }),
        });
        const data = (await res.json().catch(() => ({}))) as CheckoutResponse;
        if (res.ok && data.ok) {
          toast.success(`${planDef(plan).name} activated — enjoy the extra autonomy`);
          await useAuthStore.getState().load();
          setOpen(false);
        } else {
          toast.error(data.error ?? "Checkout failed");
        }
      } catch {
        toast.error("Network error — try again");
      } finally {
        setPending(null);
      }
    },
    [setOpen],
  );

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-3xl">
        <style>{PLAN_TEXTURE_CSS}</style>
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease: EASE }}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Crown className="size-5 text-primary" aria-hidden />
              Upgrade Android Agent
            </DialogTitle>
            <DialogDescription>
              Android Agent is usage-based: every plan unlocks more agent autonomy. Checkout is
              instant in this preview.
            </DialogDescription>
          </DialogHeader>
        </motion.div>

        <div className="grid gap-3 sm:grid-cols-3">
          {PLANS.map((plan, i) => (
            <PlanCard
              key={plan.id}
              plan={plan}
              current={currentPlan === plan.id}
              pending={pending}
              onUpgrade={(p) => void onUpgrade(p)}
              index={i}
            />
          ))}
        </div>

        <motion.p
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.5, ease: EASE }}
          className="text-center text-[11px] text-muted-foreground"
        >
          Sandbox preview: checkout is instant and free — no card required. Attach
          Stripe or Razorpay in <span className="font-mono">/api/plans/checkout</span>{" "}
          for real payments.
        </motion.p>
      </DialogContent>
    </Dialog>
  );
}

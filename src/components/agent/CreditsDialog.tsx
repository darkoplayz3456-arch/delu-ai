"use client";

import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Coins,
  Copy,
  Check,
  Gift,
  Ticket,
  Users,
  ArrowUpRight,
  Zap,
  RefreshCw,
  Crown,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import { PLAN_LABELS, useCreditsStore, useUiStore, type LedgerEntry } from "@/lib/store";

const LEDGER_LABELS: Record<string, string> = {
  signup_bonus: "Welcome bonus",
  daily_claim: "Daily bonus",
  chat: "Agent run",
  tool: "Tool call",
  referral_bonus: "Referral reward",
  voucher: "Voucher redeemed",
  plan_purchase: "Plan credits",
};

function useCountdown(nextClaimAt: string | null) {
  const [, force] = useState(0);
  useEffect(() => {
    if (!nextClaimAt) return;
    const t = setInterval(() => force((v) => v + 1), 1000);
    return () => clearInterval(t);
  }, [nextClaimAt]);
  if (!nextClaimAt) return null;
  const diff = new Date(nextClaimAt).getTime() - Date.now();
  if (diff <= 0) return null;
  const h = Math.floor(diff / 3_600_000);
  const m = Math.floor((diff % 3_600_000) / 60_000);
  const s = Math.floor((diff % 60_000) / 1000);
  return `${h}h ${String(m).padStart(2, "0")}m ${String(s).padStart(2, "0")}s`;
}

function LedgerRow({ entry }: { entry: LedgerEntry }) {
  const positive = entry.amount > 0;
  return (
    <div className="flex items-center justify-between gap-3 px-1 py-1.5">
      <div className="min-w-0">
        <p className="truncate text-xs font-medium">
          {LEDGER_LABELS[entry.type] ?? entry.type}
        </p>
        {entry.note && (
          <p className="truncate text-[10px] text-muted-foreground">{entry.note}</p>
        )}
        <p className="text-[10px] text-muted-foreground">
          {new Date(entry.createdAt).toLocaleString()}
        </p>
      </div>
      <span
        className={cn(
          "shrink-0 font-mono text-xs font-semibold tabular-nums",
          positive ? "text-emerald-500" : "text-muted-foreground",
        )}
      >
        {positive ? "+" : ""}
        {entry.amount}
      </span>
    </div>
  );
}

export function CreditsDialog() {
  const open = useUiStore((s) => s.creditsOpen);
  const setOpen = useUiStore((s) => s.setCreditsOpen);
  const plansOpen = useUiStore((s) => s.plansOpen);
  const setPlansOpen = useUiStore((s) => s.setPlansOpen);
  const wallet = useCreditsStore((s) => s.wallet);
  const load = useCreditsStore((s) => s.load);
  const claimDaily = useCreditsStore((s) => s.claimDaily);
  const redeemVoucher = useCreditsStore((s) => s.redeemVoucher);

  const [voucher, setVoucher] = useState("");
  const [redeeming, setRedeeming] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [copied, setCopied] = useState(false);
  const claimIn = useCountdown(wallet?.nextClaimAt ?? null);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const onClaim = useCallback(async () => {
    setClaiming(true);
    const r = await claimDaily();
    setClaiming(false);
    if (r.ok) toast.success(`+${r.amount} credits claimed — see you tomorrow`);
    else toast.error(r.error ?? "Claim failed");
  }, [claimDaily]);

  const onRedeem = useCallback(async () => {
    if (!voucher.trim()) return;
    setRedeeming(true);
    const r = await redeemVoucher(voucher.trim());
    setRedeeming(false);
    if (r.ok) {
      toast.success(`Voucher redeemed: +${r.credits} credits`);
      setVoucher("");
    } else {
      toast.error(r.error ?? "Could not redeem");
    }
  }, [voucher, redeemVoucher]);

  const copyReferral = async () => {
    if (!wallet?.referralCode) return;
    const link = `${window.location.origin}?ref=${wallet.referralCode}`;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
      toast.success("Referral link copied");
    } catch {
      toast.error("Could not copy");
    }
  };

  return (
    <>
      <Dialog open={open && !plansOpen} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85dvh] overflow-hidden sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Coins className="size-5 text-primary" aria-hidden />
              Credits & rewards
            </DialogTitle>
            <DialogDescription>
              Earn credits daily, redeem vouchers, invite friends.
            </DialogDescription>
          </DialogHeader>

          {/* Balance hero */}
          <div className="rounded-xl border bg-gradient-to-br from-primary/15 via-card to-card p-4 text-center">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Balance</p>
            <p className="mt-1 font-mono text-4xl font-bold tabular-nums">
              {wallet?.balance ?? "…"}
            </p>
            <div className="mt-2 flex items-center justify-center gap-2 text-xs text-muted-foreground">
              <Crown className="size-3.5 text-primary" aria-hidden />
              {PLAN_LABELS[wallet?.plan ?? "FREE"]} plan
              {wallet?.planExpiresAt && wallet.plan !== "FREE" && (
                <span>
                  · renews {new Date(wallet.planExpiresAt).toLocaleDateString()}
                </span>
              )}
            </div>

            <Button
              className="mt-3 w-full gap-2"
              onClick={onClaim}
              disabled={claiming || !wallet?.canClaimNow}
              size="sm"
            >
              {claiming ? (
                <RefreshCw className="size-4 animate-spin" aria-hidden />
              ) : (
                <Zap className="size-4" aria-hidden />
              )}
              {wallet?.canClaimNow
                ? `Claim ${wallet.dailyClaim} daily credits`
                : claimIn
                  ? `Next claim in ${claimIn}`
                  : "Loading…"}
            </Button>
          </div>

          {/* Voucher redeem */}
          <div className="space-y-2">
            <p className="flex items-center gap-1.5 text-xs font-medium">
              <Ticket className="size-3.5 text-primary" aria-hidden />
              Redeem a voucher
            </p>
            <div className="flex gap-2">
              <Input
                value={voucher}
                onChange={(e) => setVoucher(e.target.value.toUpperCase())}
                placeholder="DELU-WELCOME"
                className="h-9 font-mono uppercase"
                aria-label="Voucher code"
                onKeyDown={(e) => {
                  if (e.key === "Enter") void onRedeem();
                }}
              />
              <Button
                size="sm"
                variant="secondary"
                className="h-9 px-3"
                onClick={() => void onRedeem()}
                disabled={redeeming || !voucher.trim()}
              >
                Redeem
              </Button>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Try <span className="font-mono">DELU-WELCOME</span>,{" "}
              <span className="font-mono">BLACKFRIDAY</span> or{" "}
              <span className="font-mono">MUZAMMIL</span> — each works once per account.
            </p>
          </div>

          <Separator />

          {/* Referral */}
          <div className="space-y-2">
            <p className="flex items-center gap-1.5 text-xs font-medium">
              <Users className="size-3.5 text-primary" aria-hidden />
              Invite friends — you both get +500
            </p>
            <div className="flex items-center gap-2 rounded-lg border bg-muted/50 px-3 py-2">
              <span className="min-w-0 flex-1 truncate font-mono text-sm font-semibold">
                {wallet?.referralCode ?? "…"}
              </span>
              <Button
                size="icon"
                variant="ghost"
                className="size-7"
                onClick={() => void copyReferral()}
                aria-label="Copy referral link"
              >
                {copied ? (
                  <Check className="size-3.5 text-emerald-500" aria-hidden />
                ) : (
                  <Copy className="size-3.5" aria-hidden />
                )}
              </Button>
            </div>
            <p className="text-[11px] text-muted-foreground">
              {wallet?.referredCount ?? 0} friend(s) joined · {wallet?.referralEarned ?? 0} credits earned
            </p>
          </div>

          <Separator />

          {/* Ledger */}
          <div className="space-y-1">
            <p className="flex items-center gap-1.5 text-xs font-medium">
              <Gift className="size-3.5 text-primary" aria-hidden />
              History
            </p>
            <ScrollArea className="max-h-40">
              <AnimatePresence initial={false}>
                {(wallet?.ledger ?? []).map((entry) => (
                  <motion.div key={entry.id} layout initial={{ opacity: 0 }}>
                    <LedgerRow entry={entry} />
                  </motion.div>
                ))}
              </AnimatePresence>
              {!wallet?.ledger.length && (
                <p className="py-3 text-center text-xs text-muted-foreground">
                  No transactions yet.
                </p>
              )}
            </ScrollArea>
          </div>

          {/* Upgrade upsell */}
          <Button
            variant="outline"
            className="w-full gap-2"
            onClick={() => {
              setOpen(false);
              setPlansOpen(true);
            }}
          >
            <ArrowUpRight className="size-4" aria-hidden />
            Upgrade for up to 50,000 credits / month
          </Button>
        </DialogContent>
      </Dialog>
      <PlansDialog />
    </>
  );
}

export function PlansDialog() {
  const open = useUiStore((s) => s.plansOpen);
  const setOpen = useUiStore((s) => s.setPlansOpen);
  const wallet = useCreditsStore((s) => s.wallet);
  const checkout = useCreditsStore((s) => s.checkout);
  const load = useCreditsStore((s) => s.load);
  const [pendingPlan, setPendingPlan] = useState<string | null>(null);

  const plans = [
    {
      id: "FREE",
      name: "Free",
      price: "$0",
      cadence: "forever",
      credits: "1,500 signup + 300 daily",
      perks: ["Plan → build → deliver agent", "JS + Python sandbox", "Web research", "ZIP exports"],
    },
    {
      id: "PRO",
      name: "Pro",
      price: "$9.99",
      cadence: "per month",
      credits: "12,000 credits / month",
      perks: ["Everything in Free", "300 daily still stacks", "Priority sandbox", "Longer agent runs"],
      popular: true,
    },
    {
      id: "MAX",
      name: "Max",
      price: "$29.99",
      cadence: "per month",
      credits: "50,000 credits / month",
      perks: ["Everything in Pro", "Priority everything", "Early access skills", "Founder badge"],
    },
  ] as const;

  const onCheckout = async (plan: string) => {
    setPendingPlan(plan);
    const r = await checkout(plan as "PRO" | "MAX");
    setPendingPlan(null);
    if (r.ok) {
      await load();
      toast.success(`${plan === "PRO" ? "Pro" : "Max"} activated — credits added`);
      setOpen(false);
    } else {
      toast.error(r.error ?? "Checkout failed");
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Crown className="size-5 text-primary" aria-hidden />
            Choose your plan
          </DialogTitle>
          <DialogDescription>
            Credits power every agent run. Free gets 300 daily; paid plans stack big monthly packs on top.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 sm:grid-cols-3">
          {plans.map((p) => {
            const current = (wallet?.plan ?? "FREE") === p.id;
            return (
              <div
                key={p.id}
                className={cn(
                  "relative flex flex-col rounded-xl border p-4",
                  p.popular ? "border-primary/60 bg-primary/5" : "bg-card",
                  current && "ring-1 ring-primary/60",
                )}
              >
                {p.popular && (
                  <span className="absolute -top-2.5 left-1/2 -translate-x-1/2 rounded-full bg-primary px-2 py-0.5 text-[10px] font-semibold text-primary-foreground">
                    Most popular
                  </span>
                )}
                <p className="text-sm font-semibold">{p.name}</p>
                <p className="mt-1">
                  <span className="text-2xl font-bold">{p.price}</span>{" "}
                  <span className="text-xs text-muted-foreground">{p.cadence}</span>
                </p>
                <p className="mt-1 text-xs font-medium text-primary">{p.credits}</p>
                <ul className="mt-3 flex-1 space-y-1.5">
                  {p.perks.map((perk) => (
                    <li key={perk} className="flex items-start gap-1.5 text-xs text-muted-foreground">
                      <Check className="mt-0.5 size-3 shrink-0 text-emerald-500" aria-hidden />
                      {perk}
                    </li>
                  ))}
                </ul>
                {p.id === "FREE" ? (
                  <Button variant="outline" size="sm" className="mt-3" disabled>
                    {current ? "Current plan" : "Default plan"}
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    className="mt-3"
                    variant={p.popular ? "default" : "secondary"}
                    disabled={pendingPlan !== null}
                    onClick={() => void onCheckout(p.id)}
                  >
                    {pendingPlan === p.id ? "Activating…" : current ? "Renew now" : "Upgrade"}
                  </Button>
                )}
              </div>
            );
          })}
        </div>

        <p className="text-center text-[11px] text-muted-foreground">
          Sandbox preview: checkout is instant & free — attach Stripe/Razorpay in
          <span className="font-mono"> /api/plans/checkout</span> for real payments.
        </p>
      </DialogContent>
    </Dialog>
  );
}

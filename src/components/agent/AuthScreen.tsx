"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { motion } from "framer-motion";
import { ArrowRight, Loader2, Sparkles, TerminalSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuthStore } from "@/lib/store";
import { getSavedName, saveDisplayName } from "@/lib/device";
import { TermsDialog } from "@/components/agent/TermsDialog";

const container = {
  hidden: {},
  show: { transition: { staggerChildren: 0.06, delayChildren: 0.1 } },
};

const item = {
  hidden: { opacity: 0, y: 14 },
  show: { opacity: 1, y: 0, transition: { duration: 0.35, ease: [0.22, 1, 0.36, 1] as const } },
};

export function AuthSplash() {
  return (
    <div className="flex h-dvh w-full flex-col items-center justify-center gap-4 bg-background">
      <motion.img
        initial={{ scale: 0.85, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ duration: 0.3 }}
        src="/logo.png"
        alt="Open Claude logo"
        className="size-16 rounded-2xl shadow-lg"
      />
      <motion.p
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.15 }}
        className="text-sm text-muted-foreground"
      >
        Starting Open Claude…
      </motion.p>
      <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden />
    </div>
  );
}

function BackgroundOrbs() {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      <div className="orb orb-a" />
      <div className="orb orb-b" />
      {/* oc kit: extra ambient orbs + animated film-grain (decorative) */}
      <div className="oc-orb oc-anim-float h-[420px] w-[420px] -top-24 -left-24" />
      <div
        className="oc-orb-3 oc-anim-float-slow h-[380px] w-[380px] -bottom-32 -right-24"
      />
      <div className="oc-noise" />
    </div>
  );
}

/**
 * Welcome screen — instant access. No email, no OTP, no password: the device
 * identity is created silently and the user is in with one click (or
 * automatically when they have been here before).
 */
export function AuthScreen() {
  const deviceSignIn = useAuthStore((s) => s.deviceSignIn);
  const [name, setName] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [termsOpen, setTermsOpen] = useState(false);
  const startedRef = useRef(false);

  const enter = useCallback(
    async (displayName?: string) => {
      if (startedRef.current) return;
      startedRef.current = true;
      setPending(true);
      setError(null);
      try {
        await deviceSignIn(displayName);
        if (displayName) saveDisplayName(displayName);
      } catch (err) {
        startedRef.current = false;
        setError(err instanceof Error ? err.message : "Could not start Open Claude — try again");
      } finally {
        setPending(false);
      }
    },
    [deviceSignIn],
  );

  // Returning visitor (picked a name before): slip straight in.
  useEffect(() => {
    const saved = getSavedName();
    if (saved) void enter(saved);
  }, [enter]);

  const onFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (pending) return;
    void enter(name.trim() || undefined);
  };

  return (
    <div className="relative flex min-h-dvh w-full items-center justify-center overflow-hidden bg-background px-4 py-10">
      <BackgroundOrbs />

      <motion.div
        variants={container}
        initial="hidden"
        animate="show"
        className="relative z-10 w-full max-w-sm"
      >
        {/* Brand */}
        <motion.div variants={item} className="mb-7 flex flex-col items-center gap-3 text-center">
          <img
            src="/logo.png"
            alt="Open Claude logo"
            className="size-16 rounded-2xl shadow-lg shadow-primary/20"
          />
          <div>
            <h1 className="oc-gradient-text text-3xl font-semibold tracking-tight">Open Claude</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Your chill agent that plans, builds and ships.
            </p>
          </div>
        </motion.div>

        {/* Card */}
        <motion.div
          variants={item}
          className="rounded-2xl border bg-card/90 p-6 shadow-xl shadow-black/20 backdrop-blur"
        >
          {pending ? (
            <div className="flex flex-col items-center gap-3 py-6" aria-live="polite">
              <Loader2 className="size-6 animate-spin text-primary" aria-hidden />
              <p className="text-sm font-medium">Entering Open Claude…</p>
              <p className="text-xs text-muted-foreground">Waking up your workspace</p>
            </div>
          ) : (
            <form onSubmit={onFormSubmit} className="space-y-4">
              <div className="flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/10 px-3 py-2 text-xs font-medium text-primary">
                <Sparkles className="size-4 shrink-0" aria-hidden />
                No sign-up. No email. You are in — just say your name.
              </div>

              <div className="space-y-2">
                <label htmlFor="welcome-name" className="text-sm font-medium">
                  What should Open Claude call you? <span className="text-muted-foreground">(optional)</span>
                </label>
                <Input
                  id="welcome-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your name"
                  autoComplete="name"
                  maxLength={80}
                />
              </div>

              {error && (
                <motion.p
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  role="alert"
                  aria-live="polite"
                  className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
                >
                  {error}
                </motion.p>
              )}

              <Button type="submit" className="w-full" disabled={pending}>
                Start building
                <ArrowRight className="size-4" aria-hidden />
              </Button>

              <p className="flex items-center justify-center gap-1.5 text-center text-[11px] text-muted-foreground">
                <TerminalSquare className="size-3.5 shrink-0" aria-hidden />
                Plan, code, research, ship — one agent, everything included.
              </p>
            </form>
          )}
        </motion.div>

        {/* Footer credit */}
        <motion.p variants={item} className="mt-6 text-center text-xs text-muted-foreground">
          Open Claude &mdash; a <span className="font-medium text-foreground">PhysiX</span> company by{" "}
          <span className="font-medium text-foreground">Chauhan Muzammil</span>
        </motion.p>
        <motion.button
          type="button"
          onClick={() => setTermsOpen(true)}
          className="mt-2 text-[11px] text-muted-foreground/70 underline underline-offset-2 transition-colors hover:text-foreground"
        >
          Terms &amp; Conditions
        </motion.button>
      </motion.div>

      <TermsDialog open={termsOpen} onOpenChange={setTermsOpen} />
    </div>
  );
}

export default AuthScreen;

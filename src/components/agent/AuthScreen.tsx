"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { motion } from "framer-motion";
import { EASE, scaleIn, springPop, staggerContainer, staggerItem } from "@/lib/motion";
import {
  ArrowRight,
  Loader2,
  Lock,
  LogIn,
  Mail,
  Sparkles,
  TerminalSquare,
  UserPlus,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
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

const AUTH_MODE_KEY = "oc-auth-mode";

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
      <div className="oc-orb-3 oc-anim-float-slow h-[380px] w-[380px] -bottom-32 -right-24" />
      <div className="oc-noise" />
    </div>
  );
}

type Mode = "instant" | "email";

/**
 * Welcome screen — two private channels:
 *  1. Instant access: the device identity is created silently, one click in.
 *  2. Email + password: a private account that survives across devices.
 * Returning instant users slip straight back in automatically.
 */
export function AuthScreen() {
  const deviceSignIn = useAuthStore((s) => s.deviceSignIn);
  const emailSignIn = useAuthStore((s) => s.emailSignIn);
  const register = useAuthStore((s) => s.register);

  const [mode, setMode] = useState<Mode>("instant");
  const [emailSubmode, setEmailSubmode] = useState<"login" | "register">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [termsOpen, setTermsOpen] = useState(false);
  const startedRef = useRef(false);

  const enterInstant = useCallback(
    async (displayName?: string) => {
      if (startedRef.current) return;
      startedRef.current = true;
      setPending("instant");
      setError(null);
      try {
        await deviceSignIn(displayName);
        if (displayName) saveDisplayName(displayName);
      } catch (err) {
        startedRef.current = false;
        setError(err instanceof Error ? err.message : "Could not start Open Claude — try again");
      } finally {
        setPending(null);
      }
    },
    [deviceSignIn],
  );

  // Returning instant visitor (picked a name before AND has not switched to
  // the email channel): slip straight in.
  useEffect(() => {
    const saved = getSavedName();
    if (saved && localStorage.getItem(AUTH_MODE_KEY) !== "email") void enterInstant(saved);
  }, [enterInstant]);

  const submitEmail = (e: FormEvent) => {
    e.preventDefault();
    if (pending) return;
    const trimmedEmail = email.trim().toLowerCase();
    const trimmedPassword = password;
    if (!trimmedEmail || !trimmedPassword) {
      setError("Enter your email and password");
      return;
    }
    startedRef.current = true;
    setPending(emailSubmode);
    setError(null);
    const action =
      emailSubmode === "login"
        ? () => emailSignIn(trimmedEmail, trimmedPassword)
        : () => register(trimmedEmail, trimmedPassword, name.trim() || undefined);
    action()
      .then(() => {
        localStorage.setItem(AUTH_MODE_KEY, "email");
      })
      .catch((err: unknown) => {
        startedRef.current = false;
        setError(err instanceof Error ? err.message : "Sign-in failed — try again");
      })
      .finally(() => setPending(null));
  };

  const switchToEmail = () => {
    localStorage.setItem(AUTH_MODE_KEY, "email");
    setMode("email");
    setError(null);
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
        <motion.div variants={scaleIn} className="mb-7 flex flex-col items-center gap-3 text-center">
          <img
            src="/logo.png"
            alt="Open Claude logo"
            className="size-16 rounded-2xl shadow-lg shadow-primary/20"
          />
          <div>
            <h1 className="oc-gradient-text text-3xl font-semibold tracking-tight">Open Claude</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              The open coding agent that plans, codes and ships.
            </p>
            <p className="mt-1.5 font-mono text-[10px] uppercase tracking-[0.18em] text-primary/70">
              An OpenCode &amp; Claude Code alternative
            </p>
          </div>
        </motion.div>

        {/* Card */}
        <motion.div
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.15, ease: EASE }}
          className="rounded-2xl border bg-card/90 p-6 shadow-xl shadow-black/20 backdrop-blur"
        >
          {pending ? (
            <div className="flex flex-col items-center gap-3 py-6" aria-live="polite">
              <Loader2 className="size-6 animate-spin text-primary" aria-hidden />
              <p className="text-sm font-medium">
                {pending === "register" ? "Creating your private account…" : "Entering Open Claude…"}
              </p>
              <p className="text-xs text-muted-foreground">
                {pending === "register" ? "Setting up your secure workspace" : "Waking up your workspace"}
              </p>
            </div>
          ) : mode === "instant" ? (
            <motion.div
              className="space-y-4"
              variants={staggerContainer(0.07)}
              initial="hidden"
              animate="show"
            >
              <motion.div
                variants={staggerItem}
                className="flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/10 px-3 py-2 text-xs font-medium text-primary"
              >
                <Sparkles className="size-4 shrink-0" aria-hidden />
                No sign-up. No email. You are in — just say your name.
              </motion.div>

              <motion.div variants={staggerItem} className="space-y-2">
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
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void enterInstant(name.trim() || undefined);
                  }}
                />
              </motion.div>

              {error && (
                <motion.p
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  role="alert"
                  aria-live="polite"
                  className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
                >
                  {error}
                </motion.p>
              )}

              <motion.div
                variants={staggerItem}
                className="w-full"
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.97 }}
                transition={springPop}
              >
                <Button
                  type="button"
                  className="w-full"
                  onClick={() => void enterInstant(name.trim() || undefined)}
                >
                  <Zap className="size-4" aria-hidden />
                  Start instantly
                  <ArrowRight className="size-4" aria-hidden />
                </Button>
              </motion.div>

              <motion.div variants={staggerItem} className="flex items-center gap-3">
                <span className="h-px flex-1 bg-border" />
                <span className="text-[11px] uppercase tracking-wide text-muted-foreground">or</span>
                <span className="h-px flex-1 bg-border" />
              </motion.div>

              <motion.div variants={staggerItem} className="w-full">
                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  onClick={switchToEmail}
                >
                  <Mail className="size-4" aria-hidden />
                  Sign in with email &amp; password
                </Button>
              </motion.div>

              <motion.p
                variants={staggerItem}
                className="flex items-center justify-center gap-1.5 text-center text-[11px] text-muted-foreground"
              >
                <TerminalSquare className="size-3.5 shrink-0" aria-hidden />
                Plan, code, research, ship — one agent, everything included.
              </motion.p>
            </motion.div>
          ) : (
            <motion.form
              onSubmit={submitEmail}
              className="space-y-4"
              variants={staggerContainer(0.07)}
              initial="hidden"
              animate="show"
            >
              {/* login / register segmented switch */}
              <motion.div
                variants={staggerItem}
                className="grid grid-cols-2 gap-1 rounded-xl border bg-muted/50 p-1"
                role="tablist"
                aria-label="Email sign-in mode"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={emailSubmode === "login"}
                  onClick={() => setEmailSubmode("login")}
                  className={cn(
                    "flex h-8 items-center justify-center gap-1.5 rounded-lg text-[13px] font-medium transition-colors",
                    emailSubmode === "login"
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <LogIn className="size-3.5" aria-hidden />
                  Sign in
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={emailSubmode === "register"}
                  onClick={() => setEmailSubmode("register")}
                  className={cn(
                    "flex h-8 items-center justify-center gap-1.5 rounded-lg text-[13px] font-medium transition-colors",
                    emailSubmode === "register"
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <UserPlus className="size-3.5" aria-hidden />
                  Create account
                </button>
              </motion.div>

              {emailSubmode === "register" && (
                <motion.div variants={staggerItem} className="space-y-2">
                  <label htmlFor="auth-name" className="text-sm font-medium">
                    Name <span className="text-muted-foreground">(optional)</span>
                  </label>
                  <Input
                    id="auth-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Your name"
                    autoComplete="name"
                    maxLength={80}
                  />
                </motion.div>
              )}

              <motion.div variants={staggerItem} className="space-y-2">
                <label htmlFor="auth-email" className="text-sm font-medium">
                  Email
                </label>
                <Input
                  id="auth-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  autoComplete="email"
                  required
                />
              </motion.div>

              <motion.div variants={staggerItem} className="space-y-2">
                <label htmlFor="auth-password" className="text-sm font-medium">
                  Password
                </label>
                <Input
                  id="auth-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  autoComplete={emailSubmode === "login" ? "current-password" : "new-password"}
                  minLength={6}
                  required
                />
                {emailSubmode === "register" && (
                  <p className="text-[11px] text-muted-foreground">
                    Private by design — your account and its history are tied to this email.
                  </p>
                )}
              </motion.div>

              {error && (
                <motion.p
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  role="alert"
                  aria-live="polite"
                  className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
                >
                  {error}
                </motion.p>
              )}

              <motion.div
                variants={staggerItem}
                className="w-full"
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.97 }}
                transition={springPop}
              >
                <Button type="submit" className="w-full" disabled={pending !== null}>
                  <Lock className="size-4" aria-hidden />
                  {emailSubmode === "login" ? "Sign in privately" : "Create private account"}
                </Button>
              </motion.div>

              <motion.button
                type="button"
                onClick={() => {
                  localStorage.setItem(AUTH_MODE_KEY, "instant");
                  setMode("instant");
                  setError(null);
                }}
                className="w-full text-center text-[12px] text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline"
                variants={staggerItem}
              >
                Use instant access instead
              </motion.button>
            </motion.form>
          )}
        </motion.div>

        {/* Footer credit */}
        <motion.p variants={item} className="mt-6 text-center text-xs text-muted-foreground">
          Open Claude &mdash; an <span className="font-medium text-foreground">OpenCode</span> &amp;{" "}
          <span className="font-medium text-foreground">Claude Code</span> alternative, a{" "}
          <span className="font-medium text-foreground">PhysiX</span> product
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

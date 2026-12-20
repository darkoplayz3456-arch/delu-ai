"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { motion } from "framer-motion";
import { EASE, scaleIn, springPop, staggerContainer, staggerItem } from "@/lib/motion";
import { ArrowRight, Loader2, Lock, LogIn, Mail, Sparkles, UserPlus, Zap } from "lucide-react";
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

/** The Android Agent mark — a minimal robot glyph drawn in code (no image, no runtime cost). */
export function AndroidAgentMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden>
      {/* antennae */}
      <path d="M20 14 L24 21" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      <path d="M44 14 L40 21" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      {/* head */}
      <rect x="12" y="21" width="40" height="28" rx="12" fill="currentColor" opacity="0.14" />
      <rect x="12" y="21" width="40" height="28" rx="12" stroke="currentColor" strokeWidth="3" />
      {/* eyes */}
      <circle cx="25" cy="35" r="3.4" fill="currentColor" />
      <circle cx="39" cy="35" r="3.4" fill="currentColor" />
      {/* mouth */}
      <path d="M26 42 h12" stroke="currentColor" strokeWidth="3" strokeLinecap="round" opacity="0.7" />
    </svg>
  );
}

export function AuthSplash() {
  return (
    <div className="flex h-dvh w-full flex-col items-center justify-center gap-4 bg-background">
      <motion.div
        initial={{ scale: 0.85, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ duration: 0.3 }}
      >
        <AndroidAgentMark className="size-14 text-primary" />
      </motion.div>
      <motion.p
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.15 }}
        className="font-mono text-sm text-muted-foreground"
      >
        booting android agent…
      </motion.p>
      <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden />
    </div>
  );
}

function BackgroundOrbs() {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      {/* engineered grid backdrop — sharp, technical, not "AI blob" */}
      <div className="aa-grid absolute inset-0" />
      <div className="orb orb-b opacity-70" />
      <div className="oc-noise" />
      {/* horizon glow line */}
      <div className="absolute inset-x-0 top-1/3 h-px bg-gradient-to-r from-transparent via-primary/25 to-transparent" />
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
        setError(err instanceof Error ? err.message : "Could not start Android Agent — try again");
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

      {/* top status strip — the agent is alive before you even sign in */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.4, duration: 0.6 }}
        className="absolute left-4 top-4 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.16em] text-muted-foreground sm:left-6 sm:top-6"
      >
        <span className="relative flex size-1.5">
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400/60" />
          <span className="relative inline-flex size-1.5 rounded-full bg-emerald-400" />
        </span>
        vm online · 12 models · tools armed
      </motion.div>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.5, duration: 0.6 }}
        className="absolute right-4 top-4 hidden font-mono text-[10px] uppercase tracking-[0.16em] text-muted-foreground sm:right-6 sm:top-6 sm:block"
      >
        build apk · exe · jar — host live
      </motion.div>

      <motion.div
        variants={container}
        initial="hidden"
        animate="show"
        className="relative z-10 w-full max-w-sm"
      >
        {/* Brand */}
        <motion.div variants={scaleIn} className="mb-8 flex flex-col items-center gap-4 text-center">
          <div className="relative">
            <div className="absolute inset-0 -z-10 rounded-full bg-primary/20 blur-2xl" aria-hidden />
            <AndroidAgentMark className="size-16 text-primary" />
          </div>
          <div>
            <h1 className="text-3xl font-semibold tracking-tight">
              Android{" "}
              <span className="oc-gradient-text">Agent</span>
            </h1>
            <p className="mt-2 font-mono text-xs text-muted-foreground">
              personal · autonomous · armed with a VM
            </p>
          </div>
        </motion.div>

        {/* Card */}
        <motion.div
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.15, ease: EASE }}
          className="relative rounded-2xl border bg-card/90 p-6 shadow-xl shadow-black/40 backdrop-blur"
        >
          {/* corner brackets — engineered feel */}
          <span className="absolute -left-px -top-px size-4 rounded-tl-2xl border-l-2 border-t-2 border-primary/50" aria-hidden />
          <span className="absolute -bottom-px -right-px size-4 rounded-br-2xl border-b-2 border-r-2 border-primary/50" aria-hidden />

          {pending ? (
            <div className="flex flex-col items-center gap-3 py-6" aria-live="polite">
              <Loader2 className="size-6 animate-spin text-primary" aria-hidden />
              <p className="font-mono text-sm font-medium">
                {pending === "register" ? "creating your private account…" : "waking the agent…"}
              </p>
              <p className="text-xs text-muted-foreground">
                {pending === "register" ? "setting up your secure workspace" : "connecting to your VM"}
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
                  What should Android Agent call you? <span className="text-muted-foreground">(optional)</span>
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
                Plan, code, research, build, ship — one agent, everything included.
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

        {/* Footer */}
        <motion.p variants={item} className="mt-6 text-center font-mono text-[11px] text-muted-foreground">
          runs on your own VM · searches the live web · builds real packages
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

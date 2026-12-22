"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { motion } from "framer-motion";
import { EASE, scaleIn, springPop, springSnappy, staggerContainer, staggerItem } from "@/lib/motion";
import { ArrowRight, Check, Copy, Loader2, Lock, LogIn, Mail, UserPlus, Zap } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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

/** The PhysiX mark — a minimal robot glyph drawn in code (no image, no runtime cost). */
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
        <AndroidAgentMark className="size-14 text-foreground/80" />
      </motion.div>
      <motion.p
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.15 }}
        className="font-mono text-sm text-muted-foreground"
      >
        booting the agent&hellip;
      </motion.p>
      <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Google Sign-In — inline 'G' mark + the shared 501 setup-steps dialog.
// GET /api/auth/google: 302 when configured (full-page navigation), 501 JSON
// { error, setup: { redirectUri, steps } } when not configured.
// ---------------------------------------------------------------------------

export interface GoogleSetupInfo {
  redirectUri: string;
  steps: string[];
}

export function GoogleG({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden focusable="false">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47a5.56 5.56 0 0 1-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09C6.22 6.86 8.87 4.75 12 4.75z"
      />
    </svg>
  );
}

/** Setup-steps dialog for unconfigured Google OAuth (shared with Settings). */
export function GoogleSetupDialog({
  open,
  onOpenChange,
  setup,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  setup: GoogleSetupInfo | null;
}) {
  const [copied, setCopied] = useState(false);

  const copyUri = async () => {
    if (!setup) return;
    try {
      await navigator.clipboard.writeText(setup.redirectUri);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.error("Could not copy — select the text manually");
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto rounded-2xl sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Google login setup</DialogTitle>
          <DialogDescription>
            Google sign-in is not configured on this deployment yet. Five steps, about two minutes:
          </DialogDescription>
        </DialogHeader>
        {setup && (
          <motion.ol
            initial="hidden"
            animate="show"
            variants={staggerContainer(0.06, 0.05)}
            className="list-decimal space-y-2 pl-5 text-[13px] leading-relaxed text-muted-foreground"
          >
            {setup.steps.map((step, i) => (
              <motion.li key={i} variants={staggerItem} className="pl-1">
                {step}
              </motion.li>
            ))}
          </motion.ol>
        )}
        {setup && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, delay: 0.35, ease: EASE }}
            className="flex items-center gap-2 rounded-xl border bg-muted/50 px-2.5 py-2"
          >
            <code className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-foreground" aria-label="Authorized redirect URI">
              {setup.redirectUri}
            </code>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7 shrink-0 rounded-md"
              onClick={() => void copyUri()}
              aria-label="Copy redirect URI"
            >
              {copied ? <Check className="size-3.5 text-emerald-500" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
            </Button>
          </motion.div>
        )}
        <DialogFooter>
          <Button onClick={() => onOpenChange(false)}>Got it</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Shared Google sign-in hook: tries GET /api/auth/google first (redirect:
 * 'manual'); a 501 JSON response opens the setup dialog, anything else
 * (configured) navigates via a full page load so Google's flow takes over.
 */
export function useGoogleSignIn() {
  const [busy, setBusy] = useState(false);
  const [setup, setSetup] = useState<GoogleSetupInfo | null>(null);
  const [setupOpen, setSetupOpen] = useState(false);

  const start = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/auth/google", { redirect: "manual" });
      if (res.status === 501) {
        const data = (await res.json().catch(() => null)) as { setup?: GoogleSetupInfo } | null;
        if (data?.setup) {
          setSetup(data.setup);
          setSetupOpen(true);
        }
        toast.error("Google login is not configured on this deployment yet");
        return;
      }
      // Configured — the endpoint 302s to Google (an opaque redirect under
      // `redirect: 'manual'`). Navigate with a full page load.
      window.location.href = "/api/auth/google";
    } catch {
      toast.error("Could not start Google sign-in — try again");
    } finally {
      setBusy(false);
    }
  }, [busy]);

  return { busy, start, setup, setupOpen, setSetupOpen };
}

function BackgroundDots() {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      {/* near-black stage with the signature dot-grid field */}
      <div className="dot-grid" />
      <div className="oc-noise" />
      {/* faint horizon line */}
      <div className="absolute inset-x-0 top-1/3 h-px bg-gradient-to-r from-transparent via-brand/15 to-transparent" />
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
  const google = useGoogleSignIn();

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
        setError(err instanceof Error ? err.message : "Could not start the agent — try again");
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
      <BackgroundDots />

      {/* top status strip — quiet, technical, no noise */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.4, duration: 0.6 }}
        className="absolute left-4 top-4 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.16em] text-faint sm:left-6 sm:top-6"
      >
        <span className="relative flex size-1.5">
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-foreground/40" />
          <span className="relative inline-flex size-1.5 rounded-full bg-foreground/70" />
        </span>
        PhysiX Cloud · VM ready · live web
      </motion.div>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.5, duration: 0.6 }}
        className="absolute right-4 top-4 hidden font-mono text-[10px] uppercase tracking-[0.16em] text-faint sm:right-6 sm:top-6 sm:block"
      >
        free models · persistent workspace
      </motion.div>

      <motion.div
        variants={container}
        initial="hidden"
        animate="show"
        className="relative z-10 w-full max-w-sm"
      >
        {/* Brand — serif wordmark with the brand dot */}
        <motion.div variants={scaleIn} className="mb-8 flex flex-col items-center gap-3 text-center">
          <h1 className="font-serif-display text-[2.75rem] font-semibold leading-none tracking-[-0.02em] text-foreground">
            PhysiX
            <motion.span
              className="text-brand"
              animate={{ opacity: [1, 0.35, 1] }}
              transition={{ duration: 2.2, repeat: Infinity, ease: "easeInOut" }}
            >
              .
            </motion.span>
          </h1>
          <p className="font-mono text-[11px] uppercase tracking-[0.22em] text-muted-foreground">
            Android Agent
          </p>
          <p className="text-sm text-muted-foreground">Your personal autonomous agent</p>
        </motion.div>

        {/* Card */}
        <motion.div
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.15, ease: EASE }}
          whileHover={{ y: -2 }}
          className="relative rounded-2xl border border-border bg-card/90 p-6 shadow-xl shadow-black/40 backdrop-blur"
        >
          {pending ? (
            <div className="flex flex-col items-center gap-3 py-6" aria-live="polite">
              <Loader2 className="size-6 animate-spin text-foreground" aria-hidden />
              <p className="text-sm font-medium">
                {pending === "register" ? "Creating your private account…" : "Waking the agent…"}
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
              <motion.p
                variants={staggerItem}
                className="rounded-lg border border-border bg-secondary px-3 py-2 text-xs text-muted-foreground"
              >
                No sign-up. No email. You are in — just say your name.
              </motion.p>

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

              <motion.div variants={staggerItem} className="w-full">
                <GoogleSignInButton busy={google.busy} onStart={() => void google.start()} />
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
                className="grid grid-cols-2 gap-1 rounded-xl border border-border bg-muted/50 p-1"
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
                  // NOTE: no minLength on sign-in — the operator's password is
                  // whatever it is (e.g. the 5-char owner password). Registration
                  // enforces its own 6+ check in the submit handler below.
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
                whileHover={{ scale: 1.03 }}
                whileTap={{ scale: 0.97 }}
                className="w-full text-center text-[12px] text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline"
                variants={staggerItem}
              >
                Use instant access instead
              </motion.button>

              <motion.div variants={staggerItem} className="w-full">
                <GoogleSignInButton busy={google.busy} onStart={() => void google.start()} />
              </motion.div>
            </motion.form>
          )}
        </motion.div>

        {/* Footer */}
        <motion.p variants={item} className="mt-6 text-center font-mono text-[11px] text-muted-foreground">
          free cloud models · persistent VM workspace · live web access
        </motion.p>
        <motion.div variants={item} className="mt-2 flex flex-col items-center gap-1">
          <button
            type="button"
            onClick={() => setTermsOpen(true)}
            className="text-[11px] text-muted-foreground/70 underline underline-offset-2 transition-colors hover:text-foreground"
          >
            Terms &amp; Conditions
          </button>
        </motion.div>
      </motion.div>

      <TermsDialog open={termsOpen} onOpenChange={setTermsOpen} />
      <GoogleSetupDialog
        open={google.setupOpen}
        onOpenChange={google.setSetupOpen}
        setup={google.setup}
      />
    </div>
  );
}

/** Animated Google button (hover lift + press scale) used on the auth screen. */
function GoogleSignInButton({ busy, onStart }: { busy: boolean; onStart: () => void }) {
  return (
    <motion.div
      className="w-full"
      whileHover={{ scale: 1.015, y: -1 }}
      whileTap={{ scale: 0.97 }}
      transition={springSnappy}
    >
      <Button type="button" variant="outline" className="w-full gap-2.5" onClick={onStart} disabled={busy}>
        {busy ? (
          <Loader2 className="size-4 animate-spin" aria-hidden />
        ) : (
          <GoogleG className="size-4" />
        )}
        Continue with Google
      </Button>
    </motion.div>
  );
}

export default AuthScreen;

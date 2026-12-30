"use client";

import { useCallback, useState, type FormEvent } from "react";
import { motion } from "framer-motion";
import { EASE, AuroraBackdrop, scaleIn, springPop, springSnappy, staggerContainer, staggerItem } from "@/lib/motion";
import { Check, Copy, Loader2, LogIn, UserPlus } from "lucide-react";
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
import { TermsDialog } from "@/components/agent/TermsDialog";

/** The K K mark — a minimal robot glyph drawn in code (no image, no runtime cost). */
export function BrandMark({ className }: { className?: string }) {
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
        <BrandMark className="size-14 text-foreground/80" />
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

/** Setup-steps dialog for unconfigured OAuth (shared by Google + GitHub). */
export function GoogleSetupDialog({
  open,
  onOpenChange,
  setup,
  providerName = "Google",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  setup: GoogleSetupInfo | null;
  providerName?: string;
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
          <DialogTitle>{providerName} login setup</DialogTitle>
          <DialogDescription>
            {providerName} sign-in is not configured on this deployment yet. The steps below take about two minutes:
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

export function GithubMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden focusable="false" fill="currentColor">
      <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
    </svg>
  );
}

/** Shared GitHub sign-in hook: mirrors the Google flow (501 → setup dialog). */
export function useGithubSignIn() {
  const [busy, setBusy] = useState(false);
  const [setup, setSetup] = useState<GoogleSetupInfo | null>(null);
  const [setupOpen, setSetupOpen] = useState(false);

  const start = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/auth/github", { redirect: "manual" });
      if (res.status === 501) {
        const data = (await res.json().catch(() => null)) as { setup?: GoogleSetupInfo } | null;
        if (data?.setup) {
          setSetup(data.setup);
          setSetupOpen(true);
        }
        toast.error("GitHub login is not configured on this deployment yet");
        return;
      }
      // Configured — the endpoint 302s to GitHub. Navigate with a full page load.
      window.location.href = "/api/auth/github";
    } catch {
      toast.error("Could not start GitHub sign-in — try again");
    } finally {
      setBusy(false);
    }
  }, [busy]);

  return { busy, start, setup, setupOpen, setSetupOpen };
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

/**
 * Sign-in screen — K K Cloud requires a real account (no anonymous access).
 * Two private channels: email + password, and Google. The optional
 * `onBackToLanding` returns the beginner to the marketing landing page.
 */
export function AuthScreen({ onBackToLanding }: { onBackToLanding?: () => void }) {
  const emailSignIn = useAuthStore((s) => s.emailSignIn);
  const register = useAuthStore((s) => s.register);
  const google = useGoogleSignIn();
  const github = useGithubSignIn();

  const [emailSubmode, setEmailSubmode] = useState<"login" | "register">("register");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [termsOpen, setTermsOpen] = useState(false);

  const submitEmail = (e: FormEvent) => {
    e.preventDefault();
    if (pending) return;
    const trimmedEmail = email.trim().toLowerCase();
    const trimmedPassword = password;
    if (!trimmedEmail || !trimmedPassword) {
      setError("Enter your email and password");
      return;
    }
    setPending(emailSubmode);
    setError(null);
    const action =
      emailSubmode === "login"
        ? () => emailSignIn(trimmedEmail, trimmedPassword)
        : () => register(trimmedEmail, trimmedPassword, name.trim() || undefined);
    action()
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : "Sign-in failed — try again");
      })
      .finally(() => setPending(null));
  };

  return (
    <div className="relative flex min-h-dvh w-full flex-col overflow-hidden bg-background">
      <AuroraBackdrop intensity={0.7} />
      {onBackToLanding && (
        <motion.button
          type="button"
          onClick={onBackToLanding}
          whileHover={{ x: -2 }}
          whileTap={{ scale: 0.97 }}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.3, duration: 0.4 }}
          aria-label="Back to landing"
          className="absolute left-4 top-4 z-10 inline-flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground sm:left-6 sm:top-6"
        >
          <span aria-hidden>←</span> Back
        </motion.button>
      )}

      <motion.main
        variants={staggerContainer(0.07, 0.05)}
        initial="hidden"
        animate="show"
        className="flex flex-1 flex-col items-center justify-center px-4 py-12"
      >
        {/* Z-style logo tile — black rounded square with a serif P */}
        <motion.div
          variants={scaleIn}
          className="flex size-16 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-sm"
        >
          <span aria-hidden className="font-serif-display text-[1.9rem] font-semibold leading-none">
            P
          </span>
        </motion.div>

        <motion.h1
          variants={staggerItem}
          className="mt-7 text-center font-serif-display text-3xl font-semibold tracking-tight text-foreground sm:text-4xl"
        >
          Welcome to K K Cloud
        </motion.h1>
        <motion.p
          variants={staggerItem}
          className="mt-2 text-center text-[15px] text-muted-foreground"
        >
          Unlock all toolchains by signing in
        </motion.p>

        <motion.div variants={staggerItem} className="mt-9 w-full max-w-sm">
          {pending ? (
            <div className="flex flex-col items-center gap-2.5 py-10 text-center" aria-live="polite">
              <Loader2 className="size-5 animate-spin text-muted-foreground" aria-hidden />
              <p className="text-sm font-medium text-foreground">
                {pending === "register" ? "Creating your private account…" : "Waking the agent…"}
              </p>
              <p className="text-xs text-muted-foreground">
                {pending === "register" ? "setting up your secure workspace" : "connecting to your VM"}
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <GoogleSignInButton busy={google.busy} onStart={() => void google.start()} />
                <GithubSignInButton busy={github.busy} onStart={() => void github.start()} />
              </div>

              <div className="flex items-center gap-3" aria-hidden>
                <span className="h-px flex-1 bg-border" />
                <span className="text-xs text-faint">or</span>
                <span className="h-px flex-1 bg-border" />
              </div>

              <motion.form
                onSubmit={submitEmail}
                className="flex flex-col gap-4 text-left"
                variants={staggerContainer(0.05)}
                initial="hidden"
                animate="show"
              >
                {/* login / register segmented switch */}
                <motion.div
                  variants={staggerItem}
                  className="grid grid-cols-2 gap-1 rounded-xl border border-border bg-secondary p-1"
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
                        ? "bg-card text-foreground shadow-sm"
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
                        ? "bg-card text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <UserPlus className="size-3.5" aria-hidden />
                    Create account
                  </button>
                </motion.div>

                {emailSubmode === "register" && (
                  <motion.div variants={staggerItem} className="space-y-1.5">
                    <label htmlFor="auth-name" className="text-[13px] font-medium text-muted-foreground">
                      Name <span className="text-faint">(optional)</span>
                    </label>
                    <Input
                      id="auth-name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Your name"
                      autoComplete="name"
                      maxLength={80}
                      className="h-10 rounded-lg border-border bg-card"
                    />
                  </motion.div>
                )}

                <motion.div variants={staggerItem} className="space-y-1.5">
                  <label htmlFor="auth-email" className="text-[13px] font-medium text-muted-foreground">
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
                    className="h-10 rounded-lg border-border bg-card"
                  />
                </motion.div>

                <motion.div variants={staggerItem} className="space-y-1.5">
                  <label htmlFor="auth-password" className="text-[13px] font-medium text-muted-foreground">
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
                    className="h-10 rounded-lg border-border bg-card"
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
                    className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
                  >
                    {error}
                  </motion.p>
                )}

                <motion.div
                  variants={staggerItem}
                  className="w-full"
                  whileHover={{ scale: 1.01 }}
                  whileTap={{ scale: 0.98 }}
                  transition={springPop}
                >
                  <Button
                    type="submit"
                    className="h-11 w-full rounded-full text-[15px] font-medium"
                    disabled={pending !== null}
                  >
                    {emailSubmode === "login" ? "Sign in" : "Create account"}
                  </Button>
                </motion.div>
              </motion.form>
            </div>
          )}
        </motion.div>
      </motion.main>

      <motion.footer
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.45, duration: 0.5 }}
        className="mt-auto flex justify-center px-4 pb-8"
      >
        <p className="text-xs text-faint">
          By signing in you agree to our{" "}
          <button
            type="button"
            onClick={() => setTermsOpen(true)}
            className="underline underline-offset-2 transition-colors hover:text-foreground"
          >
            Terms of Service
          </button>
        </p>
      </motion.footer>

      <TermsDialog open={termsOpen} onOpenChange={setTermsOpen} />
      <GoogleSetupDialog
        open={google.setupOpen}
        onOpenChange={google.setSetupOpen}
        setup={google.setup}
      />
      <GoogleSetupDialog
        open={github.setupOpen}
        onOpenChange={github.setSetupOpen}
        setup={github.setup}
        providerName="GitHub"
      />
    </div>
  );
}

/** Animated Google button (hover lift + press scale) used on the auth screen. */
function GoogleSignInButton({ busy, onStart }: { busy: boolean; onStart: () => void }) {
  return (
    <motion.div
      className="w-full"
      whileHover={{ scale: 1.01, y: -1 }}
      whileTap={{ scale: 0.98 }}
      transition={springSnappy}
    >
      <Button
        type="button"
        className="h-12 w-full rounded-full text-[15px] font-medium"
        onClick={onStart}
        disabled={busy}
      >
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

/** Animated GitHub button (mirrors the Google button). */
function GithubSignInButton({ busy, onStart }: { busy: boolean; onStart: () => void }) {
  return (
    <motion.div
      className="w-full"
      whileHover={{ scale: 1.01, y: -1 }}
      whileTap={{ scale: 0.98 }}
      transition={springSnappy}
    >
      <Button
        type="button"
        className="h-12 w-full rounded-full text-[15px] font-medium"
        onClick={onStart}
        disabled={busy}
      >
        {busy ? (
          <Loader2 className="size-4 animate-spin" aria-hidden />
        ) : (
          <GithubMark className="size-4" />
        )}
        Continue with GitHub
      </Button>
    </motion.div>
  );
}

export default AuthScreen;

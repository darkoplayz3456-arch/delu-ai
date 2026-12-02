"use client";

import { useEffect, useState, type FormEvent } from "react";
import { motion } from "framer-motion";
import {
  ArrowLeft,
  BadgeCheck,
  Coins,
  Gift,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  Sparkles,
  UserRound,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSlot,
} from "@/components/ui/input-otp";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/lib/store";
import { TermsDialog } from "@/components/agent/TermsDialog";

type Mode = "signin" | "signup";
type SigninMethod = "password" | "otp";
type Step = "form" | "otp";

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
        alt="Delu Ai logo"
        className="size-16 rounded-2xl shadow-lg"
      />
      <motion.p
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.15 }}
        className="text-sm text-muted-foreground"
      >
        Starting Delu Ai…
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
    </div>
  );
}

const RESEND_SECONDS = 45;

export function AuthScreen() {
  const [mode, setMode] = useState<Mode>("signup");
  const [signinMethod, setSigninMethod] = useState<SigninMethod>("password");
  const [step, setStep] = useState<Step>("form");

  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [referral, setReferral] = useState("");
  const [showReferral, setShowReferral] = useState(false);
  const [code, setCode] = useState("");
  const [agreedTerms, setAgreedTerms] = useState(false);
  const [termsOpen, setTermsOpen] = useState(false);

  const [devCode, setDevCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [resendIn, setResendIn] = useState(0);

  const signIn = useAuthStore((s) => s.signIn);
  const requestOtp = useAuthStore((s) => s.requestOtp);
  const verifyOtp = useAuthStore((s) => s.verifyOtp);

  // resend countdown
  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((v) => v - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  const resetFormError = () => setError(null);

  const switchMode = (next: Mode) => {
    setMode(next);
    setStep("form");
    setDevCode(null);
    setCode("");
    resetFormError();
  };

  const sendCode = async (isResend = false) => {
    resetFormError();
    setPending(true);
    try {
      const result = await requestOtp({
        email: email.trim().toLowerCase(),
        mode: mode === "signup" ? "signup" : "login",
        name: mode === "signup" ? name.trim() : undefined,
        password: mode === "signup" ? password : undefined,
        referral: mode === "signup" && referral.trim() ? referral.trim().toUpperCase() : undefined,
      });
      if (!result.ok) {
        setError(result.error ?? "Could not send the code");
        return;
      }
      setDevCode(result.devCode ?? null);
      setStep("otp");
      setResendIn(RESEND_SECONDS);
      if (!isResend) setCode("");
      // Sandbox preview: no SMTP configured, so the code is surfaced in-app —
      // auto-fill it and verify right away to keep signup friction-free.
      if (result.devCode) {
        setCode(result.devCode);
        setTimeout(() => void onOtpComplete(result.devCode as string), 400);
      }
    } finally {
      setPending(false);
    }
  };

  const onFormSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (pending) return;
    resetFormError();

    if (mode === "signup" && !agreedTerms) {
      setError("Please accept the Terms & Conditions to continue.");
      return;
    }

    if (mode === "signin" && signinMethod === "password") {
      setPending(true);
      try {
        await signIn(email.trim().toLowerCase(), password);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Something went wrong");
      } finally {
        setPending(false);
      }
      return;
    }
    await sendCode();
  };

  const onOtpComplete = async (value: string) => {
    if (pending || value.replace(/\D/g, "").length !== 6) return;
    resetFormError();
    setPending(true);
    try {
      await verifyOtp({ email: email.trim().toLowerCase(), code: value, mode: mode === "signup" ? "signup" : "login" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed");
      setCode("");
    } finally {
      setPending(false);
    }
  };

  const gmailHint = mode === "signup"
    ? "Only real Gmail works — we verify it with a code."
    : "Sign in with the Gmail you registered.";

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
            alt="Delu Ai logo"
            className="size-16 rounded-2xl shadow-lg shadow-primary/20"
          />
          <div>
            <h1 className="text-3xl font-semibold tracking-tight">Delu Ai</h1>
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
          {step === "form" ? (
            <>
              {/* Mode tabs */}
              <div className="mb-5 grid grid-cols-2 gap-1 rounded-lg bg-muted p-1" role="tablist">
                {(["signin", "signup"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="tab"
                    aria-selected={mode === m}
                    onClick={() => switchMode(m)}
                    className={cn(
                      "relative rounded-md py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      mode === m ? "text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {mode === m && (
                      <motion.span
                        layoutId="auth-tab-pill"
                        className="absolute inset-0 rounded-md bg-primary"
                        transition={{ type: "spring", duration: 0.35, bounce: 0.15 }}
                      />
                    )}
                    <span className="relative z-10">{m === "signin" ? "Sign in" : "Sign up"}</span>
                  </button>
                ))}
              </div>

              {/* Signup perk banner */}
              {mode === "signup" && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  className="mb-4 flex items-center gap-2 overflow-hidden rounded-lg border border-primary/30 bg-primary/10 px-3 py-2 text-xs font-medium text-primary"
                >
                  <Gift className="size-4 shrink-0" aria-hidden />
                  1,500 credits on sign up + 300 every day, free
                </motion.div>
              )}

              {/* Sign-in method toggle */}
              {mode === "signin" && (
                <div className="mb-4 grid grid-cols-2 gap-1 rounded-lg bg-muted/60 p-1 text-xs">
                  {(["password", "otp"] as const).map((mth) => (
                    <button
                      key={mth}
                      type="button"
                      onClick={() => {
                        setSigninMethod(mth);
                        resetFormError();
                      }}
                      className={cn(
                        "rounded-md px-2 py-1.5 font-medium transition-colors",
                        signinMethod === mth
                          ? "bg-background text-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {mth === "password" ? "Password" : "Email code"}
                    </button>
                  ))}
                </div>
              )}

              <form onSubmit={onFormSubmit} className="space-y-4">
                {mode === "signup" && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    className="space-y-2 overflow-hidden"
                  >
                    <Label htmlFor="auth-name">Name</Label>
                    <div className="relative">
                      <UserRound className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                      <Input
                        id="auth-name"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Your name"
                        autoComplete="name"
                        className="pl-8"
                        maxLength={80}
                      />
                    </div>
                  </motion.div>
                )}

                <div className="space-y-2">
                  <Label htmlFor="auth-email">Gmail address</Label>
                  <div className="relative">
                    <Mail className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                    <Input
                      id="auth-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@gmail.com"
                      autoComplete="email"
                      className="pl-8"
                      pattern="[^@\s]+@gmail\.com"
                      title="Use a real Gmail address (you@gmail.com)"
                    />
                  </div>
                  <p className="text-[11px] text-muted-foreground">{gmailHint}</p>
                </div>

                {(mode === "signup" || signinMethod === "password") && (
                  <div className="space-y-2">
                    <Label htmlFor="auth-password">Password</Label>
                    <div className="relative">
                      <Lock className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                      <Input
                        id="auth-password"
                        type="password"
                        required
                        minLength={6}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={mode === "signup" ? "At least 6 characters" : "Your password"}
                        autoComplete={mode === "signup" ? "new-password" : "current-password"}
                        className="pl-8"
                      />
                    </div>
                  </div>
                )}

                {mode === "signup" && (
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={() => setShowReferral((v) => !v)}
                      className="flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                    >
                      <Gift className="size-3.5" aria-hidden />
                      {showReferral ? "Hide referral code" : "Have a referral code?"}
                    </button>
                    {showReferral && (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: "auto" }}
                        className="overflow-hidden"
                      >
                        <Input
                          value={referral}
                          onChange={(e) => setReferral(e.target.value.toUpperCase())}
                          placeholder="DLX-XXXXXX"
                          className="font-mono uppercase"
                          maxLength={12}
                          aria-label="Referral code"
                        />
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          Both of you get +500 credits when you sign up.
                        </p>
                      </motion.div>
                    )}
                  </div>
                )}

                {mode === "signup" && (
                  <div className="flex items-start gap-2">
                    <input
                      id="auth-terms"
                      type="checkbox"
                      checked={agreedTerms}
                      onChange={(e) => setAgreedTerms(e.target.checked)}
                      className="mt-0.5 size-4 shrink-0 cursor-pointer accent-[var(--primary)]"
                      aria-label="I agree to the Terms and Conditions"
                    />
                    <label htmlFor="auth-terms" className="text-xs text-muted-foreground">
                      I agree to the{" "}
                      <button
                        type="button"
                        className="font-medium text-primary underline underline-offset-2"
                        onClick={(e) => {
                          e.preventDefault();
                          setTermsOpen(true);
                        }}
                      >
                        Terms &amp; Conditions
                      </button>{" "}
                      — one account per person, no alts.
                    </label>
                  </div>
                )}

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
                  {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                  {mode === "signin"
                    ? signinMethod === "password"
                      ? "Sign in"
                      : "Email me a code"
                    : "Send verification code"}
                </Button>

                {mode === "signup" && (
                  <p className="flex items-center justify-center gap-1.5 text-center text-[11px] text-muted-foreground">
                    <ShieldCheck className="size-3.5 shrink-0" aria-hidden />
                    OTP-verified Gmail only — no fake accounts, no alts.
                  </p>
                )}
              </form>
            </>
          ) : (
            /* ---------------- OTP step ---------------- */
            <motion.div
              initial={{ opacity: 0, x: 24 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.25 }}
              className="space-y-5"
            >
              <button
                type="button"
                onClick={() => {
                  setStep("form");
                  setDevCode(null);
                  resetFormError();
                }}
                className="flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                <ArrowLeft className="size-3.5" aria-hidden />
                Back
              </button>

              <div className="text-center">
                <h2 className="text-lg font-semibold">Check your Gmail</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  We sent a 6-digit code to <span className="font-medium text-foreground">{email}</span>
                </p>
              </div>

              {devCode && (
                <div className="rounded-lg border border-dashed border-primary/40 bg-primary/5 px-3 py-2.5 text-center">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-primary">
                    Sandbox preview — email delivery off
                  </p>
                  <p className="mt-1 font-mono text-2xl font-semibold tracking-[0.3em] text-foreground">
                    {devCode}
                  </p>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Auto-filling and verifying for you… With RESEND_API_KEY set, this arrives by email instead.
                  </p>
                </div>
              )}

              <div className="flex justify-center">
                <InputOTP
                  maxLength={6}
                  value={code}
                  onChange={setCode}
                  onComplete={(v) => void onOtpComplete(v)}
                  disabled={pending}
                  aria-label="6-digit verification code"
                >
                  <InputOTPGroup>
                    {[0, 1, 2, 3, 4, 5].map((i) => (
                      <InputOTPSlot key={i} index={i} className="size-11 text-base" />
                    ))}
                  </InputOTPGroup>
                </InputOTP>
              </div>

              {pending && (
                <p className="flex items-center justify-center gap-2 text-sm text-muted-foreground" aria-live="polite">
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                  Verifying…
                </p>
              )}

              {error && (
                <motion.p
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  role="alert"
                  aria-live="polite"
                  className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-center text-sm text-destructive"
                >
                  {error}
                </motion.p>
              )}

              <div className="flex items-center justify-center gap-3 text-xs text-muted-foreground">
                <span>Didn&apos;t get it?</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 px-2.5 text-xs"
                  onClick={() => void sendCode(true)}
                  disabled={resendIn > 0 || pending}
                >
                  {resendIn > 0 ? `Resend in ${resendIn}s` : "Resend code"}
                </Button>
              </div>
            </motion.div>
          )}
        </motion.div>

        {/* Trust strip */}
        <motion.div variants={item} className="mt-4 grid grid-cols-3 gap-2 text-center">
          {[
            { icon: BadgeCheck, label: "Gmail OTP" },
            { icon: Coins, label: "1,500 credits" },
            { icon: Sparkles, label: "Agent built-in" },
          ].map((t) => (
            <div key={t.label} className="rounded-lg border bg-card/60 px-2 py-2">
              <t.icon className="mx-auto size-4 text-primary" aria-hidden />
              <p className="mt-1 text-[10px] font-medium text-muted-foreground">{t.label}</p>
            </div>
          ))}
        </motion.div>

        {/* Footer credit */}
        <motion.p variants={item} className="mt-6 text-center text-xs text-muted-foreground">
          Delu Ai &mdash; a <span className="font-medium text-foreground">PhysiX</span> company by <span className="font-medium text-foreground">Chauhan Muzammil</span>
        </motion.p>
      </motion.div>

      <TermsDialog open={termsOpen} onOpenChange={setTermsOpen} />
    </div>
  );
}

export default AuthScreen;

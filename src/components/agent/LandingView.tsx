"use client";

import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { motion } from "framer-motion";
import {
  ArrowRight,
  BadgePercent,
  BrainCircuit,
  Check,
  Cloud,
  Cpu,
  Flame,
  Globe,
  ImagePlus,
  Layers,
  MonitorSmartphone,
  PartyPopper,
  Plug,
  Rocket,
  ShieldCheck,
  Sparkles,
  TerminalSquare,
  Wand2,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { EASE, LiveDot, springPop, touchPress, useIsTouchLike, useMotionAllowed, usePressGestures } from "@/lib/motion";
import { LAUNCH_EVENT, KK_CODE, PLANS, eventPrice } from "@/lib/usage-constants";
import { AndroidAgentMark } from "@/components/agent/AuthScreen";

/* ------------------------------------------------------------------ */
/* shared animation vocabulary                                         */
/* ------------------------------------------------------------------ */

function Reveal({
  children,
  delay = 0,
  className,
}: {
  children: ReactNode;
  delay?: number;
  className?: string;
}) {
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-60px" }}
      transition={{ duration: 0.6, ease: EASE, delay }}
    >
      {children}
    </motion.div>
  );
}

/* ------------------------------------------------------------------ */
/* rotating prompt hero box                                            */
/* ------------------------------------------------------------------ */

const PROMPT_IDEAS = [
  "Build me a portfolio site and host it…",
  "Research top 2026 phones and make a comparison table…",
  "Create a Discord bot that tracks crypto prices…",
  "Turn my notes into a polished slide deck…",
  "Reverse-engineer this APK and explain it…",
  "Write a Python bot that posts to my blog daily…",
];

function PromptTeaser({ onGetStarted }: { onGetStarted: () => void }) {
  const [idx, setIdx] = useState(0);
  const [sub, setSub] = useState(0);
  const [dir, setDir] = useState(1);
  const press = usePressGestures();

  useEffect(() => {
    const t = setInterval(() => {
      setSub((s) => {
        const full = PROMPT_IDEAS[idx].length;
        const next = s + dir;
        if (next >= full) {
          setDir(-1);
          return full;
        }
        if (next <= 0) {
          setDir(1);
          setIdx((i) => (i + 1) % PROMPT_IDEAS.length);
          return 0;
        }
        return next;
      });
    }, 42);
    return () => clearInterval(t);
  }, [idx, dir]);

  return (
    <motion.button
      type="button"
      onClick={onGetStarted}
      initial={{ opacity: 0, y: 16, scale: 0.99 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.5, ease: EASE, delay: 0.4 }}
      {...press({ y: -2 }, { scale: 0.99 })}
      className={cn(
        "group relative mx-auto mt-8 flex w-full max-w-xl items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3.5 text-left shadow-sm transition-colors hover:border-foreground/30 sm:px-5 sm:py-4",
        // 44px+ tap height comes from py-3.5; press feedback is CSS-only on touch.
        touchPress,
      )}
      aria-label="Start building with K K"
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-secondary text-muted-foreground">
        <Wand2 className="size-4" aria-hidden />
      </span>
      <span className="min-w-0 flex-1 truncate font-mono text-[13px] text-muted-foreground sm:text-sm">
        {PROMPT_IDEAS[idx].slice(0, sub)}
        <motion.span
          className="ml-0.5 inline-block h-3.5 w-[7px] translate-y-[2px] bg-foreground/70"
          animate={{ opacity: [1, 0.15, 1] }}
          transition={{ duration: 0.9, repeat: Infinity }}
          aria-hidden
        />
      </span>
      <motion.span
        className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground"
        {...press({ scale: 1.06 })}
      >
        <ArrowRight className="size-4" aria-hidden />
      </motion.span>
    </motion.button>
  );
}

/* ------------------------------------------------------------------ */
/* model marquee                                                       */
/* ------------------------------------------------------------------ */

const MARQUEE_MODELS = [
  "K K Cloud Model",
  "Nemotron 3 Ultra 550B",
  "K K Beast 550B",
  "K K Beast 1M",
  "K K Flash 1M",
  "K K Coder 1M",
  "K K Agent-X",
  "K K Leviathan",
  "K K Omni 1M",
  "Nemotron 3.5 Super 120B",
  "K K Savant",
  "K K Titan 501B",
  "K K Storm",
  "K K Drift",
  "K K Wave",
  "K K Prism",
  "K K Quantum",
  "K K Volt",
  "K K Nano",
  "K K Zephyr",
  "K K Tide",
  "Qwen 4 35B",
  "K K Flint",
  "Unbound X1",
  "Inkling 2 Small",
  "Laguna XS 2.1",
];

function ModelMarquee() {
  const allowed = useMotionAllowed();
  const chips = useMemo(() => [...MARQUEE_MODELS, ...MARQUEE_MODELS], []);
  return (
    <div className="relative overflow-hidden border-y border-border/60 bg-card/30 py-5" aria-hidden>
      <div className="pointer-events-none absolute inset-y-0 left-0 z-10 w-24 bg-gradient-to-r from-background to-transparent" />
      <div className="pointer-events-none absolute inset-y-0 right-0 z-10 w-24 bg-gradient-to-l from-background to-transparent" />
      <motion.div
        className="flex w-max gap-3"
        animate={allowed ? { x: ["0%", "-50%"] } : undefined}
        transition={{ duration: 40, repeat: Infinity, ease: "linear" }}
      >
        {chips.map((m, i) => (
          <span
            key={`${m}-${i}`}
            className="flex items-center gap-2 rounded-full border border-border/70 bg-card px-4 py-1.5 font-mono text-[11.5px] text-muted-foreground"
          >
            <span className="size-1.5 rounded-full bg-faint" />
            {m}
          </span>
        ))}
      </motion.div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* K K Code — the Claude-Code-beater terminal section               */
/* ------------------------------------------------------------------ */

const TERMINAL_LINES = [
  { prompt: "$", text: "kk code " + '"refactor the whole repo to React 19"', tone: "cmd" as const },
  { prompt: ">", text: "Plan: 6 tasks — survey, deps, migrate, tests, verify, deliver", tone: "plan" as const },
  { prompt: ">", text: "✔ survey · 214 files indexed in 1M-token context", tone: "ok" as const },
  { prompt: ">", text: "✔ migrate · 38 files rewritten, types clean", tone: "ok" as const },
  { prompt: ">", text: "✔ tests · 61/61 passing, dev server green", tone: "ok" as const },
  { prompt: "$", text: "kk connect mcp github://server --tools git,prs", tone: "cmd" as const },
  { prompt: ">", text: "✔ MCP server linked — 4 tools live in chat", tone: "ok" as const },
  { prompt: "$", text: "kk pc shell " + '"npm run build"', tone: "cmd" as const },
  { prompt: ">", text: "✔ ran on YOUR machine · exit 0 · 12.4s", tone: "ok" as const },
];

function KKCodeTerminal() {
  const [lineCount, setLineCount] = useState(0);
  const [chars, setChars] = useState(0);
  useEffect(() => {
    if (lineCount >= TERMINAL_LINES.length) {
      const reset = setTimeout(() => {
        setLineCount(0);
        setChars(0);
      }, 4_200);
      return () => clearTimeout(reset);
    }
    const current = TERMINAL_LINES[lineCount];
    if (chars < current.text.length) {
      const t = setTimeout(() => setChars((c) => c + 1), current.tone === "cmd" ? 26 : 9);
      return () => clearTimeout(t);
    }
    const t = setTimeout(() => {
      setLineCount((l) => l + 1);
      setChars(0);
    }, current.tone === "cmd" ? 320 : 130);
    return () => clearTimeout(t);
  }, [lineCount, chars]);

  const toneClass = (tone: "cmd" | "plan" | "ok") =>
    tone === "cmd"
      ? "text-primary-foreground"
      : tone === "plan"
        ? "text-primary-foreground/60"
        : "text-primary-foreground/85";

  return (
    <div
      className="overflow-hidden rounded-2xl border border-border bg-primary text-primary-foreground shadow-sm"
      aria-hidden
    >
      <div className="flex items-center gap-1.5 border-b border-primary-foreground/15 px-4 py-2.5">
        <span className="size-2.5 rounded-full bg-primary-foreground/20" />
        <span className="size-2.5 rounded-full bg-primary-foreground/20" />
        <span className="size-2.5 rounded-full bg-primary-foreground/20" />
        <span className="ml-2 font-mono text-[11px] text-primary-foreground/60">kk-code — agent shell</span>
        <span className="ml-auto flex items-center gap-1.5 font-mono text-[10px] text-primary-foreground/70">
          <LiveDot tone="green" />
          LIVE
        </span>
      </div>
      {/* overflow-x-auto: long lines scroll instead of clipping on phones */}
      <div className="oc-scroll min-h-[228px] space-y-1.5 overflow-x-auto px-4 py-4 font-mono text-[12.5px] leading-relaxed">
        {TERMINAL_LINES.slice(0, lineCount).map((l, i) => (
          <div key={i} className="flex gap-2 whitespace-pre">
            <span className={l.tone === "cmd" ? "text-primary-foreground/50" : "text-primary-foreground/30"}>
              {l.prompt}
            </span>
            <span className={toneClass(l.tone)}>{l.text}</span>
          </div>
        ))}
        {lineCount < TERMINAL_LINES.length && (
          <div className="flex gap-2 whitespace-pre">
            <span
              className={
                TERMINAL_LINES[lineCount].tone === "cmd"
                  ? "text-primary-foreground/50"
                  : "text-primary-foreground/30"
              }
            >
              {TERMINAL_LINES[lineCount].prompt}
            </span>
            <span className={toneClass(TERMINAL_LINES[lineCount].tone)}>
              {TERMINAL_LINES[lineCount].text.slice(0, chars)}
              <motion.span
                className="ml-0.5 inline-block h-3.5 w-[7px] translate-y-[2px] bg-primary-foreground/80"
                animate={{ opacity: [1, 0.15, 1] }}
                transition={{ duration: 0.8, repeat: Infinity }}
              />
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

const KK_CODE_FEATURES = [
  { icon: Plug, title: "MCP connect", body: "Plug in any MCP server — files, git, databases, browsers — and drive its tools live inside the chat." },
  { icon: MonitorSmartphone, title: "Your machine, its hands", body: "Real shell, files, apps and processes on your own Windows / macOS / Linux box via the Connector." },
  { icon: BrainCircuit, title: "Whole-repo brain", body: "1M-token models read entire codebases, plan the refactor, write the code, then TEST it." },
  { icon: Cloud, title: "Ships it live", body: "One-click publish to a real URL, managed dev servers inside the VM — done means deployed." },
];

function KKCodeSection({ onGetStarted }: { onGetStarted: () => void }) {
  const press = usePressGestures();
  return (
    <section id="kk-code" className="relative border-y border-border/60 bg-card/40">
      <div className="mx-auto w-full max-w-6xl px-4 py-20 sm:px-6 sm:py-24">
        <Reveal className="mx-auto max-w-2xl text-center">
          <p className="inline-flex items-center gap-2 rounded-full border border-border bg-secondary px-3.5 py-1.5 font-mono text-[10.5px] uppercase tracking-[0.18em] text-muted-foreground">
            <TerminalSquare className="size-3.5" aria-hidden />
            K K Code · new
          </p>
          <h2 className="mt-4 font-serif-display text-3xl font-semibold tracking-tight sm:text-4xl">
            Everything Claude Code does.
            <br />
            <span className="text-muted-foreground">Plus the things it can&apos;t.</span>
          </h2>
          <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">
            The agentic coding superpower layer: MCP servers, your own machine,
            whole-repo 1M-context coding, hosting and a 100+ integration plugin
            swarm — driven by the same agent you already talk to.
          </p>
        </Reveal>

        <div className="mt-12 grid items-center gap-8 lg:grid-cols-2">
          <Reveal>
            <KKCodeTerminal />
          </Reveal>
          <div className="grid gap-4 sm:grid-cols-2">
            {KK_CODE_FEATURES.map((f, i) => (
              <Reveal key={f.title} delay={0.06 * i}>
                <motion.div
                  {...press({ y: -3 })}
                  className="h-full rounded-2xl border border-border bg-card p-5 shadow-sm transition-colors hover:border-foreground/25"
                >
                  <span className="flex size-10 items-center justify-center rounded-xl border border-border bg-secondary">
                    <f.icon className="size-5 text-foreground/75" aria-hidden />
                  </span>
                  <h3 className="mt-3 text-[14.5px] font-semibold">{f.title}</h3>
                  <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">{f.body}</p>
                </motion.div>
              </Reveal>
            ))}
            <Reveal delay={0.24} className="sm:col-span-2">
              <motion.div
                {...press({ scale: 1.01 })}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-secondary px-5 py-4"
              >
                <div>
                  <p className="text-[14px] font-semibold">
                    {KK_CODE.name} — {KK_CODE.price}
                    <span className="ml-1.5 text-[11px] font-normal text-muted-foreground">{KK_CODE.cadence}</span>
                  </p>
                  <p className="text-[11.5px] text-muted-foreground">{KK_CODE.highlight}</p>
                </div>
                <Button
                  size="sm"
                  className={cn("h-9 gap-1.5 rounded-full px-4 text-[13px]", touchPress)}
                  onClick={onGetStarted}
                >
                  Get K K Code
                  <ArrowRight className="size-3.5" aria-hidden />
                </Button>
              </motion.div>
            </Reveal>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* landing page                                                        */
/* ------------------------------------------------------------------ */

const FEATURES = [
  {
    icon: TerminalSquare,
    title: "A real Linux VM",
    body: "Every agent runs on a persistent full Linux machine — root access, gcc, Python, Node, Android SDK, ffmpeg, gh CLI. It keeps your files between sessions.",
  },
  {
    icon: Globe,
    title: "Unrestricted internet",
    body: "Search engines, docs, raw APIs, YouTube, GitHub, any host on any port. The agent reads the live web and cites what it actually found.",
  },
  {
    icon: BrainCircuit,
    title: "Beast Network models",
    body: "K K-branded heavyweights with 1M-token context — free beasts included on every account, flagship beasts on paid plans.",
  },
  {
    icon: ImagePlus,
    title: "Media studio",
    body: "Generate images and video, edit clips like a pro (trim, grade, captions, soundtracks), export GIFs and audio — all inside the chat.",
  },
  {
    icon: Cloud,
    title: "One-click hosting",
    body: "Ship the site the agent just built to a live public URL — no deploy config, no terminal dance. It is simply online.",
  },
  {
    icon: ShieldCheck,
    title: "Private by design",
    body: "Your workspace, files and history are tied to your account. Usage is tracked transparently — unlimited messages, honest meters.",
  },
];

const STEPS = [
  {
    icon: Sparkles,
    title: "Describe the mission",
    body: "Type what you want in plain words — a site, a research brief, an app, a video edit. Attach files if you have them.",
  },
  {
    icon: Cpu,
    title: "Watch it work",
    body: "The agent plans, runs tools in its VM, browses the web, writes and tests code — every step streams live on screen.",
  },
  {
    icon: Rocket,
    title: "Get the result",
    body: "Deliverables land in your workspace and chat: files, links, hosted sites. Ask for changes and it iterates.",
  },
];

const HERO_WORDS = ["Build", "anything", "you", "can", "imagine"];

export function LandingView({ onGetStarted }: { onGetStarted: () => void }) {
  const [stats, setStats] = useState(false);
  // Touch devices skip framer hover/tap gestures (see lib/motion) — CSS press
  // feedback takes over; also gates the always-on scroll-hint bounce loop.
  const isTouch = useIsTouchLike();
  const press = usePressGestures();

  useEffect(() => {
    const t = setTimeout(() => setStats(true), 900);
    return () => clearTimeout(t);
  }, []);

  const counters: { value: string; label: string }[] = [
    { value: "20+", label: "verified models" },
    { value: "40+", label: "agent tools" },
    { value: "1M", label: "token context" },
    { value: "24/7", label: "persistent VM" },
  ];

  return (
    <div className="flex min-h-dvh w-full flex-col overflow-x-clip bg-background text-foreground">
      {/* ---------------- nav ---------------- */}
      <motion.header
        initial={{ y: -48, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.45, ease: EASE }}
        className={cn(
          // Solid backdrop on phones: animated backdrop-blur forces the whole
          // fixed header to repaint every scroll frame on mobile GPUs.
          "fixed inset-x-0 top-0 z-40 border-b border-border/60 bg-background/95 backdrop-blur-none sm:bg-background/80 sm:backdrop-blur-xl",
        )}
      >
        <nav className="mx-auto flex h-14 w-full max-w-6xl items-center gap-3 px-4 sm:px-6">
          <AndroidAgentMark className="size-6 text-foreground/85" />
          <span className="font-serif-display text-lg font-semibold tracking-tight">
            K K<span className="text-brand">.</span>
          </span>
          <span className="ml-1 hidden font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground md:inline">
            Android Agent
          </span>
          <div className="flex-1" />
          <a
            href="#features"
            className="hidden rounded-full px-3 py-1.5 text-[13px] text-muted-foreground transition-colors hover:text-foreground sm:block"
          >
            Features
          </a>
          <a
            href="#kk-code"
            className="hidden rounded-full px-3 py-1.5 text-[13px] text-muted-foreground transition-colors hover:text-foreground sm:block"
          >
            K K Code
          </a>
          <a
            href="#plans"
            className="hidden rounded-full px-3 py-1.5 text-[13px] text-muted-foreground transition-colors hover:text-foreground sm:block"
          >
            Plans
          </a>
          <Button
            variant="ghost"
            size="sm"
            className="h-8 rounded-full text-[13px] text-muted-foreground hover:text-foreground"
            onClick={onGetStarted}
          >
            Sign in
          </Button>
          <motion.div {...press({ scale: 1.04 }, { scale: 0.96 })}>
            <Button
              size="sm"
              className={cn(
                "h-8 gap-1.5 rounded-full px-3.5 text-[13px]",
                touchPress,
              )}
              onClick={onGetStarted}
            >
              Get started
              <ArrowRight className="size-3.5" aria-hidden />
            </Button>
          </motion.div>
        </nav>
      </motion.header>

      {/* ---------------- hero ---------------- */}
      <section className="relative flex min-h-[92dvh] flex-col items-center justify-center overflow-hidden px-4 pt-24 pb-16 text-center sm:px-6">
        {/* Z.ai-style backdrop: dithered cloud + dot grid + film grain */}
        <div className="pointer-events-none absolute inset-0" aria-hidden>
          <div className="dither-art" />
          <div className="dot-grid" />
          <div className="oc-noise" />
        </div>

        <motion.div
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: EASE, delay: 0.1 }}
          className="relative z-10 flex items-center gap-2 rounded-full border border-border bg-card px-3.5 py-1.5 font-mono text-[10.5px] uppercase tracking-[0.18em] text-muted-foreground"
        >
          <LiveDot tone="green" />
          K K Cloud online · free beasts included
        </motion.div>

        <motion.h1
          initial="hidden"
          animate="show"
          variants={{ show: { transition: { staggerChildren: 0.06, delayChildren: 0.16 } } }}
          aria-label="Build anything you can imagine"
          className="relative z-10 mt-6 max-w-4xl font-serif-display font-semibold leading-[1.05] tracking-[-0.02em] text-[clamp(2.4rem,6.2vw,4.6rem)]"
        >
          <span aria-hidden="true">
            {HERO_WORDS.map((word, i) => (
              <Fragment key={word}>
                <motion.span
                  className="inline-block will-change-[transform,opacity]"
                  variants={{
                    hidden: { opacity: 0, y: 16 },
                    show: { opacity: 1, y: 0, transition: { duration: 0.5, ease: EASE } },
                  }}
                >
                  {word}
                </motion.span>
                {i < HERO_WORDS.length - 1 ? "\u00A0" : null}
              </Fragment>
            ))}
          </span>
        </motion.h1>

        <motion.p
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55, ease: EASE, delay: 0.5 }}
          className="relative z-10 mt-5 max-w-xl text-balance text-[15px] leading-relaxed text-muted-foreground sm:text-base"
        >
          K K researches the live web, builds real projects in its cloud VM,
          and hosts them instantly.
        </motion.p>

        {/* primary + quiet secondary CTA — full-width, thumb-tall on phones */}
        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55, ease: EASE, delay: 0.6 }}
          className="relative z-10 mt-8 flex w-full max-w-sm flex-wrap items-center justify-center gap-3 sm:max-w-none"
        >
          <motion.div
            {...press({ scale: 1.03 }, { scale: 0.97 })}
            className="w-full sm:w-auto"
          >
            <Button
              size="lg"
              className={cn(
                "h-12 w-full rounded-full px-8 text-[15px] sm:w-auto",
                touchPress,
              )}
              onClick={onGetStarted}
            >
              Get started
              <ArrowRight className="size-4" aria-hidden />
            </Button>
          </motion.div>
          <a
            href="#plans"
            className="w-full rounded-full border border-border bg-card px-6 py-3 text-center text-[14px] text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground sm:w-auto sm:py-2.5"
          >
            See plans
          </a>
        </motion.div>

        <PromptTeaser onGetStarted={onGetStarted} />

        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.7, duration: 0.5 }}
          className="relative z-10 mt-6 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-[12px] text-muted-foreground"
        >
          {["No credit card", "Free beasts included", "Unlimited messages"].map((t) => (
            <span key={t} className="flex items-center gap-1.5">
              <Check className="size-3.5 text-foreground/55" aria-hidden />
              {t}
            </span>
          ))}
        </motion.div>

        {/* animated stats strip */}
        <motion.div
          initial="hidden"
          animate={stats ? "show" : "hidden"}
          variants={{ show: { transition: { staggerChildren: 0.08 } } }}
          className="relative z-10 mt-14 grid w-full max-w-2xl grid-cols-2 gap-3 sm:grid-cols-4"
        >
          {counters.map((c) => (
            <motion.div
              key={c.label}
              variants={{ hidden: { opacity: 0, y: 12 }, show: { opacity: 1, y: 0, transition: { duration: 0.5, ease: EASE } } }}
              className="rounded-2xl border border-border bg-card px-4 py-3 shadow-sm"
            >
              <div className="font-serif-display text-2xl font-semibold">{c.value}</div>
              <div className="mt-0.5 font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                {c.label}
              </div>
            </motion.div>
          ))}
        </motion.div>

        {/* scroll hint — the bounce loop is desktop-only (cheap paint on touch) */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 1.4 }}
          className="absolute bottom-6 left-1/2 -translate-x-1/2"
          aria-hidden
        >
          <motion.div
            className="flex h-9 w-5 items-start justify-center rounded-full border border-border bg-card/60 p-1"
            animate={isTouch ? undefined : { y: [0, 5, 0] }}
            transition={isTouch ? undefined : { duration: 1.8, repeat: Infinity, ease: "easeInOut" }}
          >
            <span className="size-1 rounded-full bg-muted-foreground" />
          </motion.div>
        </motion.div>
      </section>

      {/* ---------------- model marquee ---------------- */}
      <Reveal>
        <ModelMarquee />
      </Reveal>

      {/* ---------------- features ---------------- */}
      <section id="features" className="mx-auto w-full max-w-6xl px-4 py-20 sm:px-6 sm:py-28">
        <Reveal className="mx-auto max-w-2xl text-center">
          <p className="font-mono text-[11px] uppercase tracking-[0.22em] text-muted-foreground">
            One agent · everything included
          </p>
          <h2 className="mt-3 font-serif-display text-3xl font-semibold tracking-tight sm:text-4xl">
            Not a chatbot. A machine that ships.
          </h2>
          <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">
            Everything below runs inside every conversation — no plugins to wire, no
            config. Describe the mission and the machine does the rest.
          </p>
        </Reveal>

        <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f, i) => (
            <Reveal key={f.title} delay={0.05 * i}>
              <motion.div
                {...press({ y: -3 })}
                className="group h-full rounded-2xl border border-border bg-card p-5 shadow-sm transition-colors hover:border-foreground/25"
              >
                <span className="flex size-10 items-center justify-center rounded-xl border border-border bg-secondary">
                  <f.icon className="size-5 text-foreground/75" aria-hidden />
                </span>
                <h3 className="mt-4 text-[15px] font-semibold">{f.title}</h3>
                <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted-foreground">{f.body}</p>
              </motion.div>
            </Reveal>
          ))}
        </div>
      </section>

      {/* ---------------- how it works ---------------- */}
      <section className="border-y border-border/60 bg-secondary/40">
        <div className="mx-auto w-full max-w-6xl px-4 py-20 sm:px-6 sm:py-24">
          <Reveal className="mx-auto max-w-2xl text-center">
            <p className="font-mono text-[11px] uppercase tracking-[0.22em] text-muted-foreground">
              How it works
            </p>
            <h2 className="mt-3 font-serif-display text-3xl font-semibold tracking-tight sm:text-4xl">
              Three steps. Zero setup.
            </h2>
          </Reveal>
          <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {STEPS.map((s, i) => (
              <Reveal key={s.title} delay={0.08 * i}>
                <div className="relative h-full rounded-2xl border border-border bg-card p-6 shadow-sm">
                  <span className="absolute right-5 top-5 font-serif-display text-4xl font-semibold text-faint/50">
                    {i + 1}
                  </span>
                  <span className="flex size-10 items-center justify-center rounded-xl border border-border bg-secondary">
                    <s.icon className="size-5 text-foreground/75" aria-hidden />
                  </span>
                  <h3 className="mt-4 text-[15px] font-semibold">{s.title}</h3>
                  <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted-foreground">{s.body}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* ---------------- K K Code ---------------- */}
      <KKCodeSection onGetStarted={onGetStarted} />

      {/* ---------------- plans ---------------- */}
      <section id="plans" className="mx-auto w-full max-w-6xl px-4 py-20 sm:px-6 sm:py-28">
        <Reveal className="mx-auto max-w-2xl text-center">
          <p className="font-mono text-[11px] uppercase tracking-[0.22em] text-muted-foreground">
            Plans
          </p>
          <h2 className="mt-3 font-serif-display text-3xl font-semibold tracking-tight sm:text-4xl">
            Start free. Upgrade when you need bigger beasts.
          </h2>
          <p className="mt-3 text-[15px] text-muted-foreground">
            Usage-based — unlimited messages on every plan, bigger brains and longer
            missions as you climb.
          </p>
        </Reveal>

        {/* ---- PAISA PHEK TAMASHA DEKH event ribbon (quiet amber) ---- */}
        <Reveal className="mt-8">
          <motion.div
            {...press({ y: -2 })}
            className="relative mx-auto flex w-full max-w-3xl flex-col items-center justify-center gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/[0.07] px-5 py-4 text-center sm:flex-row sm:gap-x-4 sm:gap-y-1.5 sm:py-3.5"
          >
            <span className="flex items-center gap-2 text-[13px] font-semibold tracking-wide text-amber-700 dark:text-amber-400">
              <PartyPopper className="size-4" aria-hidden />
              {LAUNCH_EVENT.name}
              <Flame className="size-3.5 opacity-70" aria-hidden />
            </span>
            <span aria-hidden className="hidden h-3.5 w-px bg-amber-500/30 sm:block" />
            <span className="text-[12.5px] text-muted-foreground">
              up to <span className="font-semibold text-amber-700 dark:text-amber-400">50% OFF</span> first month
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-amber-600/40 bg-amber-500/10 px-2.5 py-1 font-mono text-[11px] font-semibold text-amber-700 dark:text-amber-400">
              <BadgePercent className="size-3.5" aria-hidden />
              {LAUNCH_EVENT.coupon}
            </span>
          </motion.div>
        </Reveal>

        <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {PLANS.map((p, i) => (
            <Reveal key={p.id} delay={0.06 * i}>
              <motion.div
                {...press({ y: -4 })}
                className={`relative h-full overflow-hidden rounded-2xl border bg-card transition-shadow hover:shadow-md ${
                  i === 1 ? "border-foreground/40 shadow-md shadow-black/[0.06]" : "border-border shadow-sm"
                }`}
              >
                <div className="relative h-32 overflow-hidden">
                  <img
                    src={p.image}
                    alt={`${p.name} plan artwork`}
                    className="h-full w-full object-cover opacity-90"
                    loading="lazy"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-card via-card/30 to-transparent" />
                  {p.badge && (
                    <span className="absolute right-3 top-3 rounded-full bg-primary px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-primary-foreground">
                      {p.badge}
                    </span>
                  )}
                </div>
                <div className="p-5">
                  <div className="flex items-baseline justify-between">
                    <h3 className="text-lg font-semibold">{p.name}</h3>
                    <div className="text-right">
                      {p.id === "PRO" || p.id === "MAX" ? (
                        (() => {
                          const deal = eventPrice(p.id);
                          return deal ? (
                            <div className="flex items-baseline gap-1.5">
                              <span className="text-[11px] text-faint line-through">{deal.old}</span>
                              <span className="font-serif-display text-2xl font-semibold text-amber-600 dark:text-amber-400">
                                {deal.now}
                              </span>
                            </div>
                          ) : (
                            <span className="font-serif-display text-2xl font-semibold">{p.price}</span>
                          );
                        })()
                      ) : (
                        <span className="font-serif-display text-2xl font-semibold">{p.price}</span>
                      )}
                      <span className="ml-1 text-[11px] text-muted-foreground">{p.cadence}</span>
                    </div>
                  </div>
                  <p className="mt-1 text-[12.5px] text-muted-foreground">{p.tagline}</p>
                  <ul className="mt-4 space-y-2">
                    {p.perks.slice(0, 4).map((perk) => (
                      <li key={perk} className="flex items-start gap-2 text-[13px] text-muted-foreground">
                        <Check className="mt-0.5 size-3.5 shrink-0 text-foreground/55" aria-hidden />
                        {perk}
                      </li>
                    ))}
                  </ul>
                </div>
              </motion.div>
            </Reveal>
          ))}
        </div>

        <Reveal className="mt-10 text-center">
          <motion.div {...press({ scale: 1.03 }, { scale: 0.97 }, springPop)} className="inline-flex">
            <Button
              size="lg"
              className={cn("h-11 gap-2 rounded-full px-6", touchPress)}
              onClick={onGetStarted}
            >
              <Zap className="size-4" aria-hidden />
              Start free — no card needed
            </Button>
          </motion.div>
        </Reveal>
      </section>

      {/* ---------------- final CTA ---------------- */}
      <section className="relative overflow-hidden border-t border-border/60">
        <div className="pointer-events-none absolute inset-0" aria-hidden>
          <div className="dot-grid" />
        </div>
        <div className="relative mx-auto flex w-full max-w-3xl flex-col items-center px-4 py-24 text-center sm:px-6">
          <Reveal>
            <Layers className="size-8 text-foreground/60" aria-hidden />
            <h2 className="mt-5 font-serif-display text-3xl font-semibold tracking-tight sm:text-5xl">
              Your agent is waiting.
            </h2>
            <p className="mx-auto mt-3 max-w-md text-[15px] text-muted-foreground">
              Create a free account and give it something impossible. It enjoys that.
            </p>
          </Reveal>
          <Reveal delay={0.12} className="mt-8">
            <motion.div {...press({ scale: 1.04 }, { scale: 0.96 }, springPop)} className="inline-flex">
              <Button
                size="lg"
                className={cn(
                  "h-12 w-full gap-2 rounded-full px-7 text-[15px] sm:w-auto",
                  touchPress,
                )}
                onClick={onGetStarted}
              >
                Get started free
                <ArrowRight className="size-4" aria-hidden />
              </Button>
            </motion.div>
          </Reveal>
        </div>
      </section>

      {/* ---------------- footer (sticky-bottom: mt-auto inside flex-col root) ---------------- */}
      <footer className="mt-auto border-t border-border/60 bg-card/40">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-8 sm:px-6 md:flex-row md:items-end md:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <AndroidAgentMark className="size-5 text-foreground/70" />
              <span className="font-serif-display text-[15px] font-semibold tracking-tight">K K Cloud</span>
            </div>
            <p className="mt-2.5 text-[12.5px] text-muted-foreground">
              K K is own by Chauhan Muzammil
            </p>
            <p className="mt-1 text-[11.5px] text-faint">
              K K Cloud is Owned by Chauhan Muzammil a high school Student
            </p>
          </div>
          <div className="flex flex-col items-start gap-2 md:items-end">
            <nav className="flex items-center gap-4 text-[12px] text-muted-foreground">
              <a href="#features" className="transition-colors hover:text-foreground">Features</a>
              <a href="#kk-code" className="transition-colors hover:text-foreground">K K Code</a>
              <a href="#plans" className="transition-colors hover:text-foreground">Plans</a>
            </nav>
            <p className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-faint">
              © {new Date().getFullYear()} K K · Android Agent
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default LandingView;

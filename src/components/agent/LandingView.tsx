"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useScroll, useTransform } from "framer-motion";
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
import { EASE, springPop, springSnappy } from "@/lib/motion";
import { LAUNCH_EVENT, PHYSIX_CODE, PLANS, eventPrice } from "@/lib/usage-constants";
import { AndroidAgentMark } from "@/components/agent/AuthScreen";

/* ------------------------------------------------------------------ */
/* shared animation vocabulary                                         */
/* ------------------------------------------------------------------ */

const rise = {
  hidden: { opacity: 0, y: 26 },
  show: { opacity: 1, y: 0, transition: { duration: 0.6, ease: EASE } },
};

function Reveal({
  children,
  delay = 0,
  className,
}: {
  children: React.ReactNode;
  delay?: number;
  className?: string;
}) {
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: 28 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-60px" }}
      transition={{ duration: 0.65, ease: EASE, delay }}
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
      initial={{ opacity: 0, y: 18, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.55, ease: EASE, delay: 0.35 }}
      whileHover={{ scale: 1.012, y: -2 }}
      whileTap={{ scale: 0.985 }}
      className="group relative mx-auto mt-9 flex w-full max-w-xl items-center gap-3 rounded-2xl border border-border bg-card/70 px-4 py-3.5 text-left shadow-xl shadow-black/30 backdrop-blur transition-colors hover:border-foreground/25 sm:px-5 sm:py-4"
      aria-label="Start building with Physix"
    >
      <motion.span
        className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-foreground/5 text-foreground/70"
        whileHover={{ rotate: -8 }}
      >
        <Wand2 className="size-4" aria-hidden />
      </motion.span>
      <span className="min-w-0 flex-1 truncate font-mono text-[13px] text-muted-foreground sm:text-sm">
        {PROMPT_IDEAS[idx].slice(0, sub)}
        <motion.span
          className="ml-0.5 inline-block h-3.5 w-[7px] translate-y-[2px] bg-foreground/80"
          animate={{ opacity: [1, 0.15, 1] }}
          transition={{ duration: 0.9, repeat: Infinity }}
          aria-hidden
        />
      </span>
      <motion.span
        className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-foreground text-background"
        whileHover={{ scale: 1.08 }}
        transition={springSnappy}
      >
        <ArrowRight className="size-4" aria-hidden />
      </motion.span>
      {/* glow ring on hover */}
      <span className="pointer-events-none absolute -inset-px rounded-2xl opacity-0 transition-opacity duration-500 group-hover:opacity-100 [background:radial-gradient(60%_120%_at_50%_0%,rgba(255,255,255,0.06),transparent)]" />
    </motion.button>
  );
}

/* ------------------------------------------------------------------ */
/* model marquee                                                       */
/* ------------------------------------------------------------------ */

const MARQUEE_MODELS = [
  "Physix Cloud Model",
  "Nemotron 3 Ultra 550B",
  "Physix Beast 550B",
  "Physix Beast 1M",
  "Physix Flash 1M",
  "Physix Coder 1M",
  "Physix Agent-X",
  "Physix Leviathan",
  "Physix Omni 1M",
  "Nemotron 3.5 Super 120B",
  "Physix Savant",
  "Physix Titan 501B",
  "Physix Storm",
  "Physix Drift",
  "Physix Wave",
  "Physix Prism",
  "Physix Quantum",
  "Physix Volt",
  "Physix Nano",
  "Physix Zephyr",
  "Physix Tide",
  "Qwen 4 35B",
  "Physix Flint",
  "Unbound X1",
  "Inkling 2 Small",
  "Laguna XS 2.1",
];

function ModelMarquee() {
  const chips = useMemo(() => [...MARQUEE_MODELS, ...MARQUEE_MODELS], []);
  return (
    <div className="relative overflow-hidden border-y border-border/60 py-5" aria-hidden>
      <div className="pointer-events-none absolute inset-y-0 left-0 z-10 w-24 bg-gradient-to-r from-background to-transparent" />
      <div className="pointer-events-none absolute inset-y-0 right-0 z-10 w-24 bg-gradient-to-l from-background to-transparent" />
      <motion.div
        className="flex w-max gap-3"
        animate={{ x: ["0%", "-50%"] }}
        transition={{ duration: 36, repeat: Infinity, ease: "linear" }}
      >
        {chips.map((m, i) => (
          <span
            key={`${m}-${i}`}
            className="flex items-center gap-2 rounded-full border border-border/70 bg-card/50 px-4 py-1.5 font-mono text-[11.5px] text-muted-foreground"
          >
            <span className="size-1.5 rounded-full bg-emerald-400/80" />
            {m}
          </span>
        ))}
      </motion.div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Physix Code — the Claude-Code-beater terminal section               */
/* ------------------------------------------------------------------ */

const TERMINAL_LINES = [
  { prompt: "$", text: "physix code " + '"refactor the whole repo to React 19"', tone: "cmd" as const },
  { prompt: ">", text: "Plan: 6 tasks — survey, deps, migrate, tests, verify, deliver", tone: "plan" as const },
  { prompt: ">", text: "✔ survey · 214 files indexed in 1M-token context", tone: "ok" as const },
  { prompt: ">", text: "✔ migrate · 38 files rewritten, types clean", tone: "ok" as const },
  { prompt: ">", text: "✔ tests · 61/61 passing, dev server green", tone: "ok" as const },
  { prompt: "$", text: "physix connect mcp github://server --tools git,prs", tone: "cmd" as const },
  { prompt: ">", text: "✔ MCP server linked — 4 tools live in chat", tone: "ok" as const },
  { prompt: "$", text: "physix pc shell " + '"npm run build"', tone: "cmd" as const },
  { prompt: ">", text: "✔ ran on YOUR machine · exit 0 · 12.4s", tone: "ok" as const },
];

function PhysixCodeTerminal() {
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
    tone === "cmd" ? "text-foreground" : tone === "plan" ? "text-muted-foreground" : "text-emerald-400";

  return (
    <div className="overflow-hidden rounded-2xl border border-emerald-500/25 bg-zinc-950/90 shadow-2xl shadow-emerald-950/40" aria-hidden>
      <div className="flex items-center gap-1.5 border-b border-border/60 px-4 py-2.5">
        <span className="size-2.5 rounded-full bg-red-500/70" />
        <span className="size-2.5 rounded-full bg-amber-500/70" />
        <span className="size-2.5 rounded-full bg-emerald-500/70" />
        <span className="ml-2 font-mono text-[11px] text-muted-foreground">physix-code — agent shell</span>
        <span className="ml-auto flex items-center gap-1.5 font-mono text-[10px] text-emerald-400">
          <span className="relative flex size-1.5">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400/60" />
            <span className="relative inline-flex size-1.5 rounded-full bg-emerald-400" />
          </span>
          LIVE
        </span>
      </div>
      <div className="min-h-[228px] space-y-1.5 px-4 py-4 font-mono text-[12.5px] leading-relaxed">
        {TERMINAL_LINES.slice(0, lineCount).map((l, i) => (
          <div key={i} className="flex gap-2">
            <span className={l.tone === "cmd" ? "text-emerald-400" : "text-muted-foreground/50"}>{l.prompt}</span>
            <span className={toneClass(l.tone)}>{l.text}</span>
          </div>
        ))}
        {lineCount < TERMINAL_LINES.length && (
          <div className="flex gap-2">
            <span className={TERMINAL_LINES[lineCount].tone === "cmd" ? "text-emerald-400" : "text-muted-foreground/50"}>
              {TERMINAL_LINES[lineCount].prompt}
            </span>
            <span className={toneClass(TERMINAL_LINES[lineCount].tone)}>
              {TERMINAL_LINES[lineCount].text.slice(0, chars)}
              <motion.span
                className="ml-0.5 inline-block h-3.5 w-[7px] translate-y-[2px] bg-emerald-400/80"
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

const PHYSIX_CODE_FEATURES = [
  { icon: Plug, title: "MCP connect", body: "Plug in any MCP server — files, git, databases, browsers — and drive its tools live inside the chat." },
  { icon: MonitorSmartphone, title: "Your machine, its hands", body: "Real shell, files, apps and processes on your own Windows / macOS / Linux box via the Connector." },
  { icon: BrainCircuit, title: "Whole-repo brain", body: "1M-token models read entire codebases, plan the refactor, write the code, then TEST it." },
  { icon: Cloud, title: "Ships it live", body: "One-click publish to a real URL, managed dev servers inside the VM — done means deployed." },
];

function PhysixCodeSection({ onGetStarted }: { onGetStarted: () => void }) {
  return (
    <section id="physix-code" className="relative overflow-hidden border-y border-emerald-500/15 bg-gradient-to-b from-emerald-500/[0.04] via-transparent to-transparent">
      <div className="mx-auto w-full max-w-6xl px-4 py-20 sm:px-6 sm:py-24">
        <Reveal className="mx-auto max-w-2xl text-center">
          <p className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-1.5 font-mono text-[10.5px] uppercase tracking-[0.18em] text-emerald-500">
            <TerminalSquare className="size-3.5" aria-hidden />
            Physix Code · new
          </p>
          <h2 className="mt-4 font-serif-display text-3xl font-semibold tracking-tight sm:text-4xl">
            Everything Claude Code does.
            <br />
            <span className="text-emerald-500">Plus the things it can&apos;t.</span>
          </h2>
          <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">
            The agentic coding superpower layer: MCP servers, your own machine,
            whole-repo 1M-context coding, hosting and a 100+ integration plugin
            swarm — driven by the same agent you already talk to.
          </p>
        </Reveal>

        <div className="mt-12 grid items-center gap-8 lg:grid-cols-2">
          <Reveal>
            <PhysixCodeTerminal />
          </Reveal>
          <div className="grid gap-4 sm:grid-cols-2">
            {PHYSIX_CODE_FEATURES.map((f, i) => (
              <Reveal key={f.title} delay={0.06 * i}>
                <motion.div
                  whileHover={{ y: -4 }}
                  transition={springSnappy}
                  className="h-full rounded-2xl border border-border/70 bg-card/50 p-5 backdrop-blur transition-colors hover:border-emerald-500/30"
                >
                  <f.icon className="size-5 text-emerald-500" aria-hidden />
                  <h3 className="mt-3 text-[14.5px] font-semibold">{f.title}</h3>
                  <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">{f.body}</p>
                </motion.div>
              </Reveal>
            ))}
            <Reveal delay={0.24} className="sm:col-span-2">
              <motion.div
                whileHover={{ scale: 1.01 }}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/[0.07] px-5 py-4"
              >
                <div>
                  <p className="text-[14px] font-semibold">
                    {PHYSIX_CODE.name} — {PHYSIX_CODE.price}
                    <span className="ml-1.5 text-[11px] font-normal text-muted-foreground">{PHYSIX_CODE.cadence}</span>
                  </p>
                  <p className="text-[11.5px] text-emerald-500">{PHYSIX_CODE.highlight}</p>
                </div>
                <Button size="sm" className="h-9 gap-1.5 rounded-full bg-emerald-500 px-4 text-[13px] text-zinc-950 hover:bg-emerald-400" onClick={onGetStarted}>
                  Get Physix Code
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
    body: "Physix-branded heavyweights with 1M-token context — free beasts included on every account, flagship beasts on paid plans.",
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

export function LandingView({ onGetStarted }: { onGetStarted: () => void }) {
  const heroRef = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll();
  const heroGlow = useTransform(scrollYProgress, [0, 0.25], [1, 0]);
  const [stats, setStats] = useState(false);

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
    <div className="min-h-dvh w-full overflow-x-clip bg-background text-foreground">
      {/* ---------------- nav ---------------- */}
      <motion.header
        initial={{ y: -60, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.5, ease: EASE }}
        className="fixed inset-x-0 top-0 z-40 border-b border-border/50 bg-background/70 backdrop-blur-xl"
      >
        <nav className="mx-auto flex h-14 w-full max-w-6xl items-center gap-3 px-4 sm:px-6">
          <AndroidAgentMark className="size-6 text-foreground/85" />
          <span className="font-serif-display text-lg font-semibold tracking-tight">
            PhysiX<span className="text-brand">.</span>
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
            href="#physix-code"
            className="hidden rounded-full px-3 py-1.5 text-[13px] text-muted-foreground transition-colors hover:text-foreground sm:block"
          >
            Physix Code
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
          <motion.div whileHover={{ scale: 1.04 }} whileTap={{ scale: 0.96 }} transition={springSnappy}>
            <Button size="sm" className="h-8 gap-1.5 rounded-full px-3.5 text-[13px]" onClick={onGetStarted}>
              Get started
              <ArrowRight className="size-3.5" aria-hidden />
            </Button>
          </motion.div>
        </nav>
      </motion.header>

      {/* ---------------- hero ---------------- */}
      <section ref={heroRef} className="relative flex min-h-[92dvh] flex-col items-center justify-center overflow-hidden px-4 pt-24 pb-16 text-center sm:px-6">
        {/* animated backdrop: dot grid + drifting orbs + noise */}
        <div className="pointer-events-none absolute inset-0" aria-hidden>
          <div className="dot-grid" />
          <div className="oc-noise" />
          <motion.div
            className="absolute left-[8%] top-[18%] size-[420px] rounded-full bg-foreground/[0.045] blur-3xl"
            animate={{ x: [0, 60, 0], y: [0, -40, 0] }}
            transition={{ duration: 18, repeat: Infinity, ease: "easeInOut" }}
          />
          <motion.div
            className="absolute right-[5%] top-[55%] size-[380px] rounded-full bg-foreground/[0.05] blur-3xl"
            animate={{ x: [0, -50, 0], y: [0, 45, 0] }}
            transition={{ duration: 22, repeat: Infinity, ease: "easeInOut" }}
          />
          <motion.div style={{ opacity: heroGlow }} className="absolute inset-x-0 top-1/3 h-px bg-gradient-to-r from-transparent via-foreground/20 to-transparent" />
        </div>

        <motion.div
          initial={{ opacity: 0, y: -8, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.5, ease: EASE, delay: 0.1 }}
          className="relative z-10 flex items-center gap-2 rounded-full border border-border bg-card/60 px-3.5 py-1.5 font-mono text-[10.5px] uppercase tracking-[0.18em] text-muted-foreground"
        >
          <span className="relative flex size-1.5">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400/60" />
            <span className="relative inline-flex size-1.5 rounded-full bg-emerald-400" />
          </span>
          PhysiX Cloud online · free beasts included
        </motion.div>

        <motion.h1
          initial={{ opacity: 0, y: 26 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, ease: EASE, delay: 0.18 }}
          className="relative z-10 mt-6 max-w-3xl font-serif-display text-[2.6rem] font-semibold leading-[1.04] tracking-[-0.02em] sm:text-6xl md:text-7xl"
        >
          What should we{" "}
          <span className="relative inline-block">
            <motion.span
              className="bg-gradient-to-r from-foreground via-muted-foreground to-foreground bg-clip-text text-transparent"
              animate={{ backgroundPosition: ["0% 50%", "200% 50%"] }}
              transition={{ duration: 6, repeat: Infinity, ease: "linear" }}
              style={{ backgroundSize: "200% auto" }}
            >
              build
            </motion.span>
          </span>{" "}
          today?
        </motion.h1>

        <motion.p
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, ease: EASE, delay: 0.3 }}
          className="relative z-10 mt-5 max-w-xl text-balance text-[15px] leading-relaxed text-muted-foreground sm:text-base"
        >
          Physix is your personal autonomous agent: a real Linux VM, the whole live
          internet, and a fleet of powerful models — working together while you
          watch every step.
        </motion.p>

        <PromptTeaser onGetStarted={onGetStarted} />

        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.55, duration: 0.5 }}
          className="relative z-10 mt-6 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-[12px] text-muted-foreground"
        >
          {["No credit card", "Free beasts included", "Unlimited messages"].map((t) => (
            <span key={t} className="flex items-center gap-1.5">
              <Check className="size-3.5 text-emerald-400/90" aria-hidden />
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
              variants={{ hidden: { opacity: 0, y: 14 }, show: { opacity: 1, y: 0, transition: { duration: 0.5, ease: EASE } } }}
              className="rounded-2xl border border-border/60 bg-card/40 px-4 py-3 backdrop-blur"
            >
              <div className="font-serif-display text-2xl font-semibold">{c.value}</div>
              <div className="mt-0.5 font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                {c.label}
              </div>
            </motion.div>
          ))}
        </motion.div>

        {/* scroll hint */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 1.4 }}
          className="absolute bottom-6 left-1/2 -translate-x-1/2"
          aria-hidden
        >
          <motion.div
            className="flex h-9 w-5 items-start justify-center rounded-full border border-border p-1"
            animate={{ y: [0, 6, 0] }}
            transition={{ duration: 1.8, repeat: Infinity, ease: "easeInOut" }}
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
                whileHover={{ y: -4 }}
                transition={springSnappy}
                className="group h-full rounded-2xl border border-border/70 bg-card/50 p-5 backdrop-blur transition-colors hover:border-foreground/20"
              >
                <motion.div
                  className="flex size-10 items-center justify-center rounded-xl border border-border/70 bg-foreground/[0.04]"
                  whileHover={{ rotate: -6, scale: 1.05 }}
                >
                  <f.icon className="size-5 text-foreground/80" aria-hidden />
                </motion.div>
                <h3 className="mt-4 text-[15px] font-semibold">{f.title}</h3>
                <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted-foreground">{f.body}</p>
              </motion.div>
            </Reveal>
          ))}
        </div>
      </section>

      {/* ---------------- how it works ---------------- */}
      <section className="border-y border-border/50 bg-card/20">
        <div className="mx-auto w-full max-w-6xl px-4 py-20 sm:px-6 sm:py-24">
          <Reveal className="mx-auto max-w-2xl text-center">
            <p className="font-mono text-[11px] uppercase tracking-[0.22em] text-muted-foreground">
              How it works
            </p>
            <h2 className="mt-3 font-serif-display text-3xl font-semibold tracking-tight sm:text-4xl">
              Three steps. Zero setup.
            </h2>
          </Reveal>
          <div className="mt-12 grid gap-4 md:grid-cols-3">
            {STEPS.map((s, i) => (
              <Reveal key={s.title} delay={0.08 * i}>
                <div className="relative h-full rounded-2xl border border-border/70 bg-background/60 p-6">
                  <span className="absolute right-5 top-5 font-serif-display text-4xl font-semibold text-foreground/10">
                    {i + 1}
                  </span>
                  <s.icon className="size-6 text-foreground/80" aria-hidden />
                  <h3 className="mt-4 text-[15px] font-semibold">{s.title}</h3>
                  <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted-foreground">{s.body}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* ---------------- Physix Code ---------------- */}
      <PhysixCodeSection onGetStarted={onGetStarted} />

      {/* ---------------- plans teaser ---------------- */}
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

        {/* ---- PAISA PHEK TAMASHA DEKH event ribbon ---- */}
        <Reveal className="mt-8">
          <motion.div
            whileHover={{ y: -2 }}
            className="relative mx-auto flex max-w-3xl flex-wrap items-center justify-center gap-x-4 gap-y-2 overflow-hidden rounded-2xl border border-amber-500/40 bg-gradient-to-r from-amber-500/15 via-orange-500/10 to-amber-500/15 px-5 py-3.5 text-center"
          >
            <motion.span
              aria-hidden
              className="pointer-events-none absolute inset-0"
              style={{
                backgroundImage:
                  "linear-gradient(115deg, transparent 20%, rgba(255,190,60,0.16) 45%, rgba(255,220,120,0.24) 50%, rgba(255,190,60,0.16) 55%, transparent 80%)",
                backgroundSize: "220% 100%",
              }}
              animate={{ backgroundPosition: ["220% 0%", "-120% 0%"] }}
              transition={{ duration: 5.5, repeat: Infinity, ease: "linear" }}
            />
            <span className="relative flex items-center gap-2 text-[13px] font-bold tracking-wide text-amber-500">
              <motion.span
                animate={{ rotate: [0, -10, 10, 0] }}
                transition={{ duration: 2.4, repeat: Infinity, ease: "easeInOut" }}
              >
                <PartyPopper className="size-4" aria-hidden />
              </motion.span>
              {LAUNCH_EVENT.name}
              <motion.span animate={{ scale: [1, 1.2, 1] }} transition={{ duration: 1.6, repeat: Infinity }}>
                <Flame className="size-3.5" aria-hidden />
              </motion.span>
            </span>
            <span className="relative text-[12.5px] text-muted-foreground">
              up to <span className="font-bold text-amber-500">50% OFF</span> first month
            </span>
            <span className="relative inline-flex items-center gap-1.5 rounded-lg border border-dashed border-amber-500/50 bg-amber-500/10 px-2.5 py-1 font-mono text-[11px] font-semibold text-amber-500">
              <BadgePercent className="size-3.5" aria-hidden />
              {LAUNCH_EVENT.coupon}
            </span>
          </motion.div>
        </Reveal>

        <div className="mt-12 grid gap-4 md:grid-cols-3">
          {PLANS.map((p, i) => (
            <Reveal key={p.id} delay={0.06 * i}>
              <motion.div
                whileHover={{ y: -5 }}
                transition={springSnappy}
                className={`relative h-full overflow-hidden rounded-2xl border bg-card/50 ${
                  i === 1 ? "border-foreground/30 shadow-xl shadow-black/30" : "border-border/70"
                }`}
              >
                <div className="relative h-32 overflow-hidden">
                  <img
                    src={p.image}
                    alt={`${p.name} plan artwork`}
                    className="h-full w-full object-cover opacity-90"
                    loading="lazy"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-card to-transparent" />
                  {p.badge && (
                    <span className="absolute right-3 top-3 rounded-full bg-foreground px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-background">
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
                              <span className="text-[11px] text-muted-foreground line-through">{deal.old}</span>
                              <span className="font-serif-display text-2xl font-semibold text-amber-500">{deal.now}</span>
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
                        <Check className="mt-0.5 size-3.5 shrink-0 text-emerald-400/90" aria-hidden />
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
          <motion.div whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.97 }} transition={springPop} className="inline-flex">
            <Button size="lg" className="h-11 gap-2 rounded-full px-6" onClick={onGetStarted}>
              <Zap className="size-4" aria-hidden />
              Start free — no card needed
            </Button>
          </motion.div>
        </Reveal>
      </section>

      {/* ---------------- final CTA ---------------- */}
      <section className="relative overflow-hidden border-t border-border/50">
        <div className="pointer-events-none absolute inset-0" aria-hidden>
          <div className="dot-grid" />
        </div>
        <div className="relative mx-auto flex w-full max-w-3xl flex-col items-center px-4 py-24 text-center sm:px-6">
          <Reveal>
            <Layers className="size-8 text-foreground/70" aria-hidden />
            <h2 className="mt-5 font-serif-display text-3xl font-semibold tracking-tight sm:text-5xl">
              Your agent is waiting.
            </h2>
            <p className="mx-auto mt-3 max-w-md text-[15px] text-muted-foreground">
              Create a free account and give it something impossible. It enjoys that.
            </p>
          </Reveal>
          <Reveal delay={0.12} className="mt-8">
            <motion.div whileHover={{ scale: 1.04 }} whileTap={{ scale: 0.96 }} transition={springPop} className="inline-flex">
              <Button size="lg" className="h-12 gap-2 rounded-full px-7 text-[15px]" onClick={onGetStarted}>
                Get started free
                <ArrowRight className="size-4" aria-hidden />
              </Button>
            </motion.div>
          </Reveal>
        </div>
      </section>

      {/* ---------------- footer (sticky-bottom safe: page is long) ---------------- */}
      <footer className="mt-auto border-t border-border/50">
        <div className="mx-auto flex w-full max-w-6xl flex-col items-center justify-between gap-3 px-4 py-6 sm:flex-row sm:px-6">
          <div className="flex items-center gap-2">
            <AndroidAgentMark className="size-5 text-foreground/70" />
            <span className="text-[12.5px] text-muted-foreground">
              PhysiX Cloud — built and owned by Chauhan Muzammil
            </span>
          </div>
          <div className="flex items-center gap-4 font-mono text-[10.5px] uppercase tracking-[0.14em] text-muted-foreground/70">
            <span>© {new Date().getFullYear()} PhysiX</span>
            <span aria-hidden>·</span>
            <span>Android Agent</span>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default LandingView;

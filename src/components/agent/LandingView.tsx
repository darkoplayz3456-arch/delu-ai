"use client";

/**
 * K K Cloud — landing view.
 *
 * AI Website Builder positioning: "Describe it. Watch it build. Publish it live."
 * Design language: quiet monochrome, product-grade register — 1px borders,
 * generous whitespace, serif hero, choreographed enter.
 *
 * Performance contract:
 *  - framer-motion drives the one-shot hero choreography (variant stagger)
 *    and whileInView section reveals with `once: true`; everything else is CSS.
 *  - Ambient field = 3 blurred orbs whose blur is a STATIC raster (never
 *    animated) drifting via transform-only keyframes, plus a desktop-only
 *    mouse spotlight moved purely via transform (useSpotlight). No
 *    backdrop-blur, no animated filters, no moving box-shadows.
 *  - The model marquee is pure CSS (transform-only keyframes), pauses on
 *    hover, and is static on touch devices / reduced-motion.
 *  - Hover lifts (kk-lift) and press squish (kk-press) are CSS, gated to
 *    fine pointers / reduced-motion respectively — touch scrolling stays
 *    untouched.
 */

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { motion } from "framer-motion";
import {
  ArrowRight,
  Brain,
  Check,
  Code2,
  Cpu,
  Globe,
  Github,
  Image as ImageIcon,
  MonitorSmartphone,
  ShieldCheck,
  Smartphone,
  TerminalSquare,
  Video,
  Wand2,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  AuroraBackdrop,
  choreo,
  EASE,
  fadeUp,
  fadeIn,
  heroLine,
  heroSurface,
  LiveDot,
  Magnetic,
  MarqueeRow,
  MouseSpotlight,
  NavUnderline,
  popIn,
  ScrollProgress,
  staggerContainer,
  touchPress,
  useMotionAllowed,
  usePressGestures,
} from "@/lib/motion";
import { PLANS } from "@/lib/usage-constants";

/* ------------------------------------------------------------------ */
/* shared vocabulary                                                   */
/* ------------------------------------------------------------------ */

/** Focus ring for hand-rolled interactive elements (Button has its own). */
const FOCUS =
  "focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:border-ring";

/** Scroll-triggered section reveal. `once: true`, static under reduced motion. */
function Reveal({ children, delay = 0, className }: { children: ReactNode; delay?: number; className?: string }) {
  const allowed = useMotionAllowed();
  if (!allowed) return <div className={className}>{children}</div>;
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: 20 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-80px" }}
      transition={{ duration: 0.55, ease: EASE, delay }}
    >
      {children}
    </motion.div>
  );
}

/* ------------------------------------------------------------------ */
/* copy + data                                                         */
/* ------------------------------------------------------------------ */

const PROMPT_IDEAS = [
  "A portfolio for a photographer…",
  "A bakery site with online orders…",
  "A SaaS landing page with pricing…",
  "A gym landing page with class schedule…",
];

/** Hero headline — three lines, each revealed through an overflow mask. */
const HERO_LINES = ["Describe it.", "Watch it build.", "Publish it live."];

/** Quick-start chips under the composer (spring-staggered). */
const CHIP_IDEAS = ["Portfolio", "Bakery site", "SaaS landing", "Gym schedule"];

/** Trust row closing the hero cascade. */
const SOCIAL_PROOF = ["Free million-token models", "No credit card", "Live URL in seconds"];

/** Compact capabilities strip — the "and so much more" of the builder. */
const CAPABILITIES: { icon: typeof Globe; title: string; body: string }[] = [
  {
    icon: ImageIcon,
    title: "AI image generation",
    body: "Hero art and product shots generated inside the build.",
  },
  {
    icon: Video,
    title: "Video tools",
    body: "Embed, trim and caption footage right on the page.",
  },
  {
    icon: Globe,
    title: "Live web hosting",
    body: "Every build ships with a real .vercel.app URL.",
  },
  {
    icon: Github,
    title: "GitHub + Gmail connectors",
    body: "Pull content straight from your repos and inbox.",
  },
  {
    icon: Code2,
    title: "Code sandbox",
    body: "Run real snippets in an isolated playground as you build.",
  },
  {
    icon: Brain,
    title: "Memory",
    body: "Your stack and preferences carried across sessions.",
  },
];

const MODELS = [
  "Cloud One",
  "Titan",
  "Leviathan",
  "Beast 1M",
  "Kimi 3",
  "Qwen 3 235B",
  "DeepSeek Pro",
  "Nemotron 120B",
  "Savant",
  "Volt",
];

type TemplateKind = "portfolio" | "business" | "restaurant" | "saas" | "blog" | "store";

const TEMPLATES: { kind: TemplateKind; name: string; desc: string; slug: string }[] = [
  { kind: "portfolio", name: "Portfolio", desc: "Hero, work grid, about and contact — a clean personal site.", slug: "s/mira" },
  { kind: "business", name: "Business", desc: "Services, testimonials and a contact page that converts.", slug: "s/northwind" },
  { kind: "restaurant", name: "Restaurant", desc: "Menu, hours, gallery and a reservations bar.", slug: "s/osteria" },
  { kind: "saas", name: "SaaS Landing", desc: "Hero, feature grid, pricing tiers and FAQ.", slug: "s/pulse" },
  { kind: "blog", name: "Blog", desc: "Post list, tags and reading-time meta.", slug: "s/journal" },
  { kind: "store", name: "Store", desc: "Product grid, cart drawer and checkout flow.", slug: "s/shop" },
];

const STEPS: { title: string; body: string }[] = [
  {
    title: "Describe your site",
    body: "One sentence is enough — “a bakery site with online orders”. Attach references if you have them.",
  },
  {
    title: "Watch it build — code, preview, fixes",
    body: "K K Cloud writes real files into your workspace, renders a live preview and fixes issues as they surface.",
  },
  {
    title: "Publish to a real URL",
    body: "One click puts the site online at its own /s/{slug} address — shareable from day one.",
  },
];

const FEATURES: { icon: typeof Globe; title: string; body: string }[] = [
  {
    icon: Globe,
    title: "Instant hosting at /s/{slug}",
    body: "Publish and the site is live on a real URL in seconds — no deploy config, no DNS, no wait.",
  },
  {
    icon: TerminalSquare,
    title: "Real VM workspace with terminal",
    body: "Every project lives in a full Linux workspace with root, npm and shell — the same files a dev would have.",
  },
  {
    icon: Cpu,
    title: "Free 1M-context models",
    body: "Flagship-class models with million-token context, free on every account. Plans only add headroom.",
  },
  {
    icon: MonitorSmartphone,
    title: "Live preview while building",
    body: "The preview updates as the code lands. See every section appear and every fix apply in real time.",
  },
  {
    icon: ShieldCheck,
    title: "Secure accounts",
    body: "Sign in with Google, GitHub or email. Projects, files and history stay tied to your account.",
  },
  {
    icon: Smartphone,
    title: "Installable PWA export",
    body: "Export any site as an installable PWA — it launches full-screen from the home screen like a native app.",
  },
];

/* ------------------------------------------------------------------ */
/* wordmark (inline — no external mark component)                      */
/* ------------------------------------------------------------------ */

function Wordmark({ size = "md" }: { size?: "md" | "sm" }) {
  return (
    <span className="flex items-center gap-2">
      <span
        aria-hidden
        className="grid size-6 shrink-0 place-items-center rounded-[7px] bg-foreground font-serif-display text-[13px] font-bold leading-none text-background"
      >
        K
      </span>
      <span className={cn("font-serif-display font-semibold tracking-tight", size === "md" ? "text-[15px] sm:text-[16px]" : "text-[15px]")}>
        K K Cloud
      </span>
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* sticky top nav                                                      */
/* ------------------------------------------------------------------ */

const NAV_LINKS = [
  { id: "templates", label: "Templates" },
  { id: "how", label: "How it works" },
  { id: "pricing", label: "Pricing" },
];

function TopNav({ onEnter, onNav }: { onEnter: () => void; onNav: (id: string) => void }) {
  return (
    <header className="sticky top-0 z-40 border-b border-border/70 bg-background/95">
      <nav aria-label="Primary" className="mx-auto flex h-14 w-full max-w-6xl items-center gap-2 px-4 sm:px-6">
        <Wordmark />
        <span className="ml-1 hidden font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground lg:inline">
          AI Website Builder
        </span>
        <div className="flex-1" />
        <a
          href="/mc"
          className="hidden items-center rounded-full px-3 text-[13px] text-muted-foreground transition-colors hover:text-foreground md:flex md:min-h-[44px]"
        >
          <NavUnderline>Minecraft</NavUnderline>
        </a>
        {NAV_LINKS.map((l) => (
          <a
            key={l.id}
            href={`#${l.id}`}
            onClick={(e) => {
              e.preventDefault();
              onNav(l.id);
            }}
            className={cn(
              "hidden items-center rounded-full px-3 text-[13px] text-muted-foreground transition-colors hover:text-foreground md:flex md:min-h-[44px]",
              FOCUS,
            )}
          >
            <NavUnderline>{l.label}</NavUnderline>
          </a>
        ))}
        <Button
          variant="ghost"
          size="sm"
          className="h-11 rounded-full px-2.5 text-[13px] text-muted-foreground hover:text-foreground sm:px-3"
          onClick={onEnter}
        >
          Sign in
        </Button>
        <Button
          size="sm"
          className={cn("h-11 gap-1.5 rounded-full px-3 text-[13px] sm:px-3.5", touchPress)}
          onClick={onEnter}
        >
          Start building
          <ArrowRight className="hidden size-3.5 sm:block" aria-hidden />
        </Button>
      </nav>
    </header>
  );
}

/* ------------------------------------------------------------------ */
/* hero                                                                */
/* ------------------------------------------------------------------ */

function PromptTeaser({ onEnter }: { onEnter: () => void }) {
  const allowed = useMotionAllowed();
  // Spring hover/tap on the submit affordance — pointer devices only.
  const press = usePressGestures();
  const [idx, setIdx] = useState(0);
  const [len, setLen] = useState(0);

  useEffect(() => {
    if (!allowed) return;
    const full = PROMPT_IDEAS[idx].length;
    if (len < full) {
      // 2 chars per tick keeps the render cadence gentle on phones.
      const t = setTimeout(() => setLen((l) => l + 2), 36);
      return () => clearTimeout(t);
    }
    const t = setTimeout(() => {
      setIdx((i) => (i + 1) % PROMPT_IDEAS.length);
      setLen(0);
    }, 1900);
    return () => clearTimeout(t);
  }, [idx, len, allowed]);

  const text = allowed ? PROMPT_IDEAS[idx].slice(0, len) : PROMPT_IDEAS[0];

  return (
    <button
      type="button"
      onClick={onEnter}
      aria-label="Open the builder — describe your website"
      className={cn(
        // kk-composer: quiet hover lift + one-shot focus ring bloom (CSS).
        "kk-composer mx-auto mt-8 flex w-full max-w-xl items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3.5 text-left sm:px-5",
        FOCUS,
        touchPress,
      )}
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-secondary text-muted-foreground">
        <Wand2 className="size-4" aria-hidden />
      </span>
      <span aria-hidden className="min-w-0 flex-1 truncate font-mono text-[13px] text-muted-foreground sm:text-sm">
        {text}
        <span className="oc-caret ml-0.5" />
      </span>
      <motion.span
        {...press({ scale: 1.08 }, { scale: 0.92 })}
        className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground"
      >
        <ArrowRight className="size-4" aria-hidden />
      </motion.span>
    </button>
  );
}

function Hero({ onEnter, onNav }: { onEnter: () => void; onNav: (id: string) => void }) {
  const allowed = useMotionAllowed();

  return (
    <section className="relative overflow-hidden px-4 pb-16 pt-12 text-center sm:px-6 sm:pb-24 sm:pt-20">
      {/* -------- Ambient field: aurora gradients, drifting orbs (static blur), dot grid, desktop spotlight -------- */}
      <AuroraBackdrop intensity={0.9} />
      <div className="kk-orb kk-orb-a" aria-hidden />
      <div className="kk-orb kk-orb-b" aria-hidden />
      <div className="kk-orb kk-orb-c" aria-hidden />
      <div className="dot-grid" aria-hidden />
      <MouseSpotlight />

      {/* -------- Enter choreography: badge → headline → subcopy → composer → chips → CTA → proof -------- */}
      <motion.div
        className="relative z-10 mx-auto w-full max-w-6xl"
        variants={choreo(0.08, 0.04)}
        initial={allowed ? "hidden" : false}
        animate={allowed ? "show" : undefined}
      >
        <motion.div variants={popIn} className="flex justify-center">
          <span className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3.5 py-1.5 font-mono text-[10.5px] uppercase tracking-[0.18em] text-muted-foreground">
            <LiveDot tone="green" />
            AI Website Builder
          </span>
        </motion.div>

        {/* Serif headline — line-mask reveal, full run < 0.9s. */}
        <motion.h1
          variants={staggerContainer(0.08, 0.05)}
          className="mx-auto mt-6 max-w-3xl font-serif-display text-[clamp(2.4rem,6.5vw,4.6rem)] font-semibold leading-[1.04] tracking-[-0.02em]"
        >
          {HERO_LINES.map((line) => (
            <span key={line} className="-mb-[0.1em] block overflow-hidden pb-[0.1em]">
              <motion.span className="block" variants={heroLine}>
                {line}
              </motion.span>
            </span>
          ))}
        </motion.h1>

        <motion.p
          variants={fadeUp}
          className="mx-auto mt-5 max-w-xl text-balance text-[15px] leading-relaxed text-muted-foreground sm:text-base"
        >
          K K Cloud turns one prompt into a real, working website — clean code,
          live preview and instant hosting included. Free models, zero setup.
        </motion.p>

        <motion.div variants={heroSurface}>
          <PromptTeaser onEnter={onEnter} />
        </motion.div>

        {/* Suggestion chips — spring-staggered quick starts. */}
        <motion.div
          variants={staggerContainer(0.05, 0.08)}
          className="mt-6 flex flex-wrap items-center justify-center gap-2"
        >
          {CHIP_IDEAS.map((idea) => (
            <motion.span key={idea} variants={popIn} className="inline-flex">
              {/* Plain button inside the motion wrapper so kk-press / touchPress
                  (CSS transforms) aren't overridden by framer's inline transform. */}
              <button
                type="button"
                onClick={onEnter}
                aria-label={`Start from a ${idea} idea`}
                className={cn(
                  "kk-press rounded-full border border-border bg-card px-3.5 py-1.5 text-[12.5px] text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground",
                  FOCUS,
                  touchPress,
                )}
              >
                {idea}
              </button>
            </motion.span>
          ))}
        </motion.div>

        <motion.div
          variants={fadeUp}
          className="mt-8 flex w-full max-w-sm flex-wrap items-center justify-center gap-3 sm:max-w-none"
        >
          <Magnetic strength={7} className="inline-flex w-full sm:w-auto">
            <Button
              size="lg"
              className={cn("kk-press h-12 w-full rounded-full px-7 text-[15px] shadow-[0_8px_30px_-8px_color-mix(in_srgb,var(--primary)_45%,transparent)] sm:w-auto", touchPress)}
              onClick={onEnter}
            >
              Start building — it’s free
              <ArrowRight className="size-4" aria-hidden />
            </Button>
          </Magnetic>
          <button
            type="button"
            onClick={() => onNav("templates")}
            className={cn(
              "kk-press inline-flex h-12 w-full items-center justify-center rounded-full border border-border bg-card px-6 text-[14px] text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground sm:w-auto",
              FOCUS,
              touchPress,
            )}
          >
            Browse templates
          </button>
        </motion.div>

        {/* Social proof — the quiet trust line that closes the cascade. */}
        <motion.p
          variants={fadeIn}
          className="mt-7 flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 font-mono text-[10.5px] uppercase tracking-[0.18em] text-muted-foreground"
        >
          <LiveDot tone="green" className="mr-1" />
          {SOCIAL_PROOF.map((item, i) => (
            <span key={item} className="flex items-center gap-3">
              {i > 0 && (
                <span aria-hidden className="text-faint">
                  ·
                </span>
              )}
              {item}
            </span>
          ))}
        </motion.p>
      </motion.div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* templates gallery — CSS-drawn mini browser frames                   */
/* ------------------------------------------------------------------ */

const artLine = "h-1.5 rounded-full bg-faint/40";
const artHeading = "h-2 rounded-full bg-foreground/30";

const TEMPLATE_ART: Record<TemplateKind, ReactNode> = {
  portfolio: (
    <div className="flex h-full flex-col gap-2.5">
      <div className={cn(artHeading, "mx-auto w-3/5")} />
      <div className="mt-auto grid grid-cols-2 gap-2">
        <div className="h-8 rounded-lg bg-faint/25" />
        <div className="h-8 rounded-lg bg-faint/25" />
        <div className="h-8 rounded-lg bg-faint/25" />
        <div className="h-8 rounded-lg bg-faint/25" />
      </div>
    </div>
  ),
  business: (
    <div className="flex h-full flex-col gap-2.5">
      <div className="flex flex-1 gap-2">
        <div className="flex-1 space-y-1.5 pt-0.5">
          <div className={cn(artHeading, "w-4/5")} />
          <div className={artLine} />
          <div className={cn(artLine, "w-3/5")} />
          <div className="mt-2 h-4 w-16 rounded-full bg-foreground/20" />
        </div>
        <div className="w-2/5 rounded-lg bg-faint/25" />
      </div>
      <div className="grid grid-cols-3 gap-2">
        <div className="h-7 rounded-lg bg-faint/20" />
        <div className="h-7 rounded-lg bg-faint/20" />
        <div className="h-7 rounded-lg bg-faint/20" />
      </div>
    </div>
  ),
  restaurant: (
    <div className="flex h-full flex-col items-center gap-2.5">
      <div className={cn(artHeading, "w-1/2")} />
      <div className={cn(artLine, "w-1/3")} />
      <div className="h-9 w-full rounded-lg bg-faint/25" />
      <div className="w-full space-y-1.5">
        <div className="flex items-center gap-2">
          <div className={cn(artLine, "flex-1")} />
          <div className="h-1.5 w-6 rounded-full bg-foreground/25" />
        </div>
        <div className="flex items-center gap-2">
          <div className={cn(artLine, "flex-1")} />
          <div className="h-1.5 w-6 rounded-full bg-foreground/25" />
        </div>
        <div className="flex items-center gap-2">
          <div className={cn(artLine, "flex-1")} />
          <div className="h-1.5 w-6 rounded-full bg-foreground/25" />
        </div>
      </div>
    </div>
  ),
  saas: (
    <div className="flex h-full flex-col gap-2.5">
      <div className="flex items-center gap-1.5">
        <div className="h-1.5 w-7 rounded-full bg-foreground/30" />
        <div className={cn(artLine, "w-6")} />
        <div className={cn(artLine, "w-6")} />
        <div className="ml-auto h-4 w-9 rounded-full bg-foreground/25" />
      </div>
      <div className={cn(artHeading, "mx-auto w-4/5")} />
      <div className="mx-auto flex gap-1.5">
        <div className="h-4 w-12 rounded-full bg-foreground/25" />
        <div className="h-4 w-12 rounded-full border border-border" />
      </div>
      <div className="mt-auto flex items-end gap-1.5">
        <div className="h-3 w-full rounded-t-[3px] bg-foreground/15" />
        <div className="h-4 w-full rounded-t-[3px] bg-foreground/15" />
        <div className="h-6 w-full rounded-t-[3px] bg-foreground/15" />
        <div className="h-8 w-full rounded-t-[3px] bg-foreground/15" />
      </div>
    </div>
  ),
  blog: (
    <div className="flex h-full flex-col gap-2">
      <div className="flex flex-1 items-center gap-2.5">
        <div className="size-9 shrink-0 rounded-md bg-faint/25" />
        <div className="flex-1 space-y-1.5">
          <div className={cn(artLine, "w-4/5 bg-foreground/25")} />
          <div className={cn(artLine, "w-3/5")} />
        </div>
      </div>
      <div className="flex flex-1 items-center gap-2.5">
        <div className="size-9 shrink-0 rounded-md bg-faint/25" />
        <div className="flex-1 space-y-1.5">
          <div className={cn(artLine, "w-3/4 bg-foreground/25")} />
          <div className={cn(artLine, "w-2/5")} />
        </div>
      </div>
      <div className="flex flex-1 items-center gap-2.5">
        <div className="size-9 shrink-0 rounded-md bg-faint/25" />
        <div className="flex-1 space-y-1.5">
          <div className={cn(artLine, "w-4/5 bg-foreground/25")} />
          <div className={cn(artLine, "w-1/2")} />
        </div>
      </div>
    </div>
  ),
  store: (
    <div className="grid h-full grid-cols-2 gap-2">
      <div className="flex flex-col gap-1.5">
        <div className="flex-1 rounded-md bg-faint/25" />
        <div className="h-1.5 w-4/5 rounded-full bg-foreground/25" />
        <div className={cn(artLine, "w-2/5")} />
      </div>
      <div className="flex flex-col gap-1.5">
        <div className="flex-1 rounded-md bg-faint/25" />
        <div className="h-1.5 w-3/4 rounded-full bg-foreground/25" />
        <div className={cn(artLine, "w-1/2")} />
      </div>
      <div className="flex flex-col gap-1.5">
        <div className="flex-1 rounded-md bg-faint/25" />
        <div className="h-1.5 w-4/5 rounded-full bg-foreground/25" />
        <div className={cn(artLine, "w-1/3")} />
      </div>
      <div className="flex flex-col gap-1.5">
        <div className="flex-1 rounded-md bg-faint/25" />
        <div className="h-1.5 w-2/3 rounded-full bg-foreground/25" />
        <div className={cn(artLine, "w-2/5")} />
      </div>
    </div>
  ),
};

function BrowserFrame({ url, className, children }: { url: string; className?: string; children: ReactNode }) {
  return (
    <div className={cn("overflow-hidden rounded-xl border border-border/80 bg-background", className)}>
      <div className="flex items-center gap-1.5 border-b border-border/70 bg-secondary/60 px-3 py-2">
        <span aria-hidden className="size-2 rounded-full border border-faint/60" />
        <span aria-hidden className="size-2 rounded-full border border-faint/60" />
        <span aria-hidden className="size-2 rounded-full border border-faint/60" />
        <span className="ml-1.5 truncate font-mono text-[9.5px] text-muted-foreground">kkc.site/{url}</span>
      </div>
      {children}
    </div>
  );
}

function TemplatesSection({ onEnter }: { onEnter: () => void }) {
  return (
    <section id="templates" className="mx-auto w-full max-w-6xl scroll-mt-16 px-4 py-16 sm:px-6 sm:py-24">
      <Reveal className="mx-auto max-w-2xl text-center">
        <p className="font-mono text-[11px] uppercase tracking-[0.22em] text-muted-foreground">Templates</p>
        <h2 className="mt-3 font-serif-display text-3xl font-semibold tracking-tight sm:text-4xl">
          Start from something real.
        </h2>
        <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">
          Six starting points. Pick one, describe your twist — K K Cloud rebuilds it
          around your content.
        </p>
      </Reveal>

      <div className="mt-10 grid grid-cols-2 gap-x-4 gap-y-8 lg:grid-cols-3">
        {TEMPLATES.map((t, i) => (
          <Reveal key={t.name} delay={0.05 * i}>
            <button
              type="button"
              onClick={onEnter}
              aria-label={`Start building from the ${t.name} template`}
              className={cn("kk-lift group flex w-full flex-col rounded-2xl text-left", FOCUS, touchPress)}
            >
              <BrowserFrame
                url={t.slug}
                className="transition-colors group-hover:border-foreground/30 group-focus-visible:border-foreground/30"
              >
                <div className="h-[124px] overflow-hidden p-3 sm:h-[140px]">{TEMPLATE_ART[t.kind]}</div>
              </BrowserFrame>
              <span className="mt-3 text-[14px] font-semibold">{t.name}</span>
              <span className="mt-1 block text-[12.5px] leading-relaxed text-muted-foreground">{t.desc}</span>
            </button>
          </Reveal>
        ))}
      </div>

      <Reveal className="mt-10 text-center">
        <p className="text-[12.5px] text-muted-foreground">
          Every template is a real starting point — click one and make it yours.
        </p>
      </Reveal>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* capabilities strip — the “and so much more” compact grid            */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* tool ticker — infinite marquee of built-in superpowers              */
/* ------------------------------------------------------------------ */

const TICKER_ITEMS = [
  "Root Linux VM",
  "One-click publish",
  "102 plugins",
  "GitHub push",
  "APK reverse engineering",
  "ffmpeg video generation",
  "PDF render + analysis",
  "Windows .exe builds",
  "Deep Think planning",
  "Live preview",
  "Image analysis",
  "Zip explorer",
  "Minecraft mod builds",
  "Speech generation",
  "Web research",
];

function ToolTicker() {
  return (
    <section aria-label="Built-in capabilities" className="border-y border-border/60 bg-secondary/30 py-4">
      <MarqueeRow duration={42} className="mx-auto w-full max-w-6xl">
        {TICKER_ITEMS.map((item) => (
          <span
            key={item}
            className="inline-flex shrink-0 items-center gap-2 rounded-full border border-border bg-card px-3.5 py-1.5 font-mono text-[11.5px] text-muted-foreground"
          >
            <span className="size-1.5 rounded-full bg-emerald-400/80" aria-hidden />
            {item}
          </span>
        ))}
      </MarqueeRow>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* capabilities                                                        */
/* ------------------------------------------------------------------ */

function CapabilitiesStrip() {
  return (
    <section aria-label="Capabilities" className="mx-auto w-full max-w-6xl px-4 sm:px-6">
      <Reveal>
        <h2 className="sr-only">Capabilities</h2>
        <div className="flex items-center gap-4">
          <p className="shrink-0 font-mono text-[11px] uppercase tracking-[0.22em] text-muted-foreground">
            And much more
          </p>
          <span aria-hidden className="h-px flex-1 bg-border" />
        </div>
        <div className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {CAPABILITIES.map((c) => (
            <div
              key={c.title}
              className="kk-lift flex h-full flex-col gap-2.5 rounded-2xl border border-border bg-card p-4 sm:p-5"
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border bg-secondary">
                <c.icon className="size-[18px] text-foreground/75" aria-hidden />
              </span>
              <h3 className="text-[13.5px] font-semibold sm:text-[14px]">{c.title}</h3>
              <p className="text-[12.5px] leading-relaxed text-muted-foreground">{c.body}</p>
            </div>
          ))}
        </div>
      </Reveal>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* how it works                                                        */
/* ------------------------------------------------------------------ */

function HowSection() {
  return (
    <section id="how" className="scroll-mt-16 border-y border-border/60 bg-secondary/40">
      <div className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
        <Reveal className="mx-auto max-w-2xl text-center">
          <p className="font-mono text-[11px] uppercase tracking-[0.22em] text-muted-foreground">How it works</p>
          <h2 className="mt-3 font-serif-display text-3xl font-semibold tracking-tight sm:text-4xl">
            From prompt to published.
          </h2>
        </Reveal>

        <div className="mt-10 grid gap-4 sm:grid-cols-3">
          {STEPS.map((s, i) => (
            <Reveal key={s.title} delay={0.08 * i}>
              <div className="kk-lift relative h-full rounded-2xl border border-border bg-card p-6">
                <span aria-hidden className="font-serif-display text-5xl font-semibold leading-none text-faint/50">
                  {i + 1}
                </span>
                <h3 className="mt-4 text-[15px] font-semibold">{s.title}</h3>
                <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted-foreground">{s.body}</p>
              </div>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* features                                                            */
/* ------------------------------------------------------------------ */

function FeaturesSection() {
  return (
    <section id="features" className="mx-auto w-full max-w-6xl scroll-mt-16 px-4 py-16 sm:px-6 sm:py-24">
      <Reveal className="mx-auto max-w-2xl text-center">
        <p className="font-mono text-[11px] uppercase tracking-[0.22em] text-muted-foreground">Everything included</p>
        <h2 className="mt-3 font-serif-display text-3xl font-semibold tracking-tight sm:text-4xl">
          Everything a website needs.
        </h2>
        <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">
          Hosting, workspace, models and accounts — included from the first prompt.
        </p>
      </Reveal>

      <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {FEATURES.map((f, i) => (
          <Reveal key={f.title} delay={0.05 * i}>
            <div className="kk-lift h-full rounded-2xl border border-border bg-card p-5 hover:border-foreground/25">
              <span className="flex size-10 items-center justify-center rounded-xl border border-border bg-secondary">
                <f.icon className="size-5 text-foreground/75" aria-hidden />
              </span>
              <h3 className="mt-4 text-[15px] font-semibold">{f.title}</h3>
              <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted-foreground">{f.body}</p>
            </div>
          </Reveal>
        ))}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* model marquee — pure CSS, transform-only, pause on hover            */
/* ------------------------------------------------------------------ */

const MARQUEE_CSS = `
@keyframes kk-marquee {
  from { transform: translateX(0); }
  to { transform: translateX(-50%); }
}
.kk-marquee-track {
  animation: kk-marquee 44s linear infinite;
}
.kk-marquee:hover .kk-marquee-track {
  animation-play-state: paused;
}
@media (hover: none), (pointer: coarse) {
  .kk-marquee {
    overflow-x: auto;
    scrollbar-width: none;
  }
  .kk-marquee::-webkit-scrollbar {
    display: none;
  }
  .kk-marquee-track {
    animation: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  .kk-marquee-track {
    animation: none;
  }
}
`;

const MARQUEE_CHIPS = [...MODELS, ...MODELS];

function ModelMarquee() {
  return (
    <div className="kk-marquee relative overflow-hidden border-y border-border/60 bg-secondary/40 py-5" aria-hidden>
      <style>{MARQUEE_CSS}</style>
      <div className="pointer-events-none absolute inset-y-0 left-0 z-10 w-16 bg-gradient-to-r from-background to-transparent sm:w-24" />
      <div className="pointer-events-none absolute inset-y-0 right-0 z-10 w-16 bg-gradient-to-l from-background to-transparent sm:w-24" />
      <div className="kk-marquee-track flex w-max items-center gap-3">
        {MARQUEE_CHIPS.map((m, i) => (
          <span
            key={`${m}-${i}`}
            className="flex shrink-0 items-center gap-2 rounded-full border border-border/70 bg-card px-4 py-1.5 font-mono text-[11.5px] text-muted-foreground"
          >
            <span className="size-1.5 rounded-full bg-faint" />
            {m}
          </span>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* pricing teaser                                                      */
/* ------------------------------------------------------------------ */

function PricingSection({ onEnter }: { onEnter: () => void }) {
  return (
    <section id="pricing" className="mx-auto w-full max-w-6xl scroll-mt-16 px-4 py-16 sm:px-6 sm:py-24">
      <Reveal className="mx-auto max-w-2xl text-center">
        <p className="font-mono text-[11px] uppercase tracking-[0.22em] text-muted-foreground">Pricing</p>
        <h2 className="mt-3 font-serif-display text-3xl font-semibold tracking-tight sm:text-4xl">
          Free to build. Room to grow.
        </h2>
        <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">
          Every model is free. Plans only add headroom.
        </p>
      </Reveal>

      <div className="mt-10 grid gap-4 sm:grid-cols-3">
        {PLANS.map((p, i) => (
          <Reveal key={p.id} delay={0.06 * i}>
            <div
              className={cn(
                "kk-lift relative flex h-full flex-col rounded-2xl border bg-card p-5 hover:border-foreground/30",
                i === 1 ? "border-foreground/40" : "border-border",
              )}
            >
              {p.badge && (
                <span className="absolute -top-2.5 right-4 rounded-full bg-foreground px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-background">
                  {p.badge}
                </span>
              )}
              <h3 className="text-[15px] font-semibold">{p.name}</h3>
              <div className="mt-2 flex items-baseline gap-1.5">
                <span className="font-serif-display text-3xl font-semibold">{p.price}</span>
                <span className="text-[11.5px] text-muted-foreground">{p.cadence}</span>
              </div>
              <p className="mt-1 text-[12.5px] text-muted-foreground">{p.tagline}</p>
              <ul className="mt-4 space-y-2 text-[13px] text-muted-foreground">
                <li className="flex items-start gap-2">
                  <Check className="mt-0.5 size-3.5 shrink-0 text-foreground/55" aria-hidden />
                  Every model unlocked — nothing gated
                </li>
                <li className="flex items-start gap-2">
                  <Check className="mt-0.5 size-3.5 shrink-0 text-foreground/55" aria-hidden />
                  {p.limits.turns} build turns per run
                </li>
                <li className="flex items-start gap-2">
                  <Check className="mt-0.5 size-3.5 shrink-0 text-foreground/55" aria-hidden />
                  {p.limits.sites} live hosted sites
                </li>
              </ul>
            </div>
          </Reveal>
        ))}
      </div>

      <Reveal className="mt-10 text-center">
        <Button
          size="lg"
          className={cn("kk-press h-12 gap-2 rounded-full px-7 text-[15px]", touchPress)}
          onClick={onEnter}
        >
          <Zap className="size-4" aria-hidden />
          Start free — no card needed
        </Button>
      </Reveal>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* footer                                                              */
/* ------------------------------------------------------------------ */

function SiteFooter({ onNav }: { onNav: (id: string) => void }) {
  const year = new Date().getFullYear();
  return (
    <footer className="mt-auto border-t border-border/60 bg-secondary/30">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 pt-8 sm:px-6 md:flex-row md:items-end md:justify-between md:gap-8 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <div className="flex flex-col gap-2.5">
          <Wordmark size="sm" />
          <p className="text-[12.5px] text-muted-foreground">
            © {year} K K Cloud — built by Chauhan Muzammil
          </p>
        </div>
        <nav aria-label="Footer" className="flex items-center gap-1 text-[12.5px] text-muted-foreground">
          <a
            href="/mc"
            className={cn(
              "inline-flex min-h-[44px] items-center rounded-full px-3 py-2 transition-colors hover:text-foreground",
              FOCUS,
            )}
          >
            Minecraft Hosting
          </a>
          {[
            { id: "templates", label: "Templates" },
            { id: "pricing", label: "Pricing" },
            { id: "top", label: "Top" },
          ].map((l) => (
            <a
              key={l.id}
              href={`#${l.id}`}
              onClick={(e) => {
                e.preventDefault();
                onNav(l.id);
              }}
              className={cn(
                "inline-flex min-h-[44px] items-center rounded-full px-3 py-2 transition-colors hover:text-foreground",
                FOCUS,
              )}
            >
              {l.label}
            </a>
          ))}
        </nav>
      </div>
    </footer>
  );
}

/* ------------------------------------------------------------------ */
/* landing page                                                        */
/* ------------------------------------------------------------------ */

export function LandingView({ onGetStarted }: { onGetStarted: () => void }) {
  const motionAllowed = useMotionAllowed();

  const scrollToId = useCallback(
    (id: string) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.scrollIntoView({ behavior: motionAllowed ? "smooth" : "auto", block: "start" });
    },
    [motionAllowed],
  );

  return (
    <div id="top" className="relative flex min-h-dvh w-full flex-col overflow-x-clip bg-background text-foreground">
      <ScrollProgress />
      <TopNav onEnter={onGetStarted} onNav={scrollToId} />
      <main className="flex-1">
        <Hero onEnter={onGetStarted} onNav={scrollToId} />
        <ToolTicker />
        <CapabilitiesStrip />
        <TemplatesSection onEnter={onGetStarted} />
        <HowSection />
        <FeaturesSection />
        <ModelMarquee />
        <PricingSection onEnter={onGetStarted} />
      </main>
      <SiteFooter onNav={scrollToId} />
    </div>
  );
}

export default LandingView;

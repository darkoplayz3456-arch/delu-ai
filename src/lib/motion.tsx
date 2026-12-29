"use client";

/**
 * Android Agent Motion Kit
 * Reusable animation primitives, variants and components built on framer-motion.
 * Everything is spring-based with tasteful easing; respects prefers-reduced-motion
 * via framer-motion's built-in handling plus CSS fallbacks in globals.css.
 */

import {
  AnimatePresence,
  motion,
  useInView,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
  type TargetAndTransition,
  type Transition,
  type Variants,
} from "framer-motion";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

/* ---------------------------------- Presets --------------------------------- */

export const EASE = [0.22, 1, 0.36, 1] as const; // fast-start, soft-land
export const EASE_SPRINGY = [0.34, 1.56, 0.64, 1] as const; // slight overshoot

export const springSoft = { type: "spring" as const, stiffness: 260, damping: 26, mass: 0.9 };
export const springPop = { type: "spring" as const, stiffness: 420, damping: 24, mass: 0.8 };
export const springSnappy = { type: "spring" as const, stiffness: 520, damping: 32 };

/* --------------------------------- Variants --------------------------------- */

export const fadeUp: Variants = {
  hidden: { opacity: 0, y: 18 },
  show: { opacity: 1, y: 0, transition: { duration: 0.5, ease: EASE } },
};

export const fadeIn: Variants = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { duration: 0.4, ease: "easeOut" } },
};

export const scaleIn: Variants = {
  hidden: { opacity: 0, scale: 0.94 },
  show: { opacity: 1, scale: 1, transition: springSoft },
};

export const slideInLeft: Variants = {
  hidden: { opacity: 0, x: -22 },
  show: { opacity: 1, x: 0, transition: { duration: 0.4, ease: EASE } },
};

export const slideInRight: Variants = {
  hidden: { opacity: 0, x: 22 },
  show: { opacity: 1, x: 0, transition: { duration: 0.4, ease: EASE } },
};

/** Parent container: staggers children on mount. */
export const staggerContainer = (stagger = 0.05, delayChildren = 0.02): Variants => ({
  hidden: {},
  show: { transition: { staggerChildren: stagger, delayChildren } },
});

/** Child item: use inside a motion element with variants={staggerContainer()} parent. */
export const staggerItem: Variants = {
  hidden: { opacity: 0, y: 14 },
  show: { opacity: 1, y: 0, transition: springSoft },
};

/* ------------------ Landing-enter choreography set ------------------ */
/* The mount cascade used by the landing hero: badge → headline →
   subcopy → composer → chips → CTA → social proof. Everything here is
   opacity + transform only and finishes in ~1s on a normal load. */

/**
 * Parent container for a full landing-enter cascade. Slightly slower stagger
 * than `staggerContainer` — the hero reads as one choreographed scene.
 */
export const choreo = (stagger = 0.08, delayChildren = 0.04): Variants => ({
  hidden: {},
  show: { transition: { staggerChildren: stagger, delayChildren } },
});

/**
 * Line-mask reveal for display headlines. Wrap each line in an
 * `overflow-hidden` span (with a touch of padding-bottom so descenders
 * survive the mask) and put this variant on the inner block.
 */
export const heroLine: Variants = {
  hidden: { y: "112%" },
  show: { y: "0%", transition: { duration: 0.55, ease: EASE } },
};

/** Pop-surface entrance for composer-style blocks: fade + rise + scale settle. */
export const heroSurface: Variants = {
  hidden: { opacity: 0, y: 16, scale: 0.985 },
  show: { opacity: 1, y: 0, scale: 1, transition: { duration: 0.55, ease: EASE } },
};

/* ---------------------- Touch-aware gesture helpers ------------------------- */

let touchMq: MediaQueryList | null = null;
function getTouchMq(): MediaQueryList | null {
  if (typeof window === "undefined") return null;
  if (!touchMq) touchMq = window.matchMedia("(hover: none), (pointer: coarse)");
  return touchMq;
}

/**
 * True on touch-first surfaces (phones / tablets: no hover-capable primary
 * pointer). framer-motion hover/tap listeners + JS transform drives cause
 * paint thrash during touch scroll, so gesture props should be skipped there
 * and replaced with cheap CSS press feedback (`touchPress`). SSR-safe.
 */
export function useIsTouchLike(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = getTouchMq();
      if (!mq) return () => {};
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => getTouchMq()?.matches ?? false,
    () => false,
  );
}

/** Gesture props shape returned by {@link usePressGestures}. */
type PressGestureProps = {
  whileHover?: TargetAndTransition;
  whileTap?: TargetAndTransition;
  transition?: Transition;
};

/**
 * Rich framer hover/tap gestures on pointer devices, NOTHING on touch.
 * Spread the result straight onto a motion element:
 *   const press = usePressGestures();
 *   <motion.button {...press({ scale: 1.03 }, { scale: 0.97 })} />
 * On touch the spread is empty — no JS gesture listeners, no per-frame
 * transforms; pair with the `touchPress` class for active-state feedback.
 */
export function usePressGestures(): (
  hover?: TargetAndTransition,
  tap?: TargetAndTransition,
  transition?: Transition,
) => PressGestureProps {
  const skip = useIsTouchLike();
  return useCallback(
    (hover, tap, transition) =>
      skip ? {} : { whileHover: hover, whileTap: tap, transition: transition ?? springSnappy },
    [skip],
  );
}

/** Cheap press feedback applied ONLY where hover isn't available (touch). */
export const touchPress = "[@media(hover:none)]:active:scale-95";

/* --------------------------- Desktop mouse spotlight ------------------------ */

/**
 * Self-contained desktop mouse spotlight. Renders a small fixed-size
 * radial-gradient circle and tracks the pointer over its PARENT element,
 * repositioning purely via CSS vars on `transform` — composited every
 * frame, zero repaints. Listeners are attached in an effect (never during
 * render), rAF-throttled, and fade the light in/out on enter/leave.
 * Render nothing on touch-first devices (CSS also `display:none`s it there)
 * and under prefers-reduced-motion.
 *
 *   <section className="relative overflow-hidden …">
 *     <MouseSpotlight />   {/* direct child of the tracked element *}
 *     …
 *   </section>
 */
export function MouseSpotlight() {
  const ref = useRef<HTMLDivElement>(null);
  const touch = useIsTouchLike();
  const allowed = useMotionAllowed();
  const active = !touch && allowed;

  useEffect(() => {
    const el = ref.current;
    const host = el?.parentElement;
    if (!el || !host || !active) return;

    let frame = 0;
    let x = 0;
    let y = 0;

    const onMove = (e: PointerEvent) => {
      // Read layout + schedule the write inside one rAF — no thrash.
      const rect = host.getBoundingClientRect();
      x = e.clientX - rect.left;
      y = e.clientY - rect.top;
      if (el.style.opacity !== "1") el.style.opacity = "1";
      if (!frame) {
        frame = requestAnimationFrame(() => {
          frame = 0;
          el.style.setProperty("--spot-x", `${x}px`);
          el.style.setProperty("--spot-y", `${y}px`);
        });
      }
    };
    const onLeave = () => {
      el.style.opacity = "0";
    };

    host.addEventListener("pointermove", onMove, { passive: true });
    host.addEventListener("pointerleave", onLeave, { passive: true });
    return () => {
      if (frame) cancelAnimationFrame(frame);
      host.removeEventListener("pointermove", onMove);
      host.removeEventListener("pointerleave", onLeave);
    };
  }, [active]);

  return <div ref={ref} className="kk-spotlight" aria-hidden />;
}

/* ------------------------------- Core wrappers ------------------------------ */

/** Mount/exit transition for any block (fade + rise). */
export function Reveal({
  children,
  delay = 0,
  y = 18,
  className,
  once = true,
}: {
  children: ReactNode;
  delay?: number;
  y?: number;
  className?: string;
  once?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { once, margin: "-40px 0px -40px 0px" });
  return (
    <motion.div
      ref={ref}
      className={className}
      initial={{ opacity: 0, y }}
      animate={inView ? { opacity: 1, y: 0 } : { opacity: 0, y }}
      transition={{ duration: 0.55, delay, ease: EASE }}
    >
      {children}
    </motion.div>
  );
}

/** Scroll-triggered stagger list: children reveal one-by-one as the list scrolls into view. */
export function StaggerList({
  children,
  className,
  stagger = 0.045,
  delayChildren = 0.02,
}: {
  children: ReactNode;
  className?: string;
  stagger?: number;
  delayChildren?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { once: true, margin: "-20px" });
  return (
    <motion.div
      ref={ref}
      className={className}
      initial="hidden"
      animate={inView ? "show" : "hidden"}
      variants={staggerContainer(stagger, delayChildren)}
    >
      {children}
    </motion.div>
  );
}

/** Hover-lift + press-squish interactive wrapper (micro-interaction). */
export function HoverLift({
  children,
  className,
  lift = 3,
  glow = false,
}: {
  children: ReactNode;
  className?: string;
  lift?: number;
  glow?: boolean;
}) {
  return (
    <motion.div
      className={className}
      whileHover={{ y: -lift, scale: 1.008 }}
      whileTap={{ scale: 0.985 }}
      transition={springSoft}
      style={glow ? { willChange: "transform" } : undefined}
    >
      {children}
    </motion.div>
  );
}

/* ------------------------------ Live components ----------------------------- */

/** Animated number counter that rolls to its target value. */
export function AnimatedNumber({
  value,
  className,
  format,
}: {
  value: number;
  className?: string;
  format?: (n: number) => string;
}) {
  const mv = useMotionValue(0);
  const spring = useSpring(mv, { stiffness: 90, damping: 20 });
  const text = useTransform(spring, (n) =>
    format ? format(n) : Math.round(n).toLocaleString(),
  );
  useEffect(() => {
    mv.set(value);
  }, [value, mv]);
  return <motion.span className={className}>{text}</motion.span>;
}

/** Shimmering placeholder text for "thinking" states. */
export function ShimmerText({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span className={`oc-shimmer-text ${className ?? ""}`} aria-live="polite">
      {children}
    </span>
  );
}

/** Three bouncing dots used for streaming states. */
export function TypingDots({ className }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 ${className ?? ""}`} aria-hidden>
      {[0, 1, 2].map((i) => (
        <motion.span
          key={i}
          className="bg-current size-1.5 rounded-full"
          animate={{ y: [0, -4, 0], opacity: [0.4, 1, 0.4] }}
          transition={{ duration: 0.9, repeat: Infinity, delay: i * 0.15, ease: "easeInOut" }}
        />
      ))}
    </span>
  );
}

/** Pulsing status dot (green = live, amber = working, red = error). */
export function LiveDot({ tone = "green", className }: { tone?: "green" | "amber" | "red"; className?: string }) {
  const color = tone === "green" ? "bg-emerald-400" : tone === "amber" ? "bg-amber-400" : "bg-red-400";
  return (
    <span className={`relative inline-flex size-2 ${className ?? ""}`} aria-hidden>
      <motion.span
        className={`absolute inline-flex size-full rounded-full ${color}`}
        animate={{ scale: [1, 2.1], opacity: [0.6, 0] }}
        transition={{ duration: 1.6, repeat: Infinity, ease: "easeOut" }}
      />
      <span className={`relative inline-flex size-2 rounded-full ${color}`} />
    </span>
  );
}

/** Rotating value text — cycles phrases with a vertical flip. */
export function RotatingText({
  phrases,
  interval = 2600,
  className,
}: {
  phrases: string[];
  interval?: number;
  className?: string;
}) {
  const [idx, setIdx] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setIdx((v) => (v + 1) % phrases.length), interval);
    return () => clearInterval(t);
  }, [phrases.length, interval]);
  return (
    <span className={`relative inline-grid overflow-hidden ${className ?? ""}`} aria-live="polite">
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={idx}
          className="col-start-1 row-start-1 whitespace-nowrap"
          initial={{ y: 14, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -14, opacity: 0 }}
          transition={{ duration: 0.35, ease: EASE }}
        >
          {phrases[idx]}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

/** Full-screen route/section transition (used for major view swaps). */
export function ViewTransition({
  viewKey,
  children,
  className,
}: {
  viewKey: string;
  children: ReactNode;
  className?: string;
}) {
  // Animated blur filters repaint the whole subtree every frame — skip them on
  // touch devices where that is the difference between smooth and janky.
  const noBlur = useIsTouchLike();
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={viewKey}
        className={className}
        initial={noBlur ? { opacity: 0, y: 12 } : { opacity: 0, y: 12, filter: "blur(6px)" }}
        animate={noBlur ? { opacity: 1, y: 0 } : { opacity: 1, y: 0, filter: "blur(0px)" }}
        exit={noBlur ? { opacity: 0, y: -8 } : { opacity: 0, y: -8, filter: "blur(6px)" }}
        transition={{ duration: 0.3, ease: EASE }}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}

/** Progress bar that sweeps to a percent value. */
export function ProgressBar({ percent, className }: { percent: number; className?: string }) {
  return (
    <div className={`h-1.5 w-full overflow-hidden rounded-full bg-muted ${className ?? ""}`}>
      <motion.div
        className="h-full rounded-full bg-primary"
        initial={{ width: 0 }}
        animate={{ width: `${Math.min(100, Math.max(0, percent))}%` }}
        transition={{ duration: 0.8, ease: EASE }}
      />
    </div>
  );
}

/** Wraps children with a soft glow ring that breathes. Use for streaming/active states. */
export function GlowRing({ children, active, className }: { children: ReactNode; active?: boolean; className?: string }) {
  const cheap = useIsTouchLike();
  return (
    <motion.div
      className={`relative rounded-2xl ${className ?? ""}`}
      animate={
        // boxShadow keyframes repaint the shadow every frame — too costly on
        // touch devices mid-stream; phones keep a quiet static ring instead.
        active && !cheap
          ? {
              boxShadow: [
                "0 0 0 1px color-mix(in srgb, var(--primary) 35%, transparent)",
                "0 0 24px 2px color-mix(in srgb, var(--primary) 25%, transparent)",
                "0 0 0 1px color-mix(in srgb, var(--primary) 35%, transparent)",
              ],
            }
          : { boxShadow: active ? "0 0 0 1px color-mix(in srgb, var(--primary) 35%, transparent)" : "0 0 0 0 transparent" }
      }
      transition={active && !cheap ? { duration: 2.2, repeat: Infinity, ease: "easeInOut" } : { duration: 0.3 }}
    >
      {children}
    </motion.div>
  );
}

/* ---------------------- Reduced-motion + portal helpers --------------------- */

/**
 * True when the OS asks for reduced motion. Gate *non-essential* loops
 * (pulses, orbits, drifts) on this; keep simple opacity fades everywhere.
 */
export function useMotionAllowed(): boolean {
  const reduced = useReducedMotion();
  return !reduced;
}

/**
 * Self-driven reveal props for elements inside Radix portals (Dialog /
 * DropdownMenu content). NEVER rely on parent variant propagation there —
 * spread these directly on the motion element:
 *   <motion.div {...selfReveal(i * 0.05)} className="...">
 */
export function selfReveal(delay = 0, y = 12) {
  return {
    initial: { opacity: 0, y },
    animate: { opacity: 1, y: 0 },
    transition: { duration: 0.4, delay: Math.min(delay, 0.5), ease: EASE },
  } as const;
}

/** Variant twin of selfReveal for when a variants object is more ergonomic. */
export const portalItem: Variants = {
  hidden: { opacity: 0, y: 12 },
  show: { opacity: 1, y: 0, transition: { duration: 0.4, ease: EASE } },
};

/* ------------------------------- More variants ------------------------------ */

/** Pop-in with a spring — for badges, chips, portal content. */
export const popIn: Variants = {
  hidden: { opacity: 0, scale: 0.86 },
  show: { opacity: 1, scale: 1, transition: springPop },
};

/** Slide-down reveal — banners, sheet headers. */
export const dropIn: Variants = {
  hidden: { opacity: 0, y: -14, height: 0 },
  show: { opacity: 1, y: 0, height: "auto", transition: { duration: 0.35, ease: EASE } },
  exit: { opacity: 0, y: -10, height: 0, transition: { duration: 0.25, ease: EASE } },
};

/** Chip that morphs shape on hover (pill → rounded square) + lifts. */
export const morphChip: Variants = {
  hidden: { opacity: 0, y: 10, scale: 0.94 },
  show: { opacity: 1, y: 0, scale: 1, transition: springPop },
  hover: {
    y: -3,
    scale: 1.04,
    borderRadius: 14,
    transition: springSnappy,
  },
};

/** Full-screen handoff (splash → app): scale + blur exit. */
export const splashExit = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0, scale: 1.045, filter: "blur(10px)" },
  transition: { duration: 0.45, ease: EASE },
} as const;

/** Drifting ambient orb (infinite, respects nothing — gate it at call sites). */
export function DriftOrb({
  className,
  drift = 40,
  duration = 14,
  delay = 0,
  opacity = [0.55, 0.85, 0.55],
}: {
  className?: string;
  drift?: number;
  duration?: number;
  delay?: number;
  opacity?: number[];
}) {
  const allowed = useMotionAllowed();
  if (allowed) {
    return (
      <motion.div
        className={className}
        aria-hidden
        animate={{ x: [0, drift, -drift * 0.6, 0], y: [0, -drift * 0.7, drift * 0.5, 0], opacity }}
        transition={{ duration, repeat: Infinity, ease: "easeInOut", delay }}
      />
    );
  }
  return <div className={className} aria-hidden />;
}

/** Progress shimmer — a thin bar with a brand sweep, loops forever. */
export function ShimmerBar({ className }: { className?: string }) {
  return (
    <div className={`relative h-[3px] w-full overflow-hidden rounded-full bg-white/8 ${className ?? ""}`} aria-hidden>
      <motion.div
        className="absolute inset-y-0 w-1/3 rounded-full bg-gradient-to-r from-transparent via-[var(--brand)] to-transparent"
        initial={{ x: "-120%" }}
        animate={{ x: "360%" }}
        transition={{ duration: 1.35, repeat: Infinity, ease: "easeInOut" }}
      />
    </div>
  );
}

"use client";

/**
 * BootSplash — the first-load brand moment.
 * A full-screen boot sequence shown while auth resolves: a quiet monochrome
 * atom (draw-in rings, orbiting particles, breathing glow), a per-letter
 * wordmark reveal, a thin progress shimmer and the ownership tagline.
 *
 * Contract:
 *  - FAST: every element lands inside ~1.1s (letters done ≈0.55s, tagline
 *    settles ≈1.05s) — no lingering spinner content past 1.5s.
 *  - Monochrome only: near-black surface, brand-gray strokes. No orange,
 *    no accent hues.
 *  - Exit is smooth, never a snap: opacity + gentle scale, driven by the
 *    parent AnimatePresence.
 *  - Per-letter reveals are opacity + transform only (no per-frame blur
 *    filters — those repaint the whole splash every frame on phones).
 *  - Respects prefers-reduced-motion: loops collapse into a simple fade.
 */

import { motion, useReducedMotion } from "framer-motion";
import { EASE, ShimmerBar } from "@/lib/motion";

const WORDMARK = "K K Cloud";

/** The atom: draw-in outer ring, dashed inner ring, pulsing core, two orbiting particles. */
function BootAtom({ reduced }: { reduced: boolean }) {
  return (
    <div className="relative flex size-28 items-center justify-center" aria-hidden>
      {/* breathing glow behind the atom */}
      <motion.div
        className="absolute inset-0 rounded-full bg-[radial-gradient(circle,rgba(236,236,238,0.16)_0%,transparent_68%)]"
        animate={reduced ? undefined : { scale: [1, 1.15, 1], opacity: [0.55, 0.9, 0.55] }}
        transition={{ duration: 2.2, repeat: Infinity, ease: "easeInOut" }}
        style={reduced ? { opacity: 0.7 } : undefined}
      />
      <div className="absolute inset-0 rounded-full bg-[radial-gradient(circle,rgba(236,236,238,0.1)_0%,transparent_65%)] blur-xl" />

      <svg viewBox="0 0 100 100" fill="none" className="size-24">
        {/* outer ring — draw-in */}
        <motion.circle
          cx="50"
          cy="50"
          r="44"
          stroke="#ececee"
          strokeWidth="2"
          strokeLinecap="round"
          initial={{ pathLength: 0, opacity: 0 }}
          animate={{ pathLength: 1, opacity: 0.85 }}
          transition={{ duration: 0.6, ease: EASE }}
        />
        {/* inner ring — dashed, draw-in with delay */}
        <motion.circle
          cx="50"
          cy="50"
          r="29"
          stroke="#ececee"
          strokeWidth="1.5"
          strokeDasharray="3 6"
          opacity="0.5"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 0.55, delay: 0.15, ease: EASE }}
        />
        {/* pulsing core */}
        <motion.circle
          cx="50"
          cy="50"
          r="9"
          fill="#ececee"
          animate={reduced ? undefined : { scale: [1, 1.18, 1], opacity: [0.9, 0.72, 0.9] }}
          transition={{ duration: 1.6, repeat: Infinity, ease: "easeInOut" }}
          style={{ transformOrigin: "50px 50px" }}
        />
        {/* orbiting particle — fast inner orbit */}
        <motion.g
          animate={reduced ? undefined : { rotate: 360 }}
          transition={{ duration: 3.2, repeat: Infinity, ease: "linear" }}
          style={{ transformOrigin: "50px 50px" }}
        >
          <circle cx="50" cy="6" r="3.2" fill="#ececee" />
        </motion.g>
        {/* orbiting particle — slow reverse outer orbit */}
        <motion.g
          animate={reduced ? undefined : { rotate: -360 }}
          transition={{ duration: 5.5, repeat: Infinity, ease: "linear" }}
          style={{ transformOrigin: "50px 50px" }}
        >
          <circle cx="79" cy="50" r="2.4" fill="#9d9da4" opacity="0.85" />
        </motion.g>
      </svg>
    </div>
  );
}

export function BootSplash() {
  const reduced = useReducedMotion();

  return (
    <motion.div
      className="fixed inset-0 z-[100] flex flex-col items-center justify-center gap-7 overflow-hidden bg-[#050506] px-6"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      /* Seamless handoff: fade + gentle scale bloom — never a snap. */
      exit={{ opacity: 0, scale: 1.03, transition: { duration: 0.38, ease: EASE } }}
      transition={{ duration: 0.25, ease: "easeOut" }}
      role="status"
      aria-label="K K Cloud is starting"
    >
      {/* ambient brand haze (skipped under reduced motion) */}
      {!reduced && (
        <>
          <motion.div
            className="pointer-events-none absolute -top-24 left-1/2 h-72 w-[36rem] -translate-x-1/2 rounded-full bg-[#ececee]/10 blur-3xl"
            animate={{ opacity: [0.35, 0.6, 0.35], scale: [1, 1.06, 1] }}
            transition={{ duration: 4, repeat: Infinity, ease: "easeInOut" }}
            aria-hidden
          />
          <div className="dot-grid opacity-40" aria-hidden />
        </>
      )}

      <BootAtom reduced={!!reduced} />

      {/* wordmark — per-letter stagger reveal */}
      <div className="relative flex flex-col items-center gap-4">
        <h1
          className="flex flex-wrap justify-center font-serif-display text-[2rem] font-semibold leading-none tracking-[-0.02em] text-[#ececee] sm:text-[2.5rem]"
          aria-label={WORDMARK}
        >
          {Array.from(WORDMARK).map((ch, i) => (
            <motion.span
              key={`${ch}-${i}`}
              aria-hidden
              className="inline-block whitespace-pre"
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, delay: reduced ? i * 0.012 : 0.2 + i * 0.024, ease: EASE }}
            >
              {ch === " " ? "\u00A0" : ch}
            </motion.span>
          ))}
        </h1>

        {/* thin progress shimmer */}
        <motion.div
          className="w-44 sm:w-56"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.3, delay: reduced ? 0.05 : 0.45 }}
        >
          <ShimmerBar />
        </motion.div>

        {/* platform + ownership tagline */}
        <motion.p
          className="text-center font-mono text-[11px] uppercase tracking-[0.22em] text-[#9d9da4]"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: reduced ? 0.08 : 0.6, ease: EASE }}
        >
          AI Website Builder · owned by Chauhan Muzammil
        </motion.p>
      </div>
    </motion.div>
  );
}

export default BootSplash;

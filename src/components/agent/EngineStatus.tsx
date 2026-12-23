'use client';

import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { LiveDot } from '@/lib/motion';
import { cn } from '@/lib/utils';

type Status = 'checking' | 'online' | 'offline';

/**
 * Live reachability pill for the built-in engine ("PhysiX Cloud").
 *
 * Pings /api/engine/status → { online, label } and renders a subtle
 * dot + label pill per the app design language (surface var(--muted),
 * border var(--border), secondary text var(--muted-foreground)).
 *
 * Self-driven animation (initial/animate on the element itself, no parent
 * variants) — safe to render inside Radix dropdown/dialog portals where
 * variant propagation silently fails and leaves children at opacity 0.
 */
export function EngineStatus({ className }: { className?: string }) {
  const [status, setStatus] = useState<Status>('checking');
  const [engineLabel, setEngineLabel] = useState('PhysiX Cloud');

  useEffect(() => {
    let alive = true;
    fetch('/api/engine/status')
      .then((r) => r.json())
      .then((d: { online?: boolean; label?: string }) => {
        if (!alive) return;
        if (d.label) setEngineLabel(d.label);
        setStatus(d.online ? 'online' : 'offline');
      })
      .catch(() => {
        if (alive) setStatus('offline');
      });
    return () => {
      alive = false;
    };
  }, []);

  const label =
    status === 'online'
      ? `${engineLabel} online`
      : status === 'offline'
        ? `${engineLabel} offline`
        : `Checking ${engineLabel}…`;

  const tone: 'green' | 'amber' | 'red' =
    status === 'online' ? 'green' : status === 'offline' ? 'amber' : 'red';

  return (
    <motion.span
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: 'easeOut' }}
      className={cn(
        'inline-flex max-w-full items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--muted)] px-2.5 py-1 text-[11px] font-medium text-[var(--muted-foreground)]',
        className,
      )}
      role="status"
      aria-live="polite"
    >
      <LiveDot tone={tone} className="shrink-0" />
      <span className="truncate">{label}</span>
    </motion.span>
  );
}

export default EngineStatus;

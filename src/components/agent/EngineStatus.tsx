'use client';

import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { LiveDot } from '@/lib/motion';

type Status = 'checking' | 'online' | 'offline' | 'fallback';

/**
 * Live reachability badge for the built-in engine.
 *
 * Self-driven animation (initial/animate on the element itself, no parent
 * variants) — safe to render inside Radix dropdown/dialog portals where
 * variant propagation silently fails and leaves children at opacity 0.
 */
export function EngineStatus({ compact = false }: { compact?: boolean }) {
  const [status, setStatus] = useState<Status>('checking');

  useEffect(() => {
    let alive = true;
    fetch('/api/engine/status')
      .then((r) => r.json())
      .then((d: { online?: boolean; fallback?: string | null }) => {
        if (!alive) return;
        if (d.online) setStatus('online');
        else if (d.fallback === 'nvidia') setStatus('fallback');
        else setStatus('offline');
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
      ? 'Built-in engine online'
      : status === 'fallback'
        ? 'NVIDIA NIM fallback active — chat works everywhere'
        : status === 'offline'
          ? 'Built-in engine unreachable here — connect a key'
          : 'Checking engine…';

  const tone: 'green' | 'amber' | 'red' =
    status === 'online' ? 'green' : status === 'fallback' ? 'green' : status === 'offline' ? 'amber' : 'red';

  const color =
    status === 'online' || status === 'fallback'
      ? 'text-emerald-500'
      : status === 'offline'
        ? 'text-amber-500'
        : 'text-muted-foreground';

  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4 }}
      className={`flex items-center gap-2 text-[11px] font-medium ${color}`}
      role="status"
      aria-live="polite"
    >
      <LiveDot tone={tone} />
      <span className={compact ? 'truncate' : ''}>{label}</span>
    </motion.div>
  );
}

export default EngineStatus;

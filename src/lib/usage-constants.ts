/** Number of live hosted sites allowed per account by plan (usage-based system, no credits). */
export const HOSTING_QUOTA: Record<string, number> = { FREE: 3, PRO: 10, MAX: 25 };

export function hostingQuotaFor(plan: string | undefined | null): number {
  return HOSTING_QUOTA[(plan ?? 'FREE').toUpperCase()] ?? HOSTING_QUOTA.FREE;
}

/** Max agent tool-loop turns per single message, by plan. */
export function maxTurnsFor(plan: string | undefined | null): number {
  const p = (plan ?? 'FREE').toUpperCase();
  if (p === 'MAX') return 80;
  if (p === 'PRO') return 60;
  return 40;
}

/** Max files per ZIP export. */
export const ZIP_MAX_FILES = 300;

// ---------------- plans (usage-based pricing; mock checkout) ----------------

export type PlanId = 'FREE' | 'PRO' | 'MAX';

export interface PlanDef {
  id: PlanId;
  name: string;
  tagline: string;
  price: string;
  cadence: string;
  badge?: string;
  accent: string; // texture accent class
  perks: string[];
  limits: { turns: number; sites: number };
}

export const PLANS: PlanDef[] = [
  {
    id: 'FREE',
    name: 'Free',
    tagline: 'Full agent, metered',
    price: '$0',
    cadence: 'forever',
    accent: 'from-zinc-700/40 via-zinc-800/20 to-transparent',
    perks: [
      'Unlimited messages — usage tracked, never gated',
      '40 agent turns per run',
      'Sandbox: JS + Python + npm/pip + shell',
      'Live web research + YouTube learning',
      '3 live hosted sites',
    ],
    limits: { turns: 40, sites: 3 },
  },
  {
    id: 'PRO',
    name: 'Pro',
    tagline: 'For daily builders',
    price: '$9.99',
    cadence: 'per month',
    badge: 'Most popular',
    accent: 'from-primary/30 via-primary/10 to-transparent',
    perks: [
      'Everything in Free',
      '60 agent turns per run — longer autonomous missions',
      'Multi-agent swarm (up to 4 sub-agents)',
      '10 live hosted sites',
      'Priority sandbox queue',
    ],
    limits: { turns: 60, sites: 10 },
  },
  {
    id: 'MAX',
    name: 'Max',
    tagline: 'Jarvis-grade power',
    price: '$29.99',
    cadence: 'per month',
    badge: 'Full power',
    accent: 'from-emerald-500/25 via-emerald-500/10 to-transparent',
    perks: [
      'Everything in Pro',
      '80 agent turns per run',
      'Multi-agent swarm (up to 8 sub-agents)',
      '25 live hosted sites',
      'Early access to new agent skills',
      'Founder badge',
    ],
    limits: { turns: 80, sites: 25 },
  },
];

export function planDef(id: string | undefined | null): PlanDef {
  return PLANS.find((p) => p.id === (id ?? 'FREE').toUpperCase()) ?? PLANS[0];
}
